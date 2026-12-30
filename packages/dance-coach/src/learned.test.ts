import { describe, expect, it } from 'vitest';
import { DOFS, FACE, STANCE, solvePose, type Pose } from './rig';
import { LM, landmarksFromRig, type Landmark } from './scoring';
import { CentreTracker, DanceRecorder, agreeingDancers, LEARNED_FPS, cleanLearned, decodeLearned, dancersOf, encodeLearned, feetSeen, fitPose, heelOf, jitterOf, learnedCoverage, learnedPose, learnedQualityOk, levelHead, learnedOutdated, LEARNED_READER, type LearnedDance } from './learned';
import { getMove } from './moves';
import { combineReadings, mergeLearned, mirrorLearned } from './compare';
import { BoxWatch, blackBars, CUT_SHARE, CUT_THRESHOLD, CutDetector, contentChange, hsvOf, oneEuroBoth } from './scene';
import { trackPose, buildTrack } from './motion';

const ASPECT = 16 / 9;
const pointsOf = (pose: Pose, shiftX = 0): Landmark[] =>
  landmarksFromRig(solvePose(pose), { aspect: ASPECT, scale: 0.5 }).map((p) => ({ ...p, x: p.x + shiftX }));

/** Largest distance, in the picture (across and up), between the hands, elbows, knees and feet of two poses, relative to the hips. */
const jointError = (a: Pose, b: Pose): number => {
  const ja = solvePose(a).joints;
  const jb = solvePose(b).joints;
  const keys = ['elbowL', 'wristL', 'elbowR', 'wristR', 'kneeL', 'ankleL', 'kneeR', 'ankleR'] as const;
  const hip = (j: typeof ja): readonly [number, number] => [(j.hipL[0] + j.hipR[0]) / 2, (j.hipL[1] + j.hipR[1]) / 2];
  const ha = hip(ja);
  const hb = hip(jb);
  return Math.max(...keys.map((k) => Math.hypot(ja[k][0] - ha[0] - (jb[k][0] - hb[0]), ja[k][1] - ha[1] - (jb[k][1] - hb[1]))));
};

/** Largest angle, in degrees, between the same bone of two poses as it shows in the picture. */
const boneAngleError = (a: Pose, b: Pose): number => {
  const ja = solvePose(a).joints;
  const jb = solvePose(b).joints;
  const bones = [['shoulderL', 'elbowL'], ['elbowL', 'wristL'], ['shoulderR', 'elbowR'], ['elbowR', 'wristR'], ['hipL', 'kneeL'], ['kneeL', 'ankleL'], ['hipR', 'kneeR'], ['kneeR', 'ankleR']] as const;
  return Math.max(...bones.map(([f, t]) => {
    const da = Math.atan2(ja[t][1] - ja[f][1], ja[t][0] - ja[f][0]);
    const db = Math.atan2(jb[t][1] - jb[f][1], jb[t][0] - jb[f][0]);
    let d = Math.abs(da - db) * (180 / Math.PI);
    if (d > 180) d = 360 - d;
    return d;
  }));
};

/** Poses of the coach's own moves: real dance shapes with arms up, steps and knee bends. */
function samplePoses(): Pose[] {
  const out: Pose[] = [];
  for (const id of ['arms-up-down', 'jump-reach', 'side-point', 'diagonal-point', 'wave-hands', 'push-front', 'knee-punch', 'kick-step', 'heart-sway']) {
    const move = getMove(id);
    if (!move) continue;
    const track = buildTrack([{ move, startBeat: 0, mirrored: false }], { beats: move.beats, loop: false });
    for (let beat = 0; beat < move.beats; beat += 0.5) out.push(trackPose(track, beat));
  }
  return out;
}

