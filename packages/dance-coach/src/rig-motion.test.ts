import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROPORTIONS,
  DIFFICULTIES,
  DOFS,
  DOF_LIMITS,
  JOINTS,
  MOVES,
  MOVE_FAMILIES,
  MOVE_IDS,
  PRACTICE_PARTS,
  STANCE,
  ZERO_POSE,
  buildTrack,
  completePose,
  distance,
  getMove,
  locate,
  measureComplexity,
  mirrorPose,
  mirrorRig,
  nextMove,
  parseMoveRef,
  practiceTimeline,
  sectionStartBeat,
  solvePose,
  timelinePose,
  performPose,
  trackPose,
  type Move,
  type Pose,
  type Proportions,
} from './index';

const SHORT: Proportions = { ...DEFAULT_PROPORTIONS, legUpper: 0.165, legLower: 0.165, head: 0.135, armUpper: 0.145 };

/** Every pose the library contains, plus poses in between. */
function samplePoses(): Pose[] {
  const poses: Pose[] = [STANCE, ZERO_POSE];
  for (const difficulty of DIFFICULTIES) {
    const timeline = practiceTimeline(difficulty);
    for (let beat = 0; beat < timeline.beats; beat += 0.37) poses.push(timelinePose(timeline, beat));
  }
  return poses;
}

