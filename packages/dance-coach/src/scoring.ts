import { DEFAULT_PROPORTIONS, facePoints, solvePose, type Joint, type Pose, type Proportions, type RigState } from './rig';

/**
 * M12 / §16 — comparing the dancer in front of the camera with the coach.
 *
 * Input: the joint positions a pose estimator found in a camera frame (the 33 points of the
 * common "BlazePose" layout). Output: how alike the arms are, whether the body faces and leans
 * the same way, how early or late the dancer is, and a practice score. Everything is computed in
 * the browser from joint positions only — no picture is kept or sent anywhere (work order §16
 * "카메라 영상을 서버에 저장하지 않는다"), and the numbers are a hint, not a judgement ("참고용").
 *
 * Sides are anatomical: the dancer's left arm is compared with the coach's left arm. In the
 * mirrored view the coach's left arm is on the left of the screen, so copying it like a mirror
 * does exactly that.
 */

/** A point of the camera picture: x to the right and y down (0 – 1 of the picture), z = depth in the same scale as x (smaller = nearer). */
export interface Landmark {
  x: number;
  y: number;
  z: number;
  /** 0 – 1: how sure the estimator is that the point can be seen. */
  visibility: number;
  /** D-155: the second reading saw this joint elsewhere (true) or not (false); absent when it did not look. */
  disputed?: boolean;
}

export const LANDMARK_COUNT = 33;
/** Indices of the points that are used. "Left" is the dancer's own left. */
export const LM = {
  nose: 0,
  shoulderL: 11,
  shoulderR: 12,
  elbowL: 13,
  elbowR: 14,
  wristL: 15,
  wristR: 16,
  hipL: 23,
  hipR: 24,
  kneeL: 25,
  kneeR: 26,
  ankleL: 27,
  ankleR: 28,
  // The hand (D-101): the estimator gives the knuckles of the little and index fingers.
  pinkyL: 17,
  pinkyR: 18,
  indexL: 19,
  indexR: 20,
  // The feet (D-114): the tip of the foot (the big toe).
  footL: 31,
  footR: 32,
  // D-119: the heels, so the foot's own line (heel to toe) is read, not the slope from the ankle.
  heelL: 29,
  heelR: 30,
  // D-123: the eyes and ears, to find the face for reading its expression.
  eyeL: 2,
  eyeR: 5,
  earL: 7,
  earR: 8,
} as const;

const RIG_LANDMARKS: ReadonlyArray<readonly [index: number, joint: Joint]> = [
  [LM.shoulderL, 'shoulderL'],
  [LM.shoulderR, 'shoulderR'],
  [LM.elbowL, 'elbowL'],
  [LM.elbowR, 'elbowR'],
  [LM.wristL, 'wristL'],
  [LM.wristR, 'wristR'],
  [LM.hipL, 'hipL'],
  [LM.hipR, 'hipR'],
  [LM.kneeL, 'kneeL'],
  [LM.kneeR, 'kneeR'],
  [LM.ankleL, 'ankleL'],
  [LM.ankleR, 'ankleR'],
  [LM.pinkyL, 'handL'],
  [LM.indexL, 'handL'],
  [LM.pinkyR, 'handR'],
  [LM.indexR, 'handR'],
  [LM.footL, 'toeL'],
  [LM.footR, 'toeR'],
];