describe('M12 learning choreography from a dance video [F-M12-15]', () => {
  it('finds the pose whose joints match the points of a dancer, in the picture', () => {
    const poses = samplePoses();
    expect(poses.length).toBeGreaterThan(10);
    let previous: Pose = STANCE;
    for (const pose of poses) {
      const fitted = fitPose(pointsOf(pose), { start: previous, aspect: ASPECT });
      expect(fitted).not.toBeNull();
      // Hands, elbows, knees and feet within 4% of the body height of where they are in the video.
      expect(jointError(fitted!, pose)).toBeLessThan(0.04);
      previous = fitted!;
    }
  });

  it('starts from the stance when there is no previous frame and still lands near the pose', () => {
    const pose: Pose = { ...STANCE, armRaiseL: 160, elbowL: 30, armRaiseR: 90, armSwingR: 40, kneeL: 40, legLiftL: 30 };
    expect(jointError(fitPose(pointsOf(pose), { aspect: ASPECT })!, pose)).toBeLessThan(0.05);
  });

  it('matches a dancer built differently from the coach (longer legs) by the direction of each bone', () => {
    const pose: Pose = { ...STANCE, armRaiseL: 120, elbowL: 50, armRaiseR: 60, armSwingR: 20, legSpreadL: 25, kneeR: 35, legLiftR: 25 };
    const points = pointsOf(pose);
    // Knees and feet 25% further from the hips than the coach's (a taller, longer-legged dancer).
    const stretch = (index: number, from: number) => {
      const p = points[index]!;
      const o = points[from]!;
      points[index] = { ...p, x: o.x + (p.x - o.x) * 1.25, y: o.y + (p.y - o.y) * 1.25 };
    };
    stretch(27, 25); // the left foot moves out with the knee below
    stretch(25, 23);
    points[27] = { ...points[27]!, x: points[27]!.x + (points[25]!.x - pointsOf(pose)[25]!.x), y: points[27]!.y + (points[25]!.y - pointsOf(pose)[25]!.y) };
    stretch(28, 26);
    stretch(26, 24);
    points[28] = { ...points[28]!, x: points[28]!.x + (points[26]!.x - pointsOf(pose)[26]!.x), y: points[28]!.y + (points[26]!.y - pointsOf(pose)[26]!.y) };
    const fitted = fitPose(points, { aspect: ASPECT })!;
    expect(boneAngleError(fitted, pose)).toBeLessThan(10);
  });

  it('reads thighs turned in or out: knees together, knees opened, seen from the front and a little from the side (D-174) [F-M12-68]', () => {
    for (const pose of [
      { ...STANCE, legLiftL: 40, legSpreadL: 25, legTwistL: 40, kneeL: 80, legLiftR: 40, legSpreadR: 25, legTwistR: 40, kneeR: 80 },
      { ...STANCE, legLiftL: 25, legTwistL: -35, kneeL: 55, legLiftR: 25, legTwistR: -35, kneeR: 55 },
      { ...STANCE, turn: 25, legLiftL: 60, legSpreadL: 10, legTwistL: 45, kneeL: 90 },
    ] as Pose[]) {
      expect(jointError(fitPose(pointsOf(pose), { aspect: ASPECT })!, pose)).toBeLessThan(0.015);
      // Without the turn (as before D-174) the best pose leaves the feet somewhere else.
      expect(jointError({ ...pose, legTwistL: 0, legTwistR: 0 }, pose)).toBeGreaterThan(0.05);
    }
  });

  it('on straight legs, where it does not show, the turn of the thighs comes back to straight ahead (D-174) [F-M12-68]', () => {
    let pose: Pose = { ...STANCE, legTwistL: 40, legTwistR: -40 };
    const straight = pointsOf({ ...STANCE, kneeL: 0, kneeR: 0 });
    for (let i = 0; i < 30; i += 1) pose = fitPose(straight, { start: pose, aspect: ASPECT, continuous: true })!;
    expect(Math.abs(pose.legTwistL)).toBeLessThan(10);
    expect(Math.abs(pose.legTwistR)).toBeLessThan(10);
  });

  it('choreography stored before the thighs could turn still reads and dances as it did (D-174) [F-M12-68]', () => {
    const pose: Pose = { ...STANCE, legLiftL: 40, legSpreadL: 20, kneeL: 70 };
    const stored = encodeLearned({ version: 1, fps: LEARNED_FPS, startSec: 0, sourceVideoId: 'abcdefghijk', frames: [pose, pose] });
    const keep = DOFS.map((dof, i) => [dof, i] as const).filter(([dof]) => !dof.startsWith('legTwist'));
    const old = { ...stored, dofs: keep.map(([dof]) => dof), frames: stored.frames.map((frame) => frame && keep.map(([, i]) => frame[i]!)) };
    expect(decodeLearned(old)!.frames[0]).toEqual(decodeLearned(stored)!.frames[0]);
    expect(decodeLearned(old)!.frames[0]!.legTwistL).toBe(0);
  });

  it('reads how the wrists bend from the knuckles of the hand [F-M12-15]', () => {
    for (const pose of [
      { ...STANCE, armRaiseL: 90, elbowL: 60, wristBendL: 60, armRaiseR: 150, elbowR: 20, wristBendR: -50, wristSideR: 25 },
      { ...STANCE, armSwingL: 80, elbowL: 90, wristBendL: -40, wristSideL: -20, armRaiseR: 40, elbowR: 100, wristBendR: 70 },
    ] as Pose[]) {
      const fitted = fitPose(pointsOf(pose), { aspect: ASPECT })!;
      const j = solvePose(fitted).joints;
      const t = solvePose(pose).joints;
      for (const side of ['L', 'R'] as const) {
        const angle = (joints: typeof j) => Math.atan2(joints[`hand${side}`][1] - joints[`wrist${side}`][1], joints[`hand${side}`][0] - joints[`wrist${side}`][0]);
        let d = Math.abs(angle(j) - angle(t)) * (180 / Math.PI);
        if (d > 180) d = 360 - d;
        expect(d).toBeLessThan(15);
      }
    }
  });

  it('reads which way the feet point: turned out, pointed down, pulled up [F-M12-28]', () => {
    for (const pose of [
      { ...STANCE, footTurnL: 45, footPointL: 0, footTurnR: 30, footPointR: 50, legLiftR: 30, kneeR: 20 },
      { ...STANCE, legSpreadL: 25, footPointL: 45, footTurnR: -20, footPointR: -20 },
    ] as Pose[]) {
      const fitted = fitPose(pointsOf(pose), { aspect: ASPECT })!;
      const j = solvePose(fitted).joints;
      const t = solvePose(pose).joints;
      for (const side of ['L', 'R'] as const) {
        const angle = (joints: typeof j) => Math.atan2(joints[`toe${side}`][1] - joints[`ankle${side}`][1], joints[`toe${side}`][0] - joints[`ankle${side}`][0]);
        const shown = (joints: typeof j) => Math.hypot(joints[`toe${side}`][0] - joints[`ankle${side}`][0], joints[`toe${side}`][1] - joints[`ankle${side}`][1]);
        let d = Math.abs(angle(j) - angle(t)) * (180 / Math.PI);
        if (d > 180) d = 360 - d;
        // A foot pointing at the camera shows short and its direction says little: only a foot that shows is compared.
        if (shown(t) > 0.03) expect(d).toBeLessThan(15);
      }
    }
  });

  it('reads a flat foot as flat along the sole, heel to toe; without the heels the slope from the ankle reads it as pointed (D-119) [F-M12-33]', () => {
    // A real foot: the toe and the heel on the floor, the ankle above them (the rig's flat foot has
    // its toe at ankle height, so the picture is made from the rig and the foot put on the floor).
    const pose: Pose = { ...STANCE, footTurnL: 60, footTurnR: 60 };
    const j = solvePose(pose).joints;
    const picture = (withHeels: boolean): Landmark[] => {
      const points = pointsOf(pose);
      const place = (p: readonly [number, number, number]) => ({ x: 0.5 + (p[0] * 0.5) / ASPECT, y: 0.95, z: (-p[2] * 0.5) / ASPECT, visibility: 1 });
      for (const [side, toe, heel] of [['L', LM.footL, LM.heelL], ['R', LM.footR, LM.heelR]] as const) {
        const ankle = j[`ankle${side}`];
        const tip = j[`toe${side}`];
        points[toe] = place([ankle[0] + (tip[0] - ankle[0]) * 1.2, 0, ankle[2] + (tip[2] - ankle[2]) * 1.2]);
        points[heel] = withHeels ? place(heelOf([ankle[0], 0, ankle[2]], [tip[0], 0, tip[2]])) : { x: 0.5, y: 0.5, z: 0, visibility: 0 };
      }
      return points;
    };
    const withHeels = fitPose(picture(true), { aspect: ASPECT })!;
    expect(Math.abs(withHeels.footPointL!)).toBeLessThan(12);
    expect(Math.abs(withHeels.footPointR!)).toBeLessThan(12);
    const without = fitPose(picture(false), { aspect: ASPECT })!;
    expect(without.footPointL!).toBeGreaterThan(withHeels.footPointL! + 10);
    expect(feetSeen(picture(true))).toEqual({ left: true, right: true });
    expect(feetSeen(picture(false))).toEqual({ left: false, right: false });
  });

  it('a pointed foot stands on its toes; with the feet at 0 the body stands as before', () => {
    const flat = solvePose(STANCE).joints;
    expect(Math.min(flat.toeL[1], flat.toeR[1])).toBeGreaterThan(0.03);
    const toes = solvePose({ ...STANCE, footPointL: 70, footPointR: 70 }).joints;
    expect(Math.min(toes.toeL[1], toes.toeR[1])).toBeCloseTo(0, 5);
    expect(toes.ankleL[1]).toBeGreaterThan(flat.ankleL[1] + 0.05);
  });

  it('reads choreography stored before the rig had wrists: what it does not name stays as in the stance', () => {
    const recorder = new DanceRecorder();
    for (let i = 0; i < 20; i += 1) recorder.add(i / LEARNED_FPS, [pointsOf(STANCE)], ASPECT);
    const stored = encodeLearned(recorder.finish('abcdefghijk')!) as unknown as { dofs: string[]; frames: Array<number[] | null> };
    const keep = stored.dofs.map((dof, i) => [dof, i] as const).filter(([dof]) => !dof.startsWith('wrist'));
    const old = { ...stored, dofs: keep.map(([dof]) => dof), frames: stored.frames.map((frame) => (frame ? keep.map(([, i]) => frame[i]!) : null)) };
    const dance = decodeLearned(old);
    expect(dance).not.toBeNull();
    expect(dance!.frames[0]!.wristBendL).toBe(0);
    expect(decodeLearned({ ...stored, dofs: ['notADof', ...stored.dofs.slice(1)] })).toBeNull();
  });

  it('gives nothing when the hips or the shoulders cannot be seen', () => {
    const points = pointsOf(STANCE).map((p, i) => (i === 23 ? { ...p, visibility: 0.1 } : p));
    expect(fitPose(points, { aspect: ASPECT })).toBeNull();
  });

  it('follows the dancer in the centre of the formation, and keeps following the centre when the formation changes', () => {
    const tracker = new CentreTracker();
    const at = (x: number) => pointsOf(STANCE, x - 0.5);
    expect(tracker.pick(dancersOf([at(0.2), at(0.52), at(0.8)]))).toBe(1);
    // The formation changes: someone else is now in the centre.
    let pick = -1;
    for (let i = 0; i < 5; i += 1) pick = tracker.pick(dancersOf([at(0.48), at(0.25), at(0.75)]));
    expect(pick).toBe(0);
    // Two dancers side by side near the centre: no switching back and forth between them.
    const picks = new Set<number>();
    for (let i = 0; i < 10; i += 1) picks.add(tracker.pick(dancersOf([at(0.49 + (i % 2) * 0.004), at(0.53)])));
    expect(picks.size).toBe(1);
  });

  it('one person who dances alone is no other dancer after a quick step; a poster is not taken for them (D-240)', () => {
    const at = (x: number) => pointsOf(STANCE, x - 0.5);
    const alone = new CentreTracker(true);
    const before = new CentreTracker();
    for (const x of [0.5, 0.58, 0.48, 0.6]) expect([alone.pick(dancersOf([at(x)])), before.pick(dancersOf([at(x)]))]).toEqual([0, 0]);
    expect([alone.switches, before.switches]).toEqual([0, 3]);
    // The dancer is missed for a moment, and only the poster at the side is found.
    expect(alone.pick(dancersOf([at(0.9)]))).toBe(-1);
    expect(alone.pick(dancersOf([at(0.9), at(0.62)]))).toBe(1);
    // Unseen for long: found again wherever they are.
    for (let i = 0; i < 5; i += 1) alone.pick([]);
    expect(alone.pick(dancersOf([at(0.1)]))).toBe(0);
    expect(alone.switches).toBe(0);
  });

  it('passes over a centre who rests while the others dance', () => {
    const tracker = new CentreTracker();
    const moving = (x: number, i: number) => pointsOf({ ...STANCE, armRaiseL: i % 2 ? 150 : 20, armRaiseR: i % 2 ? 20 : 150 }, x - 0.5);
    let pick = -1;
    for (let i = 0; i < 20; i += 1) pick = tracker.pick(dancersOf([moving(0.3, i), pointsOf(STANCE), moving(0.7, i)]));
    expect(pick).not.toBe(1);
  });

  it('records a video into frames at a fixed rate, fills a short gap, and is stored and read back', () => {
    const recorder = new DanceRecorder();
    const pose: Pose = { ...STANCE, armRaiseL: 120 };
    for (let i = 0; i <= 30; i += 1) {
      if (i >= 10 && i < 14) continue; // the dancer is hidden for 0.4 s
      recorder.add(2 + i / LEARNED_FPS, [pointsOf(pose)], ASPECT);
    }
    const dance = recorder.finish('abcdefghijk')!;
    expect(dance.startSec).toBe(2);
    expect(dance.frames).toHaveLength(31);
    expect(learnedCoverage(dance)).toBe(1);
    const stored = JSON.parse(JSON.stringify(encodeLearned(dance)));
    const read = decodeLearned(stored)!;
    expect(read.frames).toHaveLength(31);
    expect(read.frames[12]!.armRaiseL).toBeCloseTo(dance.frames[12]!.armRaiseL, 0);
    // Not well formed: refused.
    expect(decodeLearned({ ...stored, sourceVideoId: 'bad id' })).toBeNull();
    expect(decodeLearned({ ...stored, frames: [[1, 2, 3]] })).toBeNull();
    expect(decodeLearned({ ...stored, dofs: [stored.dofs[1], ...stored.dofs.slice(1)] })).toBeNull(); // a value named twice
    // Values out of the rig's range are pulled back.
    const wild = decodeLearned({ ...stored, frames: [DOFS.map(() => 9999)] })!;
    expect(wild.frames[0]!.elbowL).toBe(150);
  });

  it('is danced as it was learned, legs and turns included; the shortest way round from one frame to the next [F-M12-02]', () => {
    const recorder = new DanceRecorder();
    for (let i = 0; i < 20; i += 1) recorder.add(i / 10, [pointsOf({ ...STANCE, armRaiseL: 150, kneeL: 60, legLiftL: 40, turn: 30 })], ASPECT);
    const dance = recorder.finish('abcdefghijk')!;
    const pose = learnedPose(dance, 1)!;
    for (const dof of DOFS) expect(pose[dof], dof).toBeCloseTo(dance.frames[30]![dof], 5);
    expect(pose.armRaiseL).toBeGreaterThan(130);
    expect(Math.abs(pose.kneeL - 60)).toBeLessThan(15);
    expect(Math.abs(pose.turn - 30)).toBeLessThan(15);
    // Outside the learned part: nothing to show.
    expect(learnedPose(dance, 10)).toBeNull();
    // Between 179° and -179° the coach does not spin round.
    const back = { ...dance, frames: [{ ...STANCE, turn: 179 }, { ...STANCE, turn: -179 }] };
    expect(Math.abs(learnedPose(back, dance.startSec + 0.5 / LEARNED_FPS)!.turn)).toBeGreaterThan(178);
  });
});