describe('common rig', () => {
  it('keeps every bone at its length in every pose, for different bodies', () => {
    for (const p of [DEFAULT_PROPORTIONS, SHORT]) {
      for (const pose of samplePoses()) {
        const { joints: j } = solvePose(pose, p);
        for (const side of ['L', 'R'] as const) {
          expect(distance(j[`shoulder${side}`], j[`elbow${side}`])).toBeCloseTo(p.armUpper, 6);
          expect(distance(j[`elbow${side}`], j[`wrist${side}`])).toBeCloseTo(p.armLower, 6);
          expect(distance(j[`hip${side}`], j[`knee${side}`])).toBeCloseTo(p.legUpper, 6);
          expect(distance(j[`knee${side}`], j[`ankle${side}`])).toBeCloseTo(p.legLower, 6);
        }
        expect(distance(j.hipL, j.hipR)).toBeCloseTo(p.hipWidth, 6);
        expect(distance(j.shoulderL, j.shoulderR)).toBeCloseTo(p.shoulderWidth, 6);
        for (const name of JOINTS) for (const value of j[name]) expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  it('stands on the floor: the lower foot is at foot height, a jump lifts it', () => {
    for (const pose of samplePoses()) {
      const { joints: j } = solvePose(pose);
      expect(Math.min(j.ankleL[1], j.ankleR[1])).toBeCloseTo(DEFAULT_PROPORTIONS.foot + pose.rootY, 6);
    }
    const jump = solvePose(completePose({ rootY: 0.1 }));
    expect(jump.joints.ankleL[1]).toBeCloseTo(DEFAULT_PROPORTIONS.foot + 0.1, 6);
  });

  it('has its left side at +x and raises an arm sideways', () => {
    const rest = solvePose(STANCE).joints;
    expect(rest.shoulderL[0]).toBeGreaterThan(0);
    expect(rest.shoulderR[0]).toBeLessThan(0);
    const side = solvePose(completePose({ armRaiseL: 90, armSwingL: 0, elbowL: 0 })).joints;
    expect(side.wristL[0]).toBeGreaterThan(side.shoulderL[0] + 0.3);
    expect(side.wristL[1]).toBeCloseTo(side.shoulderL[1], 6);
    const up = solvePose(completePose({ armRaiseR: 180, armSwingR: 0, elbowR: 0 })).joints;
    expect(up.wristR[1]).toBeGreaterThan(up.shoulderR[1] + 0.3);
  });

  it('pulls values back into their limits', () => {
    const pose = completePose({ elbowL: 999, kneeR: -50, rootY: Number.NaN });
    expect(pose.elbowL).toBe(DOF_LIMITS.elbowL[1]);
    expect(pose.kneeR).toBe(DOF_LIMITS.kneeR[0]);
    expect(pose.rootY).toBe(0);
    expect(pose.armRaiseL).toBe(STANCE.armRaiseL);
  });

  it('mirrors: twice is the original, and the mirrored pose is the mirror picture', () => {
    for (const pose of samplePoses().slice(0, 60)) {
      const twice = mirrorPose(mirrorPose(pose));
      for (const dof of DOFS) expect(twice[dof]).toBeCloseTo(pose[dof], 9);
      const a = solvePose(mirrorPose(pose)).joints;
      const b = mirrorRig(solvePose(pose)).joints;
      for (const name of JOINTS) for (let i = 0; i < 3; i += 1) expect(a[name][i]).toBeCloseTo(b[name][i]!, 6);
    }
  });
});

describe('move library', () => {
  const moves = MOVE_IDS.map((id) => getMove(id)!);

  it('has an idle move and six families at three levels', () => {
    expect(moves).toHaveLength(19);
    expect(getMove('idle')!.level).toBe(0);
    for (const family of MOVE_FAMILIES) {
      const levels = moves.filter((move) => move.family === family).map((move) => move.level).sort();
      expect(levels, family).toEqual([1, 2, 3]);
    }
  });

  it('contains only valid keyframes', () => {
    for (const move of moves) {
      expect(move.beats, move.id).toBe(4);
      expect(move.keyframes.length, move.id).toBeGreaterThan(0);
      let previous = -1;
      for (const frame of move.keyframes) {
        expect(frame.at, move.id).toBeGreaterThan(previous);
        expect(frame.at, move.id).toBeLessThan(move.beats);
        previous = frame.at;
        for (const [dof, value] of Object.entries(frame.pose)) {
          const [min, max] = DOF_LIMITS[dof as keyof typeof DOF_LIMITS];
          expect(value, `${move.id}.${dof}`).toBeGreaterThanOrEqual(min);
          expect(value, `${move.id}.${dof}`).toBeLessThanOrEqual(max);
        }
      }
      expect((move.netTurn ?? 0) % 360, move.id).toBe(0);
    }
  });

  const partsOf = (move: Move) => measureComplexity({ points: buildTrack([{ move, mirrored: false, startBeat: 0 }], { beats: move.beats, loop: true }).points, beats: move.beats });

  it('level 1 stays on the spot; level 3 uses the whole body', () => {
    for (const move of moves.filter((item) => item.level === 1)) {
      const { parts } = partsOf(move);
      // the arms take a shape (they may hold it for the whole bar, as in the heart)
      expect(move.keyframes.some((frame) => Object.keys(frame.pose).some((dof) => dof.startsWith('arm') || dof.startsWith('elbow'))), move.id).toBe(true);
      expect(parts, move.id).not.toContain('turn');
      expect(parts, move.id).not.toContain('jump');
      expect(parts, move.id).not.toContain('travel');
      expect(move.keyframes.every((frame) => Number.isInteger(frame.at)), move.id).toBe(true);
    }
    for (const move of moves.filter((item) => item.level === 3)) {
      const measured = partsOf(move);
      expect(measured.parts, move.id).toContain('arms');
      expect(measured.parts, move.id).toContain('legs');
      const demanding = measured.parts.includes('turn') || measured.parts.includes('jump') || measured.offBeat > 0;
      expect(demanding, move.id).toBe(true);
    }
  });

  it('gets harder inside every family', () => {
    for (const family of MOVE_FAMILIES) {
      const byLevel = [1, 2, 3].map((level) => partsOf(moves.find((move) => move.family === family && move.level === level)!).score);
      expect(byLevel[0]!, family).toBeLessThan(byLevel[1]!);
      expect(byLevel[1]!, family).toBeLessThan(byLevel[2]!);
    }
  });

  it('brings the hands together for a clap and for the heart', () => {
    const closest = (id: string) => Math.min(...getMove(id)!.keyframes.map((frame) => {
      const { joints } = solvePose(completePose(frame.pose));
      return distance(joints.handL, joints.handR);
    }));
    expect(closest('sway-clap')).toBeLessThan(0.08);
    expect(closest('heart-sway')).toBeLessThan(0.08);
    const heart = solvePose(completePose(getMove('heart-sway')!.keyframes[0]!.pose)).joints;
    expect(heart.handL[1]).toBeGreaterThan(heart.head[1]);
  });

  it('reads move references', () => {
    expect(parseMoveRef('spin-point@m')).toEqual({ id: 'spin-point', mirrored: true });
    expect(parseMoveRef('twist')).toEqual({ id: 'twist', mirrored: false });
  });
});

describe('tracks', () => {
  it('reaches a pose on its beat and holds the previous one before a snap', () => {
    const move: Move = { id: 't', beats: 4, level: 1, family: 'x', groove: 0, keyframes: [{ at: 0, pose: { armRaiseL: 20 }, ease: 'hit' }, { at: 2, pose: { armRaiseL: 120 }, ease: 'snap' }] };
    const track = buildTrack([{ move, mirrored: false, startBeat: 0 }], { beats: 4, loop: true });
    expect(trackPose(track, 0).armRaiseL).toBeCloseTo(20, 6);
    expect(trackPose(track, 1.6).armRaiseL).toBeCloseTo(20, 6);
    expect(trackPose(track, 1.85).armRaiseL).toBeGreaterThan(20);
    expect(trackPose(track, 1.85).armRaiseL).toBeLessThan(120);
    expect(trackPose(track, 2).armRaiseL).toBeCloseTo(120, 6);
    expect(trackPose(track, 3).armRaiseL).toBeCloseTo(120, 6);
    // looping: the same one bar later
    expect(trackPose(track, 6).armRaiseL).toBeCloseTo(120, 6);
  });

  it('mirrors a move and keeps turning after a spin', () => {
    const spin = MOVES.get('spin-point')!;
    expect(Math.abs(spin.netTurn ?? 0)).toBe(360);
    const track = buildTrack([
      { move: spin, mirrored: false, startBeat: 0 },
      { move: spin, mirrored: true, startBeat: 4 },
      { move: spin, mirrored: false, startBeat: 8 },
    ], { beats: 12, loop: true });
    expect(track.netTurn).toBe(spin.netTurn);
    // no unwinding between passes: the turn changes smoothly across the loop point
    const before = trackPose(track, 12 - 0.01).turn;
    const after = trackPose(track, 12 + 0.01).turn;
    expect(Math.abs(after - before)).toBeLessThan(30);
    expect(trackPose(track, 12 + 1).turn - trackPose(track, 1).turn).toBeCloseTo(track.netTurn, 6);
    // no jump of the turn anywhere
    let previous = trackPose(track, 0).turn;
    for (let beat = 0.02; beat < 24; beat += 0.02) {
      const turn = trackPose(track, beat).turn;
      expect(Math.abs(turn - previous)).toBeLessThan(40);
      previous = turn;
    }
  });

  it('moves the knees on the beat (groove) without leaving the limits', () => {
    const timeline = practiceTimeline('easy');
    const on = timelinePose(timeline, 1);
    const off = timelinePose(timeline, 1.5);
    expect(on.kneeL).toBeGreaterThan(off.kneeL - 20);
    for (let beat = 0; beat < timeline.beats; beat += 0.1) {
      const pose = timelinePose(timeline, beat);
      for (const dof of DOFS) if (dof !== 'turn') {
        expect(pose[dof], dof).toBeGreaterThanOrEqual(DOF_LIMITS[dof][0] - 1e-6);
        expect(pose[dof], dof).toBeLessThanOrEqual(DOF_LIMITS[dof][1] + 1e-6);
      }
    }
  });
});

describe('practice routine', () => {
  it('[F-M12-01] hand-made practice moves differ between the levels in the moves themselves, not in speed', () => {
    const [easy, medium, hard] = DIFFICULTIES.map((difficulty) => practiceTimeline(difficulty)) as [ReturnType<typeof practiceTimeline>, ReturnType<typeof practiceTimeline>, ReturnType<typeof practiceTimeline>];
    // the same length on the same beats: nothing is made harder by playing it faster
    expect(easy.beats).toBe(64);
    expect(medium.beats).toBe(64);
    expect(hard.beats).toBe(64);
    for (const timeline of [easy, medium, hard]) expect(timeline.sections.map((s) => [s.id, s.startBeat, s.beats])).toEqual([['a', 0, 16], ['b', 16, 16], ['c', 32, 16], ['d', 48, 16]]);

    // different moves
    const ids = (t: typeof easy) => new Set(t.moves.map((move) => move.id));
    expect([...ids(easy)].filter((id) => ids(hard).has(id))).toEqual([]);
    expect([...ids(easy)].filter((id) => ids(medium).has(id))).toEqual([]);
    expect(easy.moves.every((move) => move.level === 1)).toBe(true);
    expect(medium.moves.every((move) => move.level === 2)).toBe(true);
    expect(hard.moves.some((move) => move.level === 3)).toBe(true);
    expect(Math.max(...hard.moves.map((move) => move.level))).toBe(3);

    // measurably more complex
    expect(easy.complexity.score).toBeLessThan(medium.complexity.score);
    expect(medium.complexity.score).toBeLessThan(hard.complexity.score);
    expect(easy.complexity.activeDofs).toBeLessThan(medium.complexity.activeDofs);
    expect(medium.complexity.activeDofs).toBeLessThanOrEqual(hard.complexity.activeDofs);
    expect(easy.complexity.parts).not.toContain('travel');
    expect(medium.complexity.parts).toContain('legs');
    expect(hard.complexity.parts).toEqual(expect.arrayContaining(['turn', 'jump']));
    expect(hard.complexity.posesPerBeat).toBeGreaterThan(easy.complexity.posesPerBeat);
    expect(hard.complexity.offBeat).toBeGreaterThan(0);
    expect(easy.complexity.offBeat).toBe(0);
    expect(hard.complexity.travelPerBeat).toBeGreaterThan(easy.complexity.travelPerBeat);
  });

  it('uses only moves of the library, four bars per part', () => {
    for (const part of PRACTICE_PARTS) for (const difficulty of DIFFICULTIES) {
      expect(part.moves[difficulty]).toHaveLength(4);
      for (const ref of part.moves[difficulty]) expect(MOVES.has(parseMoveRef(ref).id), ref).toBe(true);
    }
  });

  it('tells which part, move and count a beat of the song is in', () => {
    const timeline = practiceTimeline('medium');
    const at = locate(timeline, 21.5);
    expect(at.section.id).toBe('b');
    expect(at.move.ref).toBe('reach-step');
    expect(at.moveBeat).toBeCloseTo(1.5, 9);
    expect(at.count).toBe(1);
    expect(at.lap).toBe(0);
    const later = locate(timeline, 64 + 28);
    expect(later.lap).toBe(1);
    expect(later.move.ref).toBe('diagonal-point@m');
    expect(later.move.mirrored).toBe(true);
    expect(nextMove(timeline, later)!.ref).toBe('knee-punch');
    expect(nextMove(timeline, locate(timeline, 63))!.ref).toBe(timeline.moves[0]!.ref);
    expect(sectionStartBeat(timeline, 2, 0)).toBe(32);
    expect(sectionStartBeat(timeline, 2, 3)).toBe(3 * 64 + 32);
    expect(sectionStartBeat(timeline, 9)).toBeNull();
    expect(locate(timeline, -1).count).toBe(3);
  });
});

describe('performance of a track [F-M12-04]', () => {
  const hold: Move = { id: 'h', beats: 4, level: 1, family: 'x', groove: 0.4, keyframes: [{ at: 0, pose: { armRaiseL: 20 }, ease: 'hit' }, { at: 2, pose: { armRaiseL: 120, elbowL: 10 }, ease: 'snap' }] };
  const track = buildTrack([{ move: hold, mirrored: false, startBeat: 0 }], { beats: 4, loop: true });

  it('keeps a held pose alive: the body moves between two beats although the target does not', () => {
    expect(trackPose(track, 2.5)).toEqual(trackPose(track, 3.5));
    const a = performPose(track, 2.5);
    const b = performPose(track, 3.5);
    expect(Math.abs(a.hipSway - b.hipSway)).toBeGreaterThan(3);
  });

  it('lets the arm arrive a moment after the body and carry on a little past a quick move', () => {
    // On the beat the target is already reached; the shown arm is still on its way.
    expect(performPose(track, 2).armRaiseL).toBeLessThan(trackPose(track, 2).armRaiseL - 5);
    // Just after the beat it swings past the target, then settles on it.
    const past = Math.max(...[2.1, 2.15, 2.2, 2.25, 2.3].map((at) => performPose(track, at).armRaiseL));
    expect(past).toBeGreaterThan(120);
    expect(past).toBeLessThan(140);
    expect(performPose(track, 3).armRaiseL).toBeCloseTo(120 - 2 * (0.5 + 0.4), 0);
  });

  it('stays close to the target and inside the limits for every move of the library', () => {
    for (const move of MOVES.values()) {
      const moveTrack = buildTrack([{ move, mirrored: false, startBeat: 0 }], { beats: move.beats, loop: true });
      for (let at = 0; at < move.beats; at += 0.125) {
        const shown = performPose(moveTrack, at);
        for (const dof of DOFS) {
          expect(shown[dof], `${move.id} ${dof} @${at}`).toBeGreaterThanOrEqual(DOF_LIMITS[dof][0]);
          expect(shown[dof], `${move.id} ${dof} @${at}`).toBeLessThanOrEqual(DOF_LIMITS[dof][1]);
        }
        // The body itself (where it stands and which way it faces) is the target's.
        expect(shown.turn, move.id).toBeCloseTo(trackPose(moveTrack, at).turn, 6);
      }
    }
  });
});