/** Read what an estimator returned: a full set of finite points, or null. */
export function sanitizeLandmarks(raw: unknown): Landmark[] | null {
  if (!Array.isArray(raw) || raw.length < LANDMARK_COUNT) return null;
  const out: Landmark[] = [];
  for (let i = 0; i < LANDMARK_COUNT; i += 1) {
    const p = raw[i] as Partial<Landmark> | null | undefined;
    if (!p || typeof p.x !== 'number' || typeof p.y !== 'number' || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    const visibility = typeof p.visibility === 'number' && Number.isFinite(p.visibility) ? Math.min(1, Math.max(0, p.visibility)) : 1;
    out.push({ x: p.x, y: p.y, z: typeof p.z === 'number' && Number.isFinite(p.z) ? p.z : 0, visibility });
  }
  return out;
}

/**
 * The points a camera would see of a rig standing in front of it — used to test the scoring and
 * to feed a virtual dancer through the same code as a real one.
 */
export function landmarksFromRig(state: RigState, options: { aspect?: number; scale?: number; floorY?: number } = {}): Landmark[] {
  const aspect = options.aspect ?? 4 / 3;
  const scale = options.scale ?? 0.8;
  const floorY = options.floorY ?? 0.95;
  const points: Landmark[] = Array.from({ length: LANDMARK_COUNT }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0 }));
  for (const [index, joint] of RIG_LANDMARKS) {
    const [x, y, z] = state.joints[joint];
    points[index] = { x: 0.5 + (x * scale) / aspect, y: floorY - y * scale, z: (-z * scale) / aspect, visibility: 1 };
  }
  // D-151: the face as an estimator sees it: the tip of the nose and the ears, not the middle of the head.
  const face = facePoints(state);
  for (const [index, [x, y, z]] of [[LM.nose, face.nose], [LM.earL, face.earL], [LM.earR, face.earR]] as const) {
    points[index] = { x: 0.5 + (x * scale) / aspect, y: floorY - y * scale, z: (-z * scale) / aspect, visibility: 1 };
  }
  return points;
}

type Vec2 = readonly [number, number];
const VISIBLE = 0.5;

const angle2 = (a: Vec2, b: Vec2): number => {
  const la = Math.hypot(a[0], a[1]);
  const lb = Math.hypot(b[0], b[1]);
  if (la < 1e-6 || lb < 1e-6) return 0;
  return (Math.acos(Math.min(1, Math.max(-1, (a[0] * b[0] + a[1] * b[1]) / (la * lb)))) * 180) / Math.PI;
};

/** Difference of two directions on a circle, −180 … 180. */
const wrap = (degrees: number): number => ((((degrees + 180) % 360) + 360) % 360) - 180;

const ARM_SEGMENTS: ReadonlyArray<{ from: number; to: number; rigFrom: Joint; rigTo: Joint }> = [
  { from: LM.shoulderL, to: LM.elbowL, rigFrom: 'shoulderL', rigTo: 'elbowL' },
  { from: LM.elbowL, to: LM.wristL, rigFrom: 'elbowL', rigTo: 'wristL' },
  { from: LM.shoulderR, to: LM.elbowR, rigFrom: 'shoulderR', rigTo: 'elbowR' },
  { from: LM.elbowR, to: LM.wristR, rigFrom: 'elbowR', rigTo: 'wristR' },
];

/**
 * How alike the arms are, 0 – 1 (work order §16 "팔 동작 유사도"): the direction of each upper
 * arm and forearm in the picture against the coach's. 1 = the same, 0.5 = 45° off, 0 = 90° or
 * more. An arm the coach points at the camera says little in a flat picture and counts less.
 * Null when the arms cannot be seen.
 */
export function armSimilarity(landmarks: readonly Landmark[], expected: RigState, aspect = 4 / 3): number | null {
  let total = 0;
  let weight = 0;
  for (const segment of ARM_SEGMENTS) {
    const a = landmarks[segment.from]!;
    const b = landmarks[segment.to]!;
    const seen = Math.min(a.visibility, b.visibility);
    if (seen < VISIBLE) continue;
    const observed: Vec2 = [(b.x - a.x) * aspect, b.y - a.y];
    const from = expected.joints[segment.rigFrom];
    const to = expected.joints[segment.rigTo];
    const flat: Vec2 = [to[0] - from[0], -(to[1] - from[1])];
    const full = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    const inPlane = full > 1e-6 ? Math.hypot(flat[0], flat[1]) / full : 0;
    const w = seen * Math.max(0.2, inPlane);
    total += w * Math.max(0, 1 - angle2(observed, flat) / 90);
    weight += w;
  }
  return weight > 0.4 ? total / weight : null;
}

export interface BodyDirection {
  /** Which way the chest faces: 0 = at the camera, positive = turned to the dancer's left. */
  yaw: number;
  /** Lean of the upper body: positive = toward the dancer's left. */
  lean: number;
}