describe('hands on the hips (D-146) [F-M12-15]', () => {
  // A dancer from the front, hands on the hips: [x, y] in the picture, 16:9.
  const AT: Partial<Record<keyof typeof LM, [number, number]>> = {
    nose: [0.5, 0.33], shoulderL: [0.54, 0.42], shoulderR: [0.46, 0.42], elbowL: [0.57, 0.48], elbowR: [0.43, 0.48], wristL: [0.53, 0.535], wristR: [0.47, 0.535],
    hipL: [0.53, 0.585], hipR: [0.47, 0.585], kneeL: [0.545, 0.73], kneeR: [0.455, 0.73], ankleL: [0.56, 0.885], ankleR: [0.44, 0.885],
  };
  const picture = (wrists: number): Landmark[] => {
    const points: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0 }));
    for (const [name, at] of Object.entries(AT)) points[LM[name as keyof typeof LM]] = { x: at[0], y: at[1], z: 0, visibility: name.startsWith('wrist') ? wrists : 0.95 };
    return points;
  };
  /** How far each wrist is outside its elbow (negative: toward the body). */
  const outward = (wrists: number): number[] => {
    const { joints } = solvePose(fitPose(picture(wrists), { aspect: 16 / 9, continuous: true })!);
    return [joints.wristL[0] - joints.elbowL[0], joints.elbowR[0] - joints.wristR[0]];
  };
  it('a wrist seen unsurely, or hardly at all, still brings the forearm in to the hip while its elbow is clear (D-155)', () => {
    for (const wrists of [0.95, 0.45, 0.3, 0.2, 0.03, 0]) for (const side of outward(wrists)) expect(side, String(wrists)).toBeLessThan(-0.05);
  });

  it('a wrist hardly seen is not believed when the second reading saw it elsewhere (D-155)', () => {
    const forearm = (change: (points: Landmark[]) => void): number => {
      const points = picture(0.03);
      change(points);
      const { joints } = solvePose(fitPose(points, { aspect: 16 / 9, continuous: true })!);
      return joints.wristL[0] - joints.elbowL[0];
    };
    expect(forearm((points) => { points[LM.wristL] = { ...points[LM.wristL]!, disputed: true }; })).toBeGreaterThan(0);
  });

  it('what is stored has both hands on the hips, as read from a real first picture; a disputed wrist stays out between second readings (D-155)', () => {
    // The joints of a dancer with both hands on the hips, as pose_landmarker_heavy read them: [x, y, z, visibility].
    const READ: Partial<Record<keyof typeof LM, [number, number, number, number]>> = {
      nose: [0.486, 0.331, -0.281, 1], shoulderL: [0.516, 0.406, -0.084, 1], shoulderR: [0.448, 0.406, -0.088, 1], elbowL: [0.556, 0.455, 0.026, 0.863], elbowR: [0.407, 0.467, -0.003, 0.579],
      wristL: [0.527, 0.512, 0.081, 0.283], wristR: [0.443, 0.529, 0.038, 0.028], hipL: [0.505, 0.584, 0.002, 1], hipR: [0.463, 0.586, -0.002, 1], kneeL: [0.523, 0.736, -0.006, 0.944], kneeR: [0.447, 0.738, 0.009, 0.906],
      ankleL: [0.546, 0.872, 0.069, 0.979], ankleR: [0.425, 0.875, 0.074, 0.986], heelL: [0.545, 0.892, 0.069, 0.722], heelR: [0.43, 0.895, 0.074, 0.766], footL: [0.552, 0.92, -0.056, 0.971], footR: [0.413, 0.92, -0.048, 0.973],
    };
    const points: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0 }));
    for (const [name, [x, y, z, visibility]] of Object.entries(READ)) points[LM[name as keyof typeof LM]] = { x, y, z, visibility };
    /** How far the right wrist is outside its elbow in every stored frame. */
    const stored = (disputed: (i: number) => boolean | undefined): number[] => {
      const recorder = new DanceRecorder();
      for (let i = 0; i < 30; i += 1) {
        const said = disputed(i);
        recorder.add(i / LEARNED_FPS, [points.map((p, k) => (k === LM.wristR && said !== undefined ? { ...p, disputed: said } : p))], 885 / 497);
      }
      return recorder.finish('abcdefghijk')!.frames.map((pose) => {
        const { joints } = solvePose(pose!);
        return joints.elbowR[0] - joints.wristR[0];
      });
    };
    for (const side of stored(() => undefined)) expect(side).toBeLessThan(-0.05);
    for (const side of stored((i) => (i % 3 === 0 ? false : undefined))) expect(side).toBeLessThan(-0.05);
    for (const side of stored((i) => (i % 3 === 0 ? true : undefined))) expect(side).toBeGreaterThan(0);
  });
});

