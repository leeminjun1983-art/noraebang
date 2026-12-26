import { LM, type Landmark } from './scoring';

/**
 * D-173 — jumps, read from where the dancer's feet and hips are in the picture. The fit of the
 * joints (fitPose) only knows the shape of the body, so a dancer in the air looked like one
 * standing. A jump is told from a step back, a lifted leg, a misread foot or a moving camera by
 * what only a jump does: both feet leave the floor, the hips go up with them, and they come back
 * down in the time falling takes.
 */

/** Where the followed dancer was in one picture (shares of the picture's height, down is more). */
export interface BodyLevel {
  /** The lowest point of both feet. */
  foot: number;
  /** The middle of the hips. */
  hip: number;
  /** Length of the torso as it shows. */
  torso: number;
  /** How far the background has moved down since the scan began (CameraTilt). */
  camera: number;
  /** Levels are compared only within the same shot of the same dancer. */
  shot: number;
}

const VISIBLE = 0.5;
/** The feet have to be seen more surely: guessed ones (behind somebody, out of the picture) go up and down by themselves. */
const FEET_VISIBLE = 0.7;

/** Null unless the hips, the shoulders and both feet (toes) are seen inside the picture. */
export function bodyLevel(landmarks: readonly Landmark[], aspect: number, camera: number, shot: number): BodyLevel | null {
  const seen = (index: number, least = VISIBLE): Landmark | null => {
    const p = landmarks[index];
    return p && p.visibility >= least && p.y >= 0 && p.y <= 1 ? p : null;
  };
  const hipL = seen(LM.hipL);
  const hipR = seen(LM.hipR);
  const shoulderL = seen(LM.shoulderL);
  const shoulderR = seen(LM.shoulderR);
  const toeL = seen(LM.footL, FEET_VISIBLE);
  const toeR = seen(LM.footR, FEET_VISIBLE);
  if (!hipL || !hipR || !shoulderL || !shoulderR || !toeL || !toeR) return null;
  const hip = (hipL.y + hipR.y) / 2;
  const torso = Math.hypot(((shoulderL.x + shoulderR.x - hipL.x - hipR.x) / 2) * aspect, (shoulderL.y + shoulderR.y) / 2 - hip);
  if (!(torso > 1e-3)) return null;
  // The lower foot, at its lowest point: on tiptoe, or with one leg lifted, the dancer still stands.
  const foot = Math.max(toeL.y, toeR.y, seen(LM.heelL, FEET_VISIBLE)?.y ?? 0, seen(LM.heelR, FEET_VISIBLE)?.y ?? 0);
  return { foot, hip, torso, camera, shot };
}

export interface Jump {
  /** Frames (may lie between two) at which the feet leave the floor and touch it again. */
  from: number;
  to: number;
  /** Highest point of the feet above the floor, in body heights. */
  height: number;
}

/**
 * In body heights and seconds. Set on public videos of people doing jumping jacks and skipping
 * (read with the same estimator) against squats, lunges, tai chi and salsa; to be looked at again
 * on real scans.
 */
export const JUMP_LIMITS = {
  /** Lower than this is the unsteadiness of the reading, or bouncing on the toes. */
  minHeight: 0.03,
  minSec: 0.15,
  maxSec: 0.9,
  /** The floor before and after may differ by this share of the jump (landing with the feet apart); more is a step back or forward. */
  floor: 0.7,
  /** The hips rise and fall by at least this share of what the feet do (stepping back lifts only the feet in the picture). */
  hips: 0.4,
  /** Height against what a fall of that time gives (drawn-up knees lift the feet higher). */
  fall: [0.35, 4],
  /** The background may move at most this share of the jump. */
  camera: 0.3,
} as const;
/** The floor is looked for up to this long before and after the highest point; the hips are lowest within HIPS_SEC of it. */
const FLOOR_SEC = 0.6;
const HIPS_SEC = 0.35;
/** The size of the body is its middle size within this long on each side (bending shortens the torso for a moment). */
const SIZE_SEC = 1;
/** Readings missing for up to this long are filled from both sides. */
const GAP_SEC = 0.1;
/** Metres: the body the height of a fall is measured against. */
const BODY_METRES = 1.65;

const quantile = (values: readonly number[], share: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]!;
};