/** Which way the dancer's body faces and leans, from shoulders and hips. Null when they cannot be seen. */
export function observedDirection(landmarks: readonly Landmark[], aspect = 4 / 3): BodyDirection | null {
  const sl = landmarks[LM.shoulderL]!;
  const sr = landmarks[LM.shoulderR]!;
  const hl = landmarks[LM.hipL]!;
  const hr = landmarks[LM.hipR]!;
  if (Math.min(sl.visibility, sr.visibility) < VISIBLE) return null;
  const yaw = (Math.atan2((sl.z - sr.z) * aspect, (sl.x - sr.x) * aspect) * 180) / Math.PI;
  // Without visible hips (a close camera) the shoulder line still tells the lean.
  if (Math.min(hl.visibility, hr.visibility) < VISIBLE) {
    const tilt = (Math.atan2(-(sl.y - sr.y), (sl.x - sr.x) * aspect) * 180) / Math.PI;
    return { yaw, lean: -tilt };
  }
  const dx = ((sl.x + sr.x) / 2 - (hl.x + hr.x) / 2) * aspect;
  const dy = (sl.y + sr.y) / 2 - (hl.y + hr.y) / 2;
  return { yaw, lean: (Math.atan2(dx, -dy) * 180) / Math.PI };
}

/** The same two angles for the coach. */
export function expectedDirection(expected: RigState): BodyDirection {
  const { shoulderL, shoulderR, hipL, hipR } = expected.joints;
  const yaw = (Math.atan2(-(shoulderL[2] - shoulderR[2]), shoulderL[0] - shoulderR[0]) * 180) / Math.PI;
  const dx = (shoulderL[0] + shoulderR[0]) / 2 - (hipL[0] + hipR[0]) / 2;
  const dy = (shoulderL[1] + shoulderR[1]) / 2 - (hipL[1] + hipR[1]) / 2;
  return { yaw, lean: (Math.atan2(dx, dy) * 180) / Math.PI };
}

/** A camera sees depth poorly: a small difference in facing is not counted. */
const YAW_SLACK = 15;

/** How well the body faces and leans the same way, 0 – 1 (work order §16 "몸 방향"). */
export function directionSimilarity(observed: BodyDirection, expected: BodyDirection): number {
  const yawOff = Math.max(0, Math.abs(wrap(observed.yaw - expected.yaw)) - YAW_SLACK);
  const leanOff = Math.abs(observed.lean - expected.lean);
  return Math.max(0, 1 - 0.6 * Math.min(1, yawOff / 90) - 0.4 * Math.min(1, leanOff / 30));
}

// ---- Over time: timing and the practice score ----------------------------------------------------

export interface PoseSample {
  /** When the frame was taken (monotonic clock, ms). */
  atMs: number;
  /** The beat of the song at that moment. */
  beat: number;
  /** How fast the beats pass, in beats per second (tempo × playback speed). */
  beatsPerSecond: number;
  /** What the estimator found; null when it saw nobody. */
  landmarks: readonly Landmark[] | null;
}

export interface PracticeScore {
  /** 0 – 1; null when the arms could not be seen. */
  armSimilarity: number | null;
  /** 0 – 1; null when shoulders could not be seen. */
  direction: number | null;
  /**
   * Milliseconds the dancer is behind (positive) or ahead (negative) of the coach; null when it
   * cannot be told for sure (D-136: a guess is not shown).
   */
  timingMs: number | null;
  /** 0 – 100, from the moves alone (D-136); null when nobody is in the picture. */
  score: number | null;
  /** True when a person was seen in at least half of the recent frames. */
  personVisible: boolean;
  /** Frames the numbers are based on. */
  samples: number;
}

export const SCORE_WINDOW_MS = 4000;
export const TIMING_RANGE_MS = 600;
const TIMING_STEP_MS = 50;
/** Below this likeness the dancer is doing something else: no timing can be read from it. */
const TIMING_MIN_LIKENESS = 0.35;
/** The moves must change enough for a delay to show. */
const TIMING_MIN_CONTRAST = 0.03;
/** D-136: with fewer pictures than this a delay is a guess. */
const TIMING_MIN_SAMPLES = 6;
/**
 * D-136: a move that repeats (every half second, say) looks the same at two delays — 0.3 s late
 * and 0.2 s early. When another delay this far away fits nearly as well, the timing is not told.
 */
const TIMING_RIVAL_DISTANCE_MS = 200;
const TIMING_RIVAL_MARGIN = 0.02;
/** D-136: the last readings must agree this closely, or the timing is not told. */
const TIMING_STEADY_MS = 150;
const TIMING_STEADY_READINGS = 3;