describe('an arm hidden by the body (D-214) [F-M12-15]', () => {
  const up: Pose = { ...STANCE, armRaiseL: 170 };
  const across: Pose = { ...STANCE, armRaiseL: 40, armSwingL: 60, elbowL: 110 };
  const hidden = (more: Partial<Landmark> = {}): Landmark[] => landmarksFromRig(solvePose(across)).map((p, k) => (k === LM.elbowL || k === LM.wristL ? { ...p, visibility: 0.02, ...more } : p));
  const elbowHeight = (pose: Pose): number => {
    const { joints } = solvePose(pose);
    return joints.elbowL[1] - joints.shoulderL[1];
  };
  /** Half a second with the arm up and clear, then two seconds folded in front, hardly seen. */
  const record = (later: Landmark[]) => {
    const recorder = new DanceRecorder();
    for (let i = 0; i < 75; i += 1) recorder.add(i / LEARNED_FPS, [i < 15 ? landmarksFromRig(solvePose(up)) : later.map((p) => ({ ...p }))], 16 / 9);
    return recorder.finish('abcdefghijk')!;
  };

  it('goes where the reader places it, instead of staying as it was when last seen; not where the second reading saw it elsewhere', () => {
    expect(elbowHeight(record(hidden()).frames[60]!)).toBeLessThan(0);
    expect(elbowHeight(record(hidden({ disputed: true })).frames[60]!)).toBeGreaterThan(0);
  });

  it('the seconds in which a limb is elsewhere than it was seen are kept with the dance, for its own side, also turned over and stored', () => {
    expect(record(hidden()).off).toEqual([[expect.any(Number), 0, 0, 0]]);
    expect(record(hidden()).off![0]![0]).toBeLessThan(5);
    // Wrong moves: one arm up from the 5th second on, while it was seen hanging down.
    const dance = record(hidden());
    const off = { ...dance, off: [[21, 0, 0, 3]] };
    expect(decodeLearned(JSON.parse(JSON.stringify(encodeLearned(off))))!.off).toEqual([[21, 0, 0, 3]]);
    expect(mirrorLearned(off).off).toEqual([[0, 3, 21, 0]]);
    expect(decodeLearned({ ...encodeLearned(off), off: [[1, 2]] })!.off).toBeUndefined();
  });
});

