import { LM, type Landmark } from './scoring';

/**
 * D-123 — the details a dance video shows besides the body: how much each finger is bent, the
 * facial expression, and how well each part of the body was seen. Read on the operator's laptop
 * from crops of the hands and the face (cut out of the shared picture at its own resolution, so a
 * small hand gets every pixel the picture has), and stored beside the body's moves. A hand or face
 * too small in the picture is not read at all: a guess from a few pixels would be worse than none.
 */

/** The values of one hand: the bend of each finger (0 straight, 100 fully bent) and the spread of the fingers (0 together, 100 wide). */
export const HAND_VALUES = ['thumb', 'index', 'middle', 'ring', 'pinky', 'spread'] as const;
/** The values of the face, each 0 (not at all) to 100 (fully). */
export const FACE_VALUES = ['jawOpen', 'smile', 'blink', 'browUp', 'browDown', 'pucker'] as const;
/** The parts of the body whose visibility is kept for each frame (0 not seen, 100 clearly seen). */
export const PART_NAMES = ['armL', 'armR', 'legL', 'legR', 'head'] as const;

/** A hand box smaller than this (pixels of the shared picture) is not read. */
export const HAND_MIN_PX = 40;
/** A face box smaller than this is not read. */
export const FACE_MIN_PX = 48;

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export interface CropBox {
  /** Left and top, in pixels of the picture. */
  x: number;
  y: number;
  /** Side of the square box, in pixels. */
  size: number;
}

const clamp100 = (value: number) => Math.max(0, Math.min(100, Math.round(value)));

const sub = (a: Point3, b: Point3): Point3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const length = (a: Point3) => Math.hypot(a.x, a.y, a.z);
/** The angle between two directions, in degrees (0 when either is empty). */
function angle(a: Point3, b: Point3): number {
  const la = length(a);
  const lb = length(b);
  if (la < 1e-9 || lb < 1e-9) return 0;
  const cos = (a.x * b.x + a.y * b.y + a.z * b.z) / (la * lb);
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}

/** The 21 points of a hand (MediaPipe order): wrist, then four per finger from the thumb. */
const FINGERS: ReadonlyArray<readonly [number, number, number, number]> = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];
/** Sum of the bends of a finger's three joints at a full fist, in degrees (the thumb bends less). */
const FULL_BEND = [110, 240, 250, 250, 240] as const;
/** Angle between neighbouring fingers held wide apart, in degrees. */
const FULL_SPREAD = 25;

/** The values of a hand (HAND_VALUES) from its 21 points; null when the points are not a hand. */
export function handShapeOf(points: readonly Point3[]): number[] | null {
  if (points.length !== 21 || points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z))) return null;
  const wrist = points[0]!;
  const out: number[] = FINGERS.map((finger, f) => {
    const [a, b, c, d] = finger.map((k) => points[k]!) as [Point3, Point3, Point3, Point3];
    const bend = angle(sub(a, wrist), sub(b, a)) + angle(sub(b, a), sub(c, b)) + angle(sub(c, b), sub(d, c));
    return clamp100((bend / FULL_BEND[f]!) * 100);
  });
  // Spread: the angle between the directions of neighbouring fingers (index to pinky), knuckle to tip.
  let spread = 0;
  for (let f = 1; f < 4; f += 1) {
    const one = FINGERS[f]!;
    const two = FINGERS[f + 1]!;
    spread += angle(sub(points[one[3]]!, points[one[0]]!), sub(points[two[3]]!, points[two[0]]!));
  }
  out.push(clamp100((spread / 3 / FULL_SPREAD) * 100));
  return out;
}

export interface Blendshape {
  categoryName: string;
  score: number;
}