/**
 * D-136: the score is about the moves only. How early or late the dancer is depends on things
 * the phone cannot see (wireless speakers play up to half a second late), so the timing is
 * shown beside the score as a word and is no part of it.
 */
export const SCORE_WEIGHTS = { arms: 0.8, direction: 0.2 } as const;

export type TimingGrade = 'unsure' | 'onBeat' | 'slightlyLate' | 'slightlyEarly' | 'veryLate' | 'veryEarly';
export const TIMING_ON_BEAT_MS = 100;
export const TIMING_SLIGHT_MS = 300;

/** D-136: the timing as a word — a number of milliseconds would promise more than a phone can measure. */
export function timingGrade(timingMs: number | null): TimingGrade {
  if (timingMs === null || !Number.isFinite(timingMs)) return 'unsure';
  const off = Math.abs(timingMs);
  if (off < TIMING_ON_BEAT_MS) return 'onBeat';
  if (off <= TIMING_SLIGHT_MS) return timingMs > 0 ? 'slightlyLate' : 'slightlyEarly';
  return timingMs > 0 ? 'veryLate' : 'veryEarly';
}

/** One number from the moves (work order §16 "연습 점수"). Parts that could not be measured are left out. */
export function practiceScore(parts: { armSimilarity: number | null; direction: number | null }): number | null {
  // Arms are the heart of it: without them there is nothing to score.
  if (parts.armSimilarity === null) return null;
  let total = SCORE_WEIGHTS.arms * parts.armSimilarity;
  let weight: number = SCORE_WEIGHTS.arms;
  if (parts.direction !== null) {
    total += SCORE_WEIGHTS.direction * parts.direction;
    weight += SCORE_WEIGHTS.direction;
  }
  return Math.round((total / weight) * 100);
}

export interface TimingReading {
  /** The delay at which the dancer looks most like the coach: what the moves are judged at. Null when the dancer does something else. */
  alignMs: number | null;
  /** The same delay when it is sure enough to tell the dancer; null when it is not. */
  toldMs: number | null;
}

/**
 * The delay at which the dancer looks most like the coach, from the likeness at every delay
 * tried (`null` where it could not be measured).
 */
export function readTiming(curve: ReadonlyArray<{ lagMs: number; likeness: number | null }>, samples: number): TimingReading {
  let alignMs: number | null = null;
  let best = -1;
  let worst = 2;
  for (const { lagMs, likeness } of curve) {
    if (likeness === null) continue;
    worst = Math.min(worst, likeness);
    // The smallest delay wins among equals.
    if (likeness > best + 1e-9 || (Math.abs(likeness - best) <= 1e-9 && alignMs !== null && Math.abs(lagMs) < Math.abs(alignMs))) {
      best = likeness;
      alignMs = lagMs;
    }
  }
  if (alignMs === null || best < TIMING_MIN_LIKENESS || best - worst < TIMING_MIN_CONTRAST) return { alignMs: null, toldMs: null };
  if (samples < TIMING_MIN_SAMPLES) return { alignMs, toldMs: null };
  // Another delay far from the best one fits nearly as well: the move repeats, or hardly changes.
  for (const { lagMs, likeness } of curve) {
    if (likeness !== null && Math.abs(lagMs - alignMs) >= TIMING_RIVAL_DISTANCE_MS && likeness >= best - TIMING_RIVAL_MARGIN) return { alignMs, toldMs: null };
  }
  return { alignMs, toldMs: alignMs };
}

/** The delay to tell the dancer, or null when it cannot be told for sure. */
export function pickTiming(curve: ReadonlyArray<{ lagMs: number; likeness: number | null }>, samples: number): number | null {
  return readTiming(curve, samples).toldMs;
}

const TIMING_LAGS: readonly number[] = Array.from({ length: Math.round((2 * TIMING_RANGE_MS) / TIMING_STEP_MS) + 1 }, (_, i) => -TIMING_RANGE_MS + i * TIMING_STEP_MS);

export interface PoseScorerOptions {
  /** The coach's pose at a beat of the song. */
  poseAt: (beat: number) => Pose;
  proportions?: Proportions;
  /** Width / height of the camera picture. */
  aspect?: number;
  windowMs?: number;
}