describe('M12 learning steadily from a real video (D-105) [F-M12-18]', () => {
  // At 10 frames a second (still read, D-123): the frame numbers below are tenths of a second.
  const dance = (frames: Array<Pose | null>): LearnedDance => ({ version: 1, fps: 10, startSec: 0, sourceVideoId: 'abcdefghijk', frames });

  it('a reading that jumps for a frame or two is dropped; a real move of half a second stays', () => {
    const frames: Pose[] = Array.from({ length: 30 }, (_, i) => ({ ...STANCE, armRaiseL: i >= 15 && i < 22 ? 150 : 20 }));
    frames[5] = { ...frames[5]!, armRaiseL: 170 };
    frames[9] = { ...frames[9]!, kneeL: 120 };
    const clean = cleanLearned(dance(frames)).frames as Pose[];
    expect(clean[5]!.armRaiseL).toBe(20);
    expect(clean[9]!.kneeL).toBe(STANCE.kneeL);
    expect(clean[18]!.armRaiseL).toBe(150);
    expect(clean[14]!.armRaiseL).toBe(20);
    expect(jitterOf(clean)).toBeLessThan(jitterOf(frames));
  });

  it('the turn stays continuous: no jump across ±180°, no flip to the back for a frame', () => {
    const turns = [170, 175, -178, -172, 0, -168, -165];
    const clean = cleanLearned(dance(turns.map((turn) => ({ ...STANCE, turn })))).frames as Pose[];
    // -178 is 182: the median keeps it next to its neighbours, and the one-frame flip to 0 is gone.
    expect(Math.abs(clean[4]!.turn)).toBeGreaterThan(160);
    for (const pose of clean) expect(Math.abs(pose.turn)).toBeLessThanOrEqual(180);
  });

  it('with a noisy depth reading the recorder still follows the dance closely, and says how steady it was', () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const gauss = () => Math.sqrt(-2 * Math.log(random() + 1e-9)) * Math.cos(2 * Math.PI * random());
    const truth = Array.from({ length: 120 }, (_, i): Pose => {
      const t = i / LEARNED_FPS;
      return { ...STANCE, armRaiseL: 80 + 60 * Math.sin(t * 2), armSwingL: 30 + 30 * Math.sin(t * 1.3), elbowL: 40 + 30 * Math.sin(t * 3), armRaiseR: 60 + 50 * Math.cos(t * 1.7), legLiftL: 20 + 20 * Math.sin(t * 2.5), kneeL: 30 + 25 * Math.sin(t * 2.5), turn: 20 * Math.sin(t * 0.7) };
    });
    const recorder = new DanceRecorder();
    truth.forEach((pose, i) => {
      const seen = pointsOf(pose).map((p) => ({ ...p, x: p.x + gauss() * 0.003, y: p.y + gauss() * 0.003, z: p.z + gauss() * 0.05 }));
      recorder.add(i / LEARNED_FPS, [seen], ASPECT);
    });
    const learned = recorder.finish('abcdefghijk')!;
    const keys = ['armRaiseL', 'armSwingL', 'elbowL', 'armRaiseR', 'legLiftL', 'kneeL', 'turn'] as const;
    let sum = 0;
    for (let i = 0; i < truth.length; i += 1) for (const key of keys) sum += Math.abs(learned.frames[i]![key] - truth[i]![key]);
    // Measured: about 14° (it was about 30° before D-105 with this noise).
    expect(sum / (truth.length * keys.length)).toBeLessThan(20);
    expect(jitterOf(learned.frames)).toBeLessThan(5);
    expect(learned.quality).toMatchObject({ switchesPerMin: 0, unclear: 0 });
    expect(learned.quality!.jitter).toBeGreaterThan(0);
    // Stored and read back with its quality.
    expect(decodeLearned(encodeLearned(learned))!.quality).toEqual(learned.quality);
  });

  it('a result that is too unsteady, follows other dancers too often or hardly sees the dancer is not kept automatically', () => {
    expect(learnedQualityOk({ jitter: 6, switchesPerMin: 1, unclear: 0.1 })).toBe(true);
    expect(learnedQualityOk({ jitter: 16, switchesPerMin: 1, unclear: 0.1 })).toBe(false);
    expect(learnedQualityOk({ jitter: 6, switchesPerMin: 9, unclear: 0.1 })).toBe(false);
    expect(learnedQualityOk({ jitter: 6, switchesPerMin: 1, unclear: 0.6 })).toBe(false);
    // Learned before the quality was measured: nothing to hold against it.
    expect(learnedQualityOk(undefined)).toBe(true);
    expect(decodeLearned({ ...encodeLearned(dance([STANCE])), quality: { jitter: 'x' } })!.quality).toBeUndefined();
  });
});

describe('M12 learning from several dancers doing the same move (D-106) [F-M12-18]', () => {
  const SHIFTS = [-0.3, -0.15, 0, 0.15, 0.3];
  const move = (i: number): Pose => ({ ...STANCE, armRaiseL: 60 + 50 * Math.sin(i / 5), armRaiseR: 40 + 30 * Math.cos(i / 4), kneeL: 20 + 15 * Math.sin(i / 3) });
  // Read 10 times a second, as a slow laptop does (D-123: the result is on the grid of LEARNED_FPS): frame i of the result is reading i.
  const learn = (frames: number, people: (i: number) => Landmark[][]) => {
    const recorder = new DanceRecorder();
    for (let i = 0; i < frames; i += 1) recorder.add(i / 10, people(i), ASPECT);
    return (recorder.finish('abcdefghijk')!.frames as Pose[]).filter((_, k) => k % (LEARNED_FPS / 10) === 0);
  };
  // The centre dancer's left arm misread for a few frames in a row (shown up high).
  const misread = (i: number) => i >= 20 && i < 24;

  it('the dancers doing the same move are found; one doing something else is left out', () => {
    const dancers = dancersOf(SHIFTS.map((shift, k) => pointsOf(k === 4 ? { ...STANCE, armRaiseL: 170, armRaiseR: 170, kneeL: 90 } : move(0), shift)));
    const group = agreeingDancers(dancers, 2, ASPECT);
    expect([...group.members].sort()).toEqual([0, 1, 2, 3]);
    expect(group.withFollowed).toBe(true);
    // Only two dancers: no group.
    expect(agreeingDancers(dancersOf([pointsOf(move(0), -0.1), pointsOf(move(0), 0.1)]), 0, ASPECT).members).toEqual([]);
  });

  it('a misreading of the centre dancer is replaced by what the others show', () => {
    const frames = learn(40, (i) => SHIFTS.map((shift, k) => pointsOf(k === 2 && misread(i) ? { ...move(i), armRaiseL: 175, armRaiseR: 175 } : move(i), shift)));
    for (let i = 20; i < 24; i += 1) expect(Math.abs(frames[i]!.armRaiseL - move(i).armRaiseL), `frame ${i}`).toBeLessThan(15);
    // Recorded for the operator: most frames were read from the group.
    const recorder = new DanceRecorder();
    for (let i = 0; i < 10; i += 1) recorder.add(i / LEARNED_FPS, SHIFTS.map((shift) => pointsOf(move(i), shift)), ASPECT);
    const quality = recorder.finish('abcdefghijk')!.quality!;
    expect(quality.grouped).toBeGreaterThan(0.8);
    expect(quality.dropped).toBe(0);
    expect(decodeLearned(encodeLearned(recorder.finish('abcdefghijk')!))!.quality).toEqual(quality);
  });

  it('alone, a reading that jumps for a few frames is dropped and filled in; a change that lasts is kept', () => {
    const jumpy = learn(40, (i) => [pointsOf(misread(i) && i < 22 ? { ...move(i), armRaiseL: 175 } : move(i))]);
    for (const i of [20, 21]) expect(Math.abs(jumpy[i]!.armRaiseL - move(i).armRaiseL), `frame ${i}`).toBeLessThan(20);
    const lasting = learn(40, (i) => [pointsOf(i >= 20 ? { ...move(i), armRaiseL: 175 } : move(i))]);
    expect(lasting[30]!.armRaiseL).toBeGreaterThan(160);
  });

  it('the centre dancing a part of their own while the others agree keeps the centre\'s move', () => {
    const solo = (i: number): Pose => ({ ...move(i), armRaiseL: 140 + 20 * Math.sin(i / 2), armRaiseR: 140 + 20 * Math.cos(i / 2) });
    const frames = learn(40, (i) => SHIFTS.map((shift, k) => pointsOf(k === 2 && i >= 10 ? solo(i) : move(i), shift)));
    // A jump at the start of the part (dropped for a moment), then the centre's own move.
    expect(frames[30]!.armRaiseL).toBeGreaterThan(130);
  });
});