/** The jumps in levels at `fps` a second, in order. `torsoHeights`: length of the coach's torso in body heights. */
export function findJumps(raw: ReadonlyArray<BodyLevel | null>, fps: number, torsoHeights: number): Jump[] {
  const levels = steady(fill(raw, Math.round(GAP_SEC * fps)));
  const found: Jump[] = [];
  for (let i = 1; i < levels.length - 1; i += 1) {
    const jump = flight(i);
    if (jump) found.push(jump);
  }
  // Each moment belongs to one jump, the highest.
  const kept: Jump[] = [];
  for (const jump of found.sort((a, b) => b.height - a.height)) if (kept.every((other) => jump.from >= other.to || jump.to <= other.from)) kept.push(jump);
  return kept.sort((a, b) => a.from - b.from);

  /** The jump whose highest point is this frame. */
  function flight(top: number): Jump | null {
    const here = levels[top];
    const next = (k: number) => (levels[k]?.shot === here!.shot ? levels[k]! : null);
    if (!here || !next(top - 1) || !next(top + 1) || next(top - 1)!.foot <= here.foot || next(top + 1)!.foot < here.foot) return null;
    // On each side the feet come down to the floor before they go this high again.
    const floorAt = (step: 1 | -1): number => {
      let lowest = top;
      for (let k = top + step; Math.abs(k - top) <= FLOOR_SEC * fps; k += step) {
        const level = next(k);
        if (!level || level.foot < here.foot) break;
        if (level.foot > levels[lowest]!.foot) lowest = k;
      }
      return lowest;
    };
    const before = floorAt(-1);
    const after = floorAt(1);
    if (before === top || after === top) return null;
    const sizes: number[] = [];
    for (let k = Math.round(top - SIZE_SEC * fps); k <= top + SIZE_SEC * fps; k += 1) if (next(k)) sizes.push(levels[k]!.torso);
    const unit = torsoHeights / quantile(sizes, 0.5);
    const floor = (k: number) => levels[before]!.foot + ((levels[after]!.foot - levels[before]!.foot) * (k - before)) / (after - before);
    const rise = (k: number) => (floor(k) - levels[k]!.foot) * unit;
    const height = rise(top);
    if (height < JUMP_LIMITS.minHeight || Math.abs(levels[after]!.foot - levels[before]!.foot) * unit > JUMP_LIMITS.floor * height) return null;
    // The time in the air from how long the feet are above half the height (1/√2 of a fall's time): the ends are lost in the unsteadiness.
    const crossing = (step: 1 | -1): number => {
      let k = top;
      while (rise(k) >= height / 2) k += step;
      return k - step * ((height / 2 - rise(k)) / (rise(k - step) - rise(k)));
    };
    const left = crossing(-1);
    const right = crossing(1);
    const half = ((right - left) * Math.SQRT2) / 2;
    const seconds = (2 * half) / fps;
    if (seconds < JUMP_LIMITS.minSec || seconds > JUMP_LIMITS.maxSec) return null;
    const share = height / ((9.81 * seconds * seconds) / 8 / BODY_METRES);
    if (share < JUMP_LIMITS.fall[0] || share > JUMP_LIMITS.fall[1]) return null;
    // The hips are lower on both sides: pushing off and landing.
    const sunk = (step: 1 | -1): number => {
      let most = 0;
      for (let k = top; next(k) && Math.abs(k - top) <= HIPS_SEC * fps; k += step) most = Math.max(most, (levels[k]!.hip - here.hip) * unit);
      return most;
    };
    if (Math.min(sunk(-1), sunk(1)) < JUMP_LIMITS.hips * height) return null;
    const middle = (left + right) / 2;
    // On either side: a shake may be read well one way and blurred the other.
    const shaken = Math.max(...[Math.max(before, Math.floor(middle - half - 1)), Math.min(after, Math.ceil(middle + half + 1))].map((k) => Math.abs(levels[k]!.camera - here.camera))) * unit;
    if (shaken > JUMP_LIMITS.camera * height) return null;
    return { from: middle - half, to: middle + half, height };
  }
}

/** Height of the feet above the floor at a frame (body heights): up and down as a fall goes. */
export function jumpHeight(jumps: readonly Jump[], frame: number): number {
  const jump = jumps.find(({ from, to }) => frame > from && frame < to);
  if (!jump) return 0;
  const half = (jump.to - jump.from) / 2;
  const t = (frame - jump.from - half) / half;
  return jump.height * (1 - t * t);
}