/**
 * Collects the recent camera frames and compares them with the coach.
 * `push` is cheap; `score` does the comparing and is meant to be called a few times per second.
 */
export class PoseScorer {
  private samples: PoseSample[] = [];
  private readonly poseAt: (beat: number) => Pose;
  private readonly proportions: Proportions;
  private aspect: number;
  private readonly windowMs: number;
  private readings: Array<number | null> = [];

  constructor(options: PoseScorerOptions) {
    this.poseAt = options.poseAt;
    this.proportions = options.proportions ?? DEFAULT_PROPORTIONS;
    this.aspect = options.aspect ?? 4 / 3;
    this.windowMs = options.windowMs ?? SCORE_WINDOW_MS;
  }

  setAspect(aspect: number): void {
    if (Number.isFinite(aspect) && aspect > 0) this.aspect = aspect;
  }

  push(sample: PoseSample): void {
    this.samples.push(sample);
    const oldest = sample.atMs - this.windowMs;
    while (this.samples.length > 0 && this.samples[0]!.atMs < oldest) this.samples.shift();
  }

  reset(): void {
    this.samples = [];
    this.readings = [];
  }

  private expected(beat: number): RigState {
    return solvePose(this.poseAt(beat), this.proportions);
  }

  /** Mean likeness of the arms if the dancer were `lagMs` behind the coach. */
  private likenessAt(lagMs: number, seen: readonly PoseSample[]): number | null {
    let total = 0;
    let count = 0;
    for (const sample of seen) {
      const value = armSimilarity(sample.landmarks!, this.expected(sample.beat - (lagMs / 1000) * sample.beatsPerSecond), this.aspect);
      if (value === null) continue;
      total += value;
      count += 1;
    }
    return count > 0 ? total / count : null;
  }

  /** The delay of the dancer in these pictures. */
  timingOf(seen: readonly PoseSample[]): TimingReading {
    return readTiming(
      TIMING_LAGS.map((lagMs) => ({ lagMs, likeness: this.likenessAt(lagMs, seen) })),
      seen.length,
    );
  }

  /** Arms and direction of these pictures, judged at the dancer's own timing so that being late is not counted as a wrong move. */
  movesOf(seen: readonly PoseSample[], timingMs: number | null): { arms: Array<number | null>; directions: Array<number | null> } {
    const lag = timingMs ?? 0;
    const arms: Array<number | null> = [];
    const directions: Array<number | null> = [];
    for (const sample of seen) {
      const expected = this.expected(sample.beat - (lag / 1000) * sample.beatsPerSecond);
      arms.push(armSimilarity(sample.landmarks!, expected, this.aspect));
      const observed = observedDirection(sample.landmarks!, this.aspect);
      directions.push(observed ? directionSimilarity(observed, expectedDirection(expected)) : null);
    }
    return { arms, directions };
  }

  score(): PracticeScore {
    const all = this.samples;
    const seen = all.filter((sample) => sample.landmarks !== null);
    const personVisible = all.length > 0 && seen.length >= all.length / 2;
    if (!personVisible) {
      this.readings = [];
      return { armSimilarity: null, direction: null, timingMs: null, score: null, personVisible: false, samples: all.length };
    }

    // Timing: the delay at which the dancer looks most like the coach — told only when the last readings agree.
    const timing = this.timingOf(seen);
    const reading = timing.toldMs;
    this.readings.push(reading);
    if (this.readings.length > TIMING_STEADY_READINGS) this.readings.shift();
    const told = this.readings.filter((value): value is number => value !== null);
    const steady = reading !== null && told.length === this.readings.length && Math.max(...told) - Math.min(...told) <= TIMING_STEADY_MS;
    const timingMs = steady ? reading : null;

    // Likeness is judged at the dancer's own timing (also when that timing is not sure enough to tell).
    const moves = this.movesOf(seen, timing.alignMs);
    const arms = mean(moves.arms);
    const direction = mean(moves.directions);
    return { armSimilarity: arms, direction, timingMs, score: practiceScore({ armSimilarity: arms, direction }), personVisible: true, samples: all.length };
  }
}

const mean = (values: ReadonlyArray<number | null>): number | null => {
  let total = 0;
  let count = 0;
  for (const value of values) {
    if (value === null) continue;
    total += value;
    count += 1;
  }
  return count > 0 ? total / count : null;
};