describe('learning across camera cuts, smoothed (D-109) [F-M12-21]', () => {
  it('a new camera angle is not a turn or a step of the dancer: the facing and the place go on from before', () => {
    const truth = Array.from({ length: 60 }, (_, i): Pose => ({ ...STANCE, armRaiseL: 60 + 40 * Math.sin(i / 4), turn: 0 }));
    const learn = (markCut: boolean) => {
      const recorder = new DanceRecorder();
      truth.forEach((pose, i) => {
        // From frame 30 on the camera films from 40° to the side, and the dancer is elsewhere in the picture.
        const after = i >= 30;
        const seen = pointsOf(after ? { ...pose, turn: 40 } : pose, after ? 0.2 : 0);
        recorder.add(i / LEARNED_FPS, [seen], ASPECT, markCut && i === 30);
      });
      return recorder.finish('abcdefghijk')!;
    };
    const marked = learn(true);
    for (const pose of marked.frames.slice(35)) expect(Math.abs(pose!.turn)).toBeLessThan(8);
    for (const pose of marked.frames) expect(Math.abs(pose!.rootX)).toBeLessThan(0.05);
    // The pictures blending the two shots are not read; the gap is filled in.
    expect(marked.frames).toHaveLength(60);
    // One cut in six seconds (counted over at least ten seconds): 6 a minute.
    expect(marked.quality).toMatchObject({ switchesPerMin: 0, cutsPerMin: 6 });
    // Without knowing about the cut the coach would turn and step away.
    const unmarked = learn(false);
    expect(Math.abs(unmarked.frames[45]!.turn)).toBeGreaterThan(25);
  });

  it('the picture changing before the dancer was seen (a black screen, a title) is not counted as a cut (D-178)', () => {
    const recorder = new DanceRecorder();
    recorder.add(0, [], ASPECT);
    for (let i = 0; i < 60; i += 1) recorder.add((i + 1) / LEARNED_FPS, [pointsOf({ ...STANCE, armRaiseL: 60 }, 0)], ASPECT, i === 0 || i === 40);
    expect(recorder.finish('abcdefghijk')!.quality).toMatchObject({ cutsPerMin: 6 });
  });

  it('a video cutting between angles too often is not kept automatically; the figure is stored and read back', () => {
    expect(learnedQualityOk({ jitter: 6, switchesPerMin: 1, unclear: 0.1, cutsPerMin: 2 })).toBe(true);
    expect(learnedQualityOk({ jitter: 6, switchesPerMin: 1, unclear: 0.1, cutsPerMin: 8 })).toBe(false);
    const two: LearnedDance = { version: 1, fps: LEARNED_FPS, startSec: 0, sourceVideoId: 'abcdefghijk', frames: [STANCE, STANCE] };
    const stored = { ...encodeLearned(two), quality: { jitter: 1, switchesPerMin: 0, unclear: 0, cutsPerMin: 4.5 } };
    expect(decodeLearned(stored)!.quality).toMatchObject({ cutsPerMin: 4.5 });
  });

  it('smoothing takes the shaking out of slow moves without dulling a fast one or making it late', () => {
    let seed = 11;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const fps = LEARNED_FPS;
    const slow = Array.from({ length: 100 }, (_, i) => 60 + 20 * Math.sin(i / fps));
    const noisy = slow.map((value) => value + (random() - 0.5) * 12);
    const smooth = oneEuroBoth(noisy, fps);
    const error = (values: number[]) => values.reduce((sum, value, i) => sum + Math.abs(value - slow[i]!), 0) / values.length;
    expect(error(smooth)).toBeLessThan(error(noisy) * 0.6);
    // A fast move: an arm up and down within half a second.
    const fast = Array.from({ length: 40 }, (_, i) => (i >= 15 && i <= 20 ? 30 + 120 * Math.sin(((i - 15) / 5) * Math.PI) : 30));
    const kept = oneEuroBoth(fast, fps);
    expect(Math.max(...kept)).toBeGreaterThan(30 + 120 * 0.75);
    expect(kept.indexOf(Math.max(...kept))).toBeGreaterThanOrEqual(17);
    expect(kept.indexOf(Math.max(...kept))).toBeLessThanOrEqual(18);
  });
});