/** The values of a face (FACE_VALUES) from the face model's expression scores; null when there are none. */
export function faceShapeOf(shapes: readonly Blendshape[]): number[] | null {
  if (shapes.length === 0) return null;
  const score = new Map(shapes.map((s) => [s.categoryName, Number.isFinite(s.score) ? s.score : 0]));
  const get = (...names: string[]) => names.reduce((sum, name) => sum + (score.get(name) ?? 0), 0) / names.length;
  return [
    get('jawOpen'),
    get('mouthSmileLeft', 'mouthSmileRight'),
    get('eyeBlinkLeft', 'eyeBlinkRight'),
    get('browInnerUp', 'browOuterUpLeft', 'browOuterUpRight'),
    get('browDownLeft', 'browDownRight'),
    get('mouthPucker'),
  ].map((value) => clamp100(value * 100));
}

const PART_POINTS: Readonly<Record<(typeof PART_NAMES)[number], readonly number[]>> = {
  armL: [LM.shoulderL, LM.elbowL, LM.wristL],
  armR: [LM.shoulderR, LM.elbowR, LM.wristR],
  legL: [LM.hipL, LM.kneeL, LM.ankleL, LM.heelL, LM.footL],
  legR: [LM.hipR, LM.kneeR, LM.ankleR, LM.heelR, LM.footR],
  head: [LM.nose, LM.earL, LM.earR],
};

/** How well each part (PART_NAMES) was seen: the average visibility of its points, 0 to 100. */
export function partsSeen(landmarks: readonly Landmark[]): number[] {
  return PART_NAMES.map((part) => {
    const points = PART_POINTS[part];
    return clamp100((points.reduce((sum, k) => sum + (landmarks[k]?.visibility ?? 0), 0) / points.length) * 100);
  });
}

/** Least visibility of the points a box is placed from. */
const BOX_VISIBILITY = 0.5;