function fill(levels: ReadonlyArray<BodyLevel | null>, reach: number): Array<BodyLevel | null> {
  const out = [...levels];
  let last = -1;
  levels.forEach((level, i) => {
    if (!level) return;
    const before = last >= 0 ? levels[last]! : null;
    if (before && i - last > 1 && i - last - 1 <= reach && before.shot === level.shot) {
      for (let k = last + 1; k < i; k += 1) {
        const t = (k - last) / (i - last);
        const at = (key: 'foot' | 'hip' | 'torso' | 'camera') => before[key] + (level[key] - before[key]) * t;
        out[k] = { foot: at('foot'), hip: at('hip'), torso: at('torso'), camera: at('camera'), shot: level.shot };
      }
    }
    last = i;
  });
  return out;
}

/** A foot misread in a single picture is not a jump: the middle of three. */
function steady(levels: ReadonlyArray<BodyLevel | null>): Array<BodyLevel | null> {
  return levels.map((level, i) => {
    const a = levels[i - 1];
    const b = levels[i + 1];
    if (!level || !a || !b || a.shot !== level.shot || b.shot !== level.shot) return level;
    const middle = (key: 'foot' | 'hip') => quantile([a[key], level[key], b[key]], 0.5);
    return { ...level, foot: middle('foot'), hip: middle('hip') };
  });
}

/** Most rows the background is looked for up or down from one picture to the next. */
const TILT_ROWS = 8;
/** Columns with less difference between the right and the wrong place than this (grey levels a row) say nothing. */
const TILT_TEXTURE = 1.5;
/** At least this many columns of background are needed. */
const TILT_COLUMNS = 4;

/**
 * D-173 — how far the camera's picture moves up or down, from the columns of a small copy where
 * nobody stands: each column finds the place where it fits the one before, and the middle answer
 * counts (someone not noticed, or words laid over the video, move a few columns only). Where no
 * background shows, the camera is taken to stand still.
 */
export class CameraTilt {
  private previous: Float32Array | null = null;
  private moved = 0;
  constructor(
    private readonly width: number,
    private readonly height: number,
  ) {}

  /** One small copy (RGBA) and everybody seen in it; returns how far the background has moved down so far, in shares of the height. */
  feed(rgba: ArrayLike<number>, people: ReadonlyArray<readonly Landmark[]>): number {
    const { width, height } = this;
    const grey = new Float32Array(width * height);
    for (let k = 0; k < grey.length; k += 1) grey[k] = 0.299 * rgba[k * 4]! + 0.587 * rgba[k * 4 + 1]! + 0.114 * rgba[k * 4 + 2]!;
    const before = this.previous;
    this.previous = grey;
    if (!before) return this.moved;
    const free = Array.from({ length: width }, () => true);
    for (const points of people) {
      const xs = points.filter((p) => p.visibility >= 0.3).map((p) => p.x);
      if (xs.length === 0) continue;
      const from = Math.floor((Math.min(...xs) - 0.03) * width);
      const to = Math.ceil((Math.max(...xs) + 0.03) * width);
      for (let x = Math.max(0, from); x < Math.min(width, to); x += 1) free[x] = false;
    }
    const answers: number[] = [];
    for (let x = 0; x < width; x += 1) {
      if (!free[x]) continue;
      const costs: number[] = [];
      for (let shift = -TILT_ROWS; shift <= TILT_ROWS; shift += 1) {
        let sum = 0;
        for (let y = TILT_ROWS; y < height - TILT_ROWS; y += 1) sum += Math.abs(grey[y * width + x]! - before[(y - shift) * width + x]!);
        costs.push(sum / (height - 2 * TILT_ROWS));
      }
      let best = 0;
      for (let k = 1; k < costs.length; k += 1) if (costs[k]! < costs[best]!) best = k;
      if (costs.reduce((a, b) => a + b, 0) / costs.length - costs[best]! < TILT_TEXTURE) continue;
      const a = costs[best - 1];
      const b = costs[best + 1];
      // Between two rows: sums of differences meet in a V, not in an arc.
      const slope = a === undefined || b === undefined ? 0 : Math.max(a, b) - costs[best]!;
      answers.push(best - TILT_ROWS + (slope > 1e-6 ? (a! - b!) / (2 * slope) : 0));
    }
    if (answers.length >= TILT_COLUMNS) this.moved += quantile(answers, 0.5) / height;
    return this.moved;
  }

  /** The picture was not seen for a while, or the camera cut: the next one is not compared with an old one. */
  reset(): void {
    this.previous = null;
  }
}