describe('camera cuts in the picture (D-109) [F-M12-21]', () => {
  const picture = (paint: (x: number, y: number) => [number, number, number]) => {
    const data = new Uint8ClampedArray(64 * 36 * 4);
    for (let y = 0; y < 36; y += 1)
      for (let x = 0; x < 64; x += 1) {
        const [r, g, b] = paint(x, y);
        data.set([r, g, b, 255], (y * 64 + x) * 4);
      }
    return data;
  };
  // A grey room with a dancer (a red block) at a place across the picture.
  const room = (dancerX: number) => picture((x, y) => (x >= dancerX && x < dancerX + 8 && y >= 6 ? [200, 40, 60] : [120 + (y % 5), 120, 125]));
  const otherShot = picture((x, y) => [30 + x, 80 + y * 2, 200 - x]);

  it('a dancer moving changes a part of the picture, even a lot; another shot changes nearly all of it', () => {
    const moved = contentChange(hsvOf(room(20)), hsvOf(room(26)), 64);
    expect(moved.share).toBeLessThan(CUT_SHARE);
    const cut = contentChange(hsvOf(room(20)), hsvOf(otherShot), 64);
    expect(cut.average).toBeGreaterThan(CUT_THRESHOLD);
    expect(cut.share).toBeGreaterThan(CUT_SHARE);
    // A dancer as tall as the picture and a third of its width, stepping far in 0.1 s, is still not a cut.
    const big = (x0: number) => picture((x, y) => (x >= x0 && x < x0 + 20 && y >= 2 ? [200, 40, 60] : [120, 120, 125]));
    expect(cutsOf([big(10), big(10), big(10), big(20), big(20), big(20), big(20)])).toEqual([]);
  });

  /** The places in a row of pictures 0.1 s apart where a cut starts. */
  const cutsOf = (shots: Uint8ClampedArray[]): number[] => {
    const cuts = new CutDetector(64);
    return shots.flatMap((rgba, i) => (cuts.feed(rgba, i * 0.1) ? [Math.round(cuts.lastCutSec * 10)] : []));
  };
  const times = (count: number, make: (i: number) => Uint8ClampedArray) => Array.from({ length: count }, (_, i) => make(i));

  it('a cut is known a few pictures later, counted once, at the picture it happened', () => {
    expect(cutsOf([...times(5, (i) => room(20 + i)), ...times(8, () => otherShot), ...times(6, (i) => room(30 + i))])).toEqual([5, 13]);
    const cuts = new CutDetector(64);
    const waiting = [...times(5, (i) => room(20 + i)), ...times(6, () => otherShot)].map((rgba, i) => {
      cuts.feed(rgba, i * 0.1);
      return cuts.pending;
    });
    // From the change on, until it is known.
    expect(waiting).toEqual([false, false, false, false, false, true, true, true, false, false, false]);
  });

  it('a cut inside an upright video is found: the black bars beside it are left out (D-179)', () => {
    const upright = (paint: (x: number, y: number) => [number, number, number]) => picture((x, y) => (x < 22 || x >= 42 ? [0, 0, 0] : paint(x, y)));
    const one = upright((x, y) => (x > 28 && x < 36 && y > 8 ? [200, 40, 60] : [150 + (y % 5), 150, 155]));
    const two = upright((x, y) => [30 + x, 80 + y * 2, 200 - x]);
    expect(contentChange(hsvOf(one), hsvOf(two), 64).share).toBeLessThan(CUT_SHARE);
    expect(blackBars((i) => Math.max(one[i * 4]!, one[i * 4 + 1]!, one[i * 4 + 2]!), 64, 36)).toEqual({ x: 22, y: 0 });
    expect(cutsOf([...times(5, () => one), ...times(5, () => two)])).toEqual([5]);
    // Dark on one side only, or all black: no bars.
    expect(blackBars((i) => (i % 64 < 20 ? 0 : 100), 64, 36)).toEqual({ x: 0, y: 0 });
    expect(blackBars(() => 0, 64, 36)).toEqual({ x: 0, y: 0 });
  });

  it('the bars beside a Shorts video are left out although the player writes its logo, title and buttons on them (D-186)', () => {
    const W = 640;
    const H = 360;
    const sign = (x: number, y: number) => (x > 10 && x < 56 && y > 8 && y < 24) || (x > 10 && x < 92 && ((y > 312 && y < 324) || (y > 334 && y < 346))) || (x > 610 && x < 630 && ((y > 8 && y < 24) || (y > 272 && y < 304) || (y > 316 && y < 342)));
    const shorts = (inside: (x: number, y: number) => number) => (i: number) => {
      const x = i % W;
      const y = Math.floor(i / W);
      return x >= 219 && x < 421 ? inside(x, y) : sign(x, y) ? 255 : 0;
    };
    expect(blackBars(shorts((x, y) => 110 + ((x + y) % 9)), W, H)).toEqual({ x: 219, y: 0 });
    // A dancer in a pool of light on a dark stage, with a caption: all of it is the video.
    const stage = (i: number) => {
      const x = i % W;
      const y = Math.floor(i / W);
      return y > 330 ? 90 : Math.hypot(x - 320, y - 180) < 120 ? 150 : 0;
    };
    expect(blackBars(stage, W, H)).toEqual({ x: 0, y: 0 });
  });

  it('a flash, a lamp that changes and a shaking camera are no cuts (D-179)', () => {
    const scene = (dx: number, light: number) =>
      picture((x, y) => {
        const u = x + dx;
        const v = Math.min(255, (40 + 60 * (Math.floor(u / 9) % 2) + 50 * (Math.floor(y / 7) % 2) + (u > 25 && u < 33 ? 60 : 0)) * light);
        return [v, v * 0.95, v * 0.9];
      });
    const still = times(5, () => scene(0, 1));
    expect(cutsOf([...still, scene(0, 2.4), ...still])).toEqual([]);
    expect(cutsOf([...still, ...times(6, () => scene(0, 0.35))])).toEqual([]);
    expect(cutsOf([...still, ...times(8, (i) => scene(i % 2 ? 4 : -4, 1))])).toEqual([]);
  });

  it('the player moved on the page: the pictures of the next half second are not compared (D-178)', () => {
    const place = new BoxWatch();
    const box = { left: 10, top: 20, width: 640, height: 360 };
    expect(place.moved(box, 0)).toBe(true);
    expect(place.moved(box, 600)).toBe(false);
    expect(place.moved({ ...box, top: 21 }, 700)).toBe(false);
    expect(place.moved({ ...box, top: -80 }, 800)).toBe(true);
    expect(place.moved({ ...box, top: -80 }, 1200)).toBe(true);
    expect(place.moved({ ...box, top: -80 }, 1400)).toBe(false);
  });

  it('a hue that goes round (179 → 0) is no cut, and a grey room changing its tint hardly changes', () => {
    // Every pixel is the same red whose hue is 179 in one picture and 0 in the next.
    const red = (hue: number) => picture(() => (hue === 0 ? [255, 0, 0] : [255, 0, 9]));
    expect(contentChange(hsvOf(red(0)), hsvOf(red(179)), 64).average).toBeLessThan(CUT_THRESHOLD);
    const cuts = new CutDetector(64);
    cuts.feed(red(0), 0);
    expect(cuts.feed(red(179), 0.1)).toBe(false);
    // Colour noise in a nearly black picture is no cut either.
    const dark = (kind: number) => picture(() => (kind === 0 ? [1, 0, 0] : [0, 1, 1]));
    expect(contentChange(hsvOf(dark(0)), hsvOf(dark(1)), 64).average).toBeLessThan(CUT_THRESHOLD);
    // Nearly grey pixels have an unsteady hue: it counts for little (hue 60 against 120 here).
    const tint = (kind: number) => picture(() => (kind === 0 ? [120, 121, 120] : [120, 120, 121]));
    expect(contentChange(hsvOf(tint(0)), hsvOf(tint(1)), 64).average).toBeLessThan(2);
  });
});