function squareAround(cx: number, cy: number, size: number, width: number, height: number, min: number): CropBox | null {
  if (!(size >= min) || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  // A box partly outside the picture is moved inside (a hand at the edge is still read); larger than the picture: none.
  if (size > width || size > height) return null;
  const x = Math.min(width - size, Math.max(0, cx - size / 2));
  const y = Math.min(height - size, Math.max(0, cy - size / 2));
  return { x: Math.round(x), y: Math.round(y), size: Math.round(size) };
}

/**
 * Where one hand is in a picture of `width`×`height` pixels, from the body's points (normalised to
 * the picture): around the knuckles, as large as the forearm is long (a hand is about three
 * quarters of it, with room for spread fingers). Null when the hand was not seen or is too small.
 */
export function handBox(landmarks: readonly Landmark[], side: 'L' | 'R', width: number, height: number): CropBox | null {
  const [wristIndex, elbowIndex, indexIndex, pinkyIndex] = side === 'L' ? [LM.wristL, LM.elbowL, LM.indexL, LM.pinkyL] : [LM.wristR, LM.elbowR, LM.indexR, LM.pinkyR];
  const wrist = landmarks[wristIndex];
  const elbow = landmarks[elbowIndex];
  const index = landmarks[indexIndex];
  const pinky = landmarks[pinkyIndex];
  if (!wrist || !elbow || wrist.visibility < BOX_VISIBILITY) return null;
  const px = (p: Landmark) => ({ x: p.x * width, y: p.y * height });
  const w = px(wrist);
  const e = px(elbow);
  const knuckles = index && pinky ? { x: (px(index).x + px(pinky).x) / 2, y: (px(index).y + px(pinky).y) / 2 } : { x: w.x + (w.x - e.x) * 0.3, y: w.y + (w.y - e.y) * 0.3 };
  // An elbow not seen surely would make the box any size: then the palm alone sizes it.
  const forearm = elbow.visibility >= BOX_VISIBILITY ? Math.hypot(w.x - e.x, w.y - e.y) : 0;
  const palm = Math.hypot(knuckles.x - w.x, knuckles.y - w.y);
  const size = Math.max(forearm * 1.1, palm * 3.2);
  return squareAround(knuckles.x, knuckles.y, size, width, height, HAND_MIN_PX);
}

/** Where the face is: around the nose, a little more than twice the width between the ears. Null when not seen or too small. */
export function faceBox(landmarks: readonly Landmark[], width: number, height: number): CropBox | null {
  const nose = landmarks[LM.nose];
  const earL = landmarks[LM.earL];
  const earR = landmarks[LM.earR];
  const eyeL = landmarks[LM.eyeL];
  const eyeR = landmarks[LM.eyeR];
  const shoulderL = landmarks[LM.shoulderL];
  const shoulderR = landmarks[LM.shoulderR];
  if (!nose || nose.visibility < BOX_VISIBILITY) return null;
  const apart = (a: Landmark | undefined, b: Landmark | undefined) => (a && b && a.visibility >= BOX_VISIBILITY && b.visibility >= BOX_VISIBILITY ? Math.hypot((a.x - b.x) * width, (a.y - b.y) * height) : 0);
  // The ears, else the eyes, else the shoulders (a head is about 0.4 of the shoulders' width) give the size.
  const size = apart(earL, earR) * 2.2 || apart(eyeL, eyeR) * 5 || apart(shoulderL, shoulderR) * 0.9;
  return squareAround(nose.x * width, nose.y * height, size, width, height, FACE_MIN_PX);
}

/**
 * A track of details (one value list per frame, null where not read) made steadier: each value is
 * the median of the readings within `windowFrames` around it, and gaps of up to `gapFrames` are
 * filled by blending the readings on both sides. Values stay whole numbers 0 to 100.
 */
export function smoothDetail(track: ReadonlyArray<readonly number[] | null>, windowFrames: number, gapFrames: number): Array<number[] | null> {
  const half = Math.max(0, Math.floor(windowFrames / 2));
  const medianed: Array<number[] | null> = track.map((values, i) => {
    if (!values) return null;
    const near: Array<readonly number[]> = [];
    for (let k = Math.max(0, i - half); k <= Math.min(track.length - 1, i + half); k += 1) {
      const other = track[k];
      if (other && other.length === values.length) near.push(other);
    }
    return values.map((_, v) => {
      const sorted = near.map((other) => other[v]!).sort((a, b) => a - b);
      // An even count: of the two middle readings, the one nearer this frame's own (an average would let a stray reading pull it).
      const low = sorted[sorted.length / 2 - 1]!;
      const high = sorted[sorted.length / 2]!;
      const mid = sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : Math.abs(low - values[v]!) <= Math.abs(high - values[v]!) ? low : high;
      return clamp100(mid);
    });
  });
  const out = [...medianed];
  let i = 0;
  while (i < out.length) {
    if (out[i]) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < out.length && !out[j]) j += 1;
    const before = out[i - 1];
    const after = out[j];
    if (before && after && before.length === after.length && j - i <= gapFrames) {
      for (let k = i; k < j; k += 1) {
        const t = (k - i + 1) / (j - i + 1);
        out[k] = before.map((value, v) => clamp100(value + (after[v]! - value) * t));
      }
    }
    i = j;
  }
  return out;
}

/** Share of the frames with a body pose in which a detail was read (0 when there are no such frames). */
export function detailShare(frames: ReadonlyArray<unknown>, ...tracks: ReadonlyArray<ReadonlyArray<unknown> | undefined>): number {
  let body = 0;
  let read = 0;
  frames.forEach((frame, i) => {
    if (!frame) return;
    body += 1;
    if (tracks.some((track) => track?.[i])) read += 1;
  });
  return body ? read / body : 0;
}

/** Reads a stored detail track: one list of `size` whole numbers 0 to 100 (or null) per frame; null when not well formed. */
export function readDetailTrack(raw: unknown, frames: number, size: number): Array<number[] | null> | null {
  if (!Array.isArray(raw) || raw.length !== frames) return null;
  const out: Array<number[] | null> = [];
  for (const values of raw) {
    if (values === null) {
      out.push(null);
      continue;
    }
    if (!Array.isArray(values) || values.length !== size || !values.every((value) => typeof value === 'number' && Number.isFinite(value))) return null;
    out.push(values.map((value) => clamp100(value)));
  }
  return out;
}
