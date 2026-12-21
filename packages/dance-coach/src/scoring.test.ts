import { describe, expect, it } from 'vitest';
import {
  LANDMARK_COUNT,
  LM,
  PoseScorer,
  STANCE,
  armSimilarity,
  completePose,
  directionSimilarity,
  expectedDirection,
  landmarksFromRig,
  mirrorPose,
  observedDirection,
  SCORE_WEIGHTS,
  pickTiming,
  practiceScore,
  timingGrade,
  practiceTimeline,
  sanitizeLandmarks,
  solvePose,
  timelinePose,
  type Landmark,
  type Pose,
} from './index';

const timeline = practiceTimeline('medium');
const coach = (beat: number): Pose => timelinePose(timeline, beat);
const BPS = 2; // 120 BPM

/** A virtual dancer in front of a virtual camera: 4 seconds at 15 frames per second. */
function dance(dancer: (beat: number) => Pose | null, options: { lagMs?: number; aspect?: number } = {}): PoseScorer {
  const scorer = new PoseScorer({ poseAt: coach, aspect: options.aspect });
  for (let i = 0; i < 60; i += 1) {
    const atMs = 10_000 + i * (1000 / 15);
    const beat = 16 + ((atMs - 10_000) / 1000) * BPS;
    const pose = dancer(beat - ((options.lagMs ?? 0) / 1000) * BPS);
    scorer.push({ atMs, beat, beatsPerSecond: BPS, landmarks: pose ? landmarksFromRig(solvePose(pose), { aspect: options.aspect }) : null });
  }
  return scorer;
}