describe('the head and quick moves as in the video (D-151) [F-M12-49]', () => {
  /** How far a pose looks down (+) or up (-), in degrees. */
  const lookingDown = (pose: Pose): number => (Math.asin(solvePose(pose).frames.head[7]) * 180) / Math.PI;
  // Nose, ears, shoulders and hips of people in photographs as the estimator (pose_landmarker_heavy)
  // read them, [x, y, z] in a square picture. Made from people, not from the coach's own body: a
  // picture drawn from the rig cannot show that the rig puts something in the wrong place.
  const PEOPLE = [
    { who: 'a footballer facing the camera', points: { nose: [0.603, 0.092, -0.434], earL: [0.641, 0.089, -0.214], earR: [0.577, 0.089, -0.2], shoulderL: [0.696, 0.188, -0.144], shoulderR: [0.536, 0.193, -0.088], hipL: [0.683, 0.435, -0.004], hipR: [0.584, 0.435, 0.003] } },
    { who: 'a tennis player', points: { nose: [0.416, 0.198, -0.848], earL: [0.549, 0.205, -0.541], earR: [0.439, 0.178, -0.362], shoulderL: [0.704, 0.439, -0.294], shoulderR: [0.345, 0.431, -0.109], hipL: [0.608, 0.987, 0.004], hipR: [0.386, 0.975, -0.005] } },
    { who: 'a boy eating', points: { nose: [0.52, 0.249, -0.756], earL: [0.61, 0.234, -0.144], earR: [0.39, 0.204, -0.339], shoulderL: [0.64, 0.508, 0.179], shoulderR: [0.218, 0.475, -0.195], hipL: [0.56, 1.062, 0.135], hipR: [0.291, 1.095, -0.135] } },
    { who: 'a boy on a ramp', points: { nose: [0.577, 0.365, -0.402], earL: [0.605, 0.35, -0.291], earR: [0.569, 0.358, -0.223], shoulderL: [0.652, 0.409, -0.199], shoulderR: [0.564, 0.408, -0.098], hipL: [0.632, 0.569, -0.025], hipR: [0.583, 0.567, 0.025] } },
    { who: 'a woman from the side', points: { nose: [0.491, 0.345, 0.094], earL: [0.462, 0.336, 0.12], earR: [0.464, 0.338, -0.039], shoulderL: [0.392, 0.392, 0.19], shoulderR: [0.481, 0.407, -0.15], hipL: [0.333, 0.567, 0.099], hipR: [0.388, 0.585, -0.099] } },
  ] as const;
  const read = (person: (typeof PEOPLE)[number]['points']): Landmark[] => {
    const points: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0 }));
    for (const [name, [x, y, z]] of Object.entries(person)) points[LM[name as keyof typeof LM]] = { x, y, z, visibility: 0.99 };
    return points;
  };

  it('people looking ahead are read as looking ahead, not at the floor', () => {
    for (const { who, points } of PEOPLE) {
      let pose: Pose | undefined;
      for (let i = 0; i < 5; i += 1) pose = fitPose(read(points), { start: pose, aspect: 1, continuous: true })!;
      // Before D-151 each of them was 37 to 53 degrees off, nearly all of them looking down.
      expect(Math.abs(lookingDown(pose!)), who).toBeLessThan(12);
    }
  });

  it('a nod, a look to the side and a tilt of the head are read', () => {
    const errors: string[] = [];
    let worst = 0;
    for (const [dof, value] of [['headNod', 30], ['headNod', -20], ['headTurn', 45], ['headTurn', -45], ['headTilt', 20], ['headTilt', -20]] as const) {
      const fitted = fitPose(pointsOf({ ...STANCE, [dof]: value }), { aspect: ASPECT })!;
      // Where the face points and how the head tilts; the neck and the body may share a turn.
      const now: readonly number[] = solvePose(fitted).frames.head;
      const truth: readonly number[] = solvePose({ ...STANCE, [dof]: value }).frames.head;
      for (const column of [1, 2]) {
        const cos = [0, 3, 6].reduce((sum, row) => sum + now[row + column]! * truth[row + column]!, 0);
        errors.push(`${dof} ${value} axis ${column}: ${Math.round((Math.acos(Math.min(1, cos)) * 180) / Math.PI)}`);
        worst = Math.max(worst, (Math.acos(Math.min(1, cos)) * 180) / Math.PI);
      }
    }
    expect(worst, errors.join(', ')).toBeLessThan(15);
  });

  it('what was learned while the nose was taken for the middle of the head is set level when it is read, once', () => {
    // Someone looking ahead, as stored before: the nose in front of the neck read as a head bent forward.
    const old: Pose = { ...STANCE, bend: 17, headNod: 30 };
    expect(lookingDown(old)).toBeGreaterThan(40);
    expect(Math.abs(lookingDown(levelHead(old)))).toBeLessThan(8);
    const stored = encodeLearned({ version: 1, fps: LEARNED_FPS, startSec: 0, sourceVideoId: 'abcdefghijk', frames: [old, old] });
    const { head, ...before } = stored;
    expect(head).toBe('face');
    const level = decodeLearned(before)!;
    expect(Math.abs(lookingDown(level.frames[0]!))).toBeLessThan(8);
    expect(level.frames[0]).toMatchObject({ armRaiseL: old.armRaiseL, kneeL: old.kneeL, bend: old.bend });
    // Stored again it is left alone.
    expect(decodeLearned(encodeLearned(level))!.frames[0]!.headNod).toBeCloseTo(level.frames[0]!.headNod, 5);
    expect(FACE.nose[2]).toBeGreaterThan(0);
  });

  it('a dance read the earlier way is known, and is not averaged into one read the way of now', () => {
    const recorder = new DanceRecorder();
    for (let i = 0; i < 90; i += 1) recorder.add(i / LEARNED_FPS, [pointsOf({ ...STANCE, armRaiseL: 70 - 50 * Math.cos(i / 10) })], ASPECT);
    const now = decodeLearned(encodeLearned(recorder.finish('abcdefghijk')!))!;
    expect(learnedOutdated(now.quality)).toBe(false);
    const { reader, ...quality } = now.quality!;
    expect(reader).toBe(LEARNED_READER);
    const earlier: LearnedDance = { ...now, quality };
    expect(learnedOutdated(earlier.quality)).toBe(true);
    expect(mergeLearned(now, now)).not.toBeNull();
    expect(mergeLearned(now, earlier)).toBeNull();
    expect(learnedOutdated(combineReadings([now, now])!.dance.quality)).toBe(false);
  });

  it('an arm waving twice a second still waves after the scan', () => {
    const range = (period: number): number => {
      const recorder = new DanceRecorder();
      for (let i = 0; i < 120; i += 1) recorder.add(i / LEARNED_FPS, [pointsOf({ ...STANCE, armRaiseL: 70 - 50 * Math.cos((2 * Math.PI * i) / LEARNED_FPS / period), elbowL: 5 })], ASPECT);
      const values = recorder.finish('abcdefghijk')!.frames.slice(30, 90).map((pose) => pose!.armRaiseL);
      return Math.max(...values) - Math.min(...values);
    };
    // Of 100 degrees. Before D-151: 58 and 0.
    expect(range(1)).toBeGreaterThan(85);
    expect(range(0.5)).toBeGreaterThan(60);
  });
});