describe('camera scoring [F-M12-11]', () => {
  it('gives a dancer who copies the coach a high score with no delay', () => {
    const result = dance(coach).score();
    expect(result.personVisible).toBe(true);
    expect(result.armSimilarity).toBeGreaterThan(0.98);
    expect(result.direction).toBeGreaterThan(0.95);
    expect(result.timingMs).toBe(0);
    expect(result.score).toBeGreaterThanOrEqual(97);
    expect(result.samples).toBe(60);
  });

  it('works the same for another picture format', () => {
    const result = dance(coach, { aspect: 9 / 16 }).score();
    expect(result.armSimilarity).toBeGreaterThan(0.98);
    expect(result.timingMs).toBe(0);
  });

  it('measures how late or early the dancer is', () => {
    const late = dance(coach, { lagMs: 250 }).score();
    expect(late.timingMs).toBe(250);
    expect(late.armSimilarity).toBeGreaterThan(0.95);
    // D-136: being late is told beside the score and takes nothing off it.
    const onTime = dance(coach).score();
    expect(late.score!).toBeGreaterThanOrEqual(onTime.score! - 3);
    expect(timingGrade(late.timingMs)).toBe('slightlyLate');
    const early = dance(coach, { lagMs: -150 }).score();
    expect(early.timingMs).toBe(-150);
  });

  it('gives a low score to someone who just stands there, and tells no timing', () => {
    const result = dance(() => STANCE).score();
    expect(result.armSimilarity).toBeLessThan(0.6);
    expect(result.score!).toBeLessThan(60);
    expect(result.timingMs).toBeNull();
  });

  it('compares the dancer\'s own left with the coach\'s left', () => {
    const copied = dance(coach).score();
    const swapped = dance((beat) => mirrorPose(coach(beat))).score();
    expect(swapped.armSimilarity!).toBeLessThan(copied.armSimilarity! - 0.15);
  });

  it('notices a body turned or leaning the wrong way', () => {
    const turned = dance((beat) => ({ ...coach(beat), turn: coach(beat).turn + 70 })).score();
    const straight = dance(coach).score();
    expect(turned.direction!).toBeLessThan(straight.direction! - 0.25);
    expect(turned.score!).toBeLessThan(straight.score!);

    const rest = solvePose(STANCE);
    const facing = observedDirection(landmarksFromRig(rest))!;
    expect(facing.yaw).toBeCloseTo(0, 3);
    expect(facing.lean).toBeCloseTo(0, 3);
    const left = solvePose(completePose({ turn: 40, lean: 0 }));
    expect(observedDirection(landmarksFromRig(left))!.yaw).toBeCloseTo(expectedDirection(left).yaw, 3);
    expect(Math.abs(expectedDirection(left).yaw)).toBeCloseTo(40, 0);
    const leaning = solvePose(completePose({ lean: 20 }));
    expect(observedDirection(landmarksFromRig(leaning))!.lean).toBeCloseTo(expectedDirection(leaning).lean, 3);
    expect(Math.abs(expectedDirection(leaning).lean)).toBeGreaterThan(8);
    expect(directionSimilarity({ yaw: 10, lean: 0 }, { yaw: 0, lean: 0 })).toBe(1);
    expect(directionSimilarity({ yaw: 180, lean: 0 }, { yaw: 0, lean: 0 })).toBeCloseTo(0.4, 6);
    expect(directionSimilarity({ yaw: 0, lean: 30 }, { yaw: 0, lean: 0 })).toBeCloseTo(0.6, 6);
  });

  it('says so when nobody is in the picture', () => {
    const empty = dance(() => null).score();
    expect(empty).toMatchObject({ personVisible: false, score: null, armSimilarity: null, timingMs: null });
    expect(new PoseScorer({ poseAt: coach }).score().personVisible).toBe(false);
    // somebody in a third of the frames is not enough
    let n = 0;
    const flicker = dance((beat) => ((n += 1) % 3 === 0 ? coach(beat) : null)).score();
    expect(flicker.personVisible).toBe(false);
  });

  it('skips arms it cannot see', () => {
    const rig = solvePose(coach(18));
    const landmarks = landmarksFromRig(rig).map((point, index) => ([LM.elbowL, LM.wristL, LM.elbowR, LM.wristR] as number[]).includes(index) ? { ...point, visibility: 0.1 } : point);
    expect(armSimilarity(landmarks, rig)).toBeNull();
    const oneArm = landmarksFromRig(rig).map((point, index) => ([LM.elbowR, LM.wristR] as number[]).includes(index) ? { ...point, visibility: 0 } : point);
    expect(armSimilarity(oneArm, rig)).toBeGreaterThan(0.98);
    // hips out of the picture: the shoulders still give a direction
    const close = landmarksFromRig(rig).map((point, index) => ([LM.hipL, LM.hipR] as number[]).includes(index) ? { ...point, visibility: 0 } : point);
    expect(observedDirection(close)).not.toBeNull();
    const noShoulders = landmarksFromRig(rig).map((point, index) => (index === LM.shoulderL ? { ...point, visibility: 0 } : point));
    expect(observedDirection(noShoulders)).toBeNull();
  });

  it('keeps only the last seconds and can be reset', () => {
    const scorer = dance(coach);
    scorer.push({ atMs: 60_000, beat: 100, beatsPerSecond: BPS, landmarks: null });
    expect(scorer.score().samples).toBe(1);
    scorer.reset();
    expect(scorer.score().samples).toBe(0);
  });

  it('combines the moves into one number, without the timing [F-M12-46]', () => {
    expect(practiceScore({ armSimilarity: 1, direction: 1 })).toBe(100);
    expect(practiceScore({ armSimilarity: 0.5, direction: null })).toBe(50);
    expect(practiceScore({ armSimilarity: null, direction: 1 })).toBeNull();
    expect(practiceScore({ armSimilarity: 0.5, direction: 1 })).toBe(60);
    expect(SCORE_WEIGHTS.arms + SCORE_WEIGHTS.direction).toBeCloseTo(1, 9);
  });

  it('tells the timing as a word, and "not sure" when it cannot be told [F-M12-46]', () => {
    expect(timingGrade(null)).toBe('unsure');
    expect(timingGrade(0)).toBe('onBeat');
    expect(timingGrade(-99)).toBe('onBeat');
    expect(timingGrade(100)).toBe('slightlyLate');
    expect(timingGrade(-300)).toBe('slightlyEarly');
    expect(timingGrade(350)).toBe('veryLate');
    expect(timingGrade(-600)).toBe('veryEarly');
  });

  it('does not guess the timing of a move that repeats, or from too few pictures [F-M12-46]', () => {
    // A move that repeats every half second: 300 ms late looks exactly like 200 ms early.
    const repeating = (beat: number): Pose => coach(16 + (((beat % 1) + 1) % 1));
    const scorer = new PoseScorer({ poseAt: repeating });
    for (let i = 0; i < 80; i += 1) {
      const beat = 20 + (i / 20) * BPS;
      scorer.push({ atMs: i * 50, beat, beatsPerSecond: BPS, landmarks: landmarksFromRig(solvePose(repeating(beat - 0.3 * BPS))) });
    }
    const result = scorer.score();
    expect(result.timingMs).toBeNull();
    expect(result.armSimilarity).toBeGreaterThan(0.95);
    expect(timingGrade(result.timingMs)).toBe('unsure');

    // Two peaks of the same height far apart, a flat curve, too few pictures.
    const curve = (values: number[]) => values.map((likeness, i) => ({ lagMs: -600 + i * 100, likeness }));
    expect(pickTiming(curve([0.2, 0.3, 0.5, 0.9, 0.5, 0.3, 0.2, 0.3, 0.5, 0.6, 0.5, 0.3, 0.2]), 20)).toBe(-300);
    expect(pickTiming(curve([0.2, 0.3, 0.5, 0.9, 0.5, 0.3, 0.2, 0.3, 0.5, 0.89, 0.5, 0.3, 0.2]), 20)).toBeNull();
    expect(pickTiming(curve([0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.81, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8]), 20)).toBeNull();
    expect(pickTiming(curve([0.2, 0.3, 0.5, 0.9, 0.5, 0.3, 0.2, 0.3, 0.5, 0.6, 0.5, 0.3, 0.2]), 5)).toBeNull();
  });

  it('tells the timing only while the last readings agree [F-M12-46]', () => {
    const scorer = new PoseScorer({ poseAt: coach });
    const feed = (from: number, lagMs: number) => {
      for (let i = 0; i < 60; i += 1) {
        const atMs = from + i * (1000 / 15);
        const beat = 16 + (atMs / 1000) * BPS;
        scorer.push({ atMs, beat, beatsPerSecond: BPS, landmarks: landmarksFromRig(solvePose(coach(beat - (lagMs / 1000) * BPS))) });
      }
    };
    feed(0, 0);
    expect(scorer.score().timingMs).toBe(0);
    feed(4000, 400);
    // The reading jumped by 0.4 s: not told until it has stayed there.
    expect(scorer.score().timingMs).toBeNull();
    expect(scorer.score().timingMs).toBeNull();
    expect(scorer.score().timingMs).toBe(400);
  });

  it('reads only complete, finite estimator output', () => {
    const good: Landmark[] = landmarksFromRig(solvePose(STANCE));
    expect(sanitizeLandmarks(good)).toHaveLength(LANDMARK_COUNT);
    expect(sanitizeLandmarks(good.slice(0, 20))).toBeNull();
    expect(sanitizeLandmarks('x')).toBeNull();
    expect(sanitizeLandmarks(good.map((p, i) => (i === 5 ? { ...p, x: Number.NaN } : p)))).toBeNull();
    const loose = sanitizeLandmarks(good.map((p) => ({ x: p.x, y: p.y, visibility: 7 })))!;
    expect(loose[0]).toMatchObject({ z: 0, visibility: 1 });
  });
});
