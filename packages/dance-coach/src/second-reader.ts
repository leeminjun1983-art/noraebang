import { LM, type Landmark } from './scoring';

/**
 * D-124 — a second reading of the dancer by another kind of model (RTMW / DWPose whole-body,
 * Apache-2.0, run with ONNX Runtime on the operator's laptop). Where the two models put a joint in
 * the same place, the place is surer (the two are averaged); where they disagree, the joint is
 * marked unsure, and the frames around it fill it in (repairUnsure). Pure numbers here: the model
 * itself runs in the admin app.
 */

/** The model's input: 288 wide, 384 high, colour planes of normalised pixels (RGB). */
export const SECOND_INPUT = { width: 288, height: 384 } as const;
/** SimCC bins per input pixel. */
export const SECOND_SPLIT = 2;
/** Pixel mean and spread the model was trained with (RGB, 0 – 255). */
export const SECOND_MEAN = [123.675, 116.28, 103.53] as const;
export const SECOND_STD = [58.395, 57.12, 57.375] as const;
/** The person's box is enlarged by this much on each side (as the model was trained). */
export const SECOND_PADDING = 1.25;
/** Keypoints of the whole-body model (COCO-WholeBody). */
export const SECOND_KEYPOINTS = 133;

/** A box in pixels of the picture. */
export interface PixelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One keypoint of the second reading, in the picture (0 – 1), with the model's score. */
export interface SecondPoint {
  x: number;
  y: number;
  score: number;
}

/**
 * The box the model reads: around the dancer's points (any seen at all), enlarged by
 * SECOND_PADDING and widened or heightened to the model's 3:4. Null when the dancer is not there.
 */
export function secondBox(landmarks: readonly Landmark[], width: number, height: number): PixelBox | null {
  const seen = landmarks.filter((p) => p.visibility >= 0.3 && Number.isFinite(p.x) && Number.isFinite(p.y));
  if (seen.length < 8) return null;
  const xs = seen.map((p) => p.x * width);
  const ys = seen.map((p) => p.y * height);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  let w = (right - left) * SECOND_PADDING;
  let h = (bottom - top) * SECOND_PADDING;
  if (!(w > 1) || !(h > 1)) return null;
  const aspect = SECOND_INPUT.width / SECOND_INPUT.height;
  if (w > h * aspect) h = w / aspect;
  else w = h * aspect;
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

/**
 * The keypoints from the model's two outputs (one row of bins across, one down, per keypoint): the
 * best bin of each, its value the score (the lower of the two), put back into the picture through
 * the box it read (normalised to the picture's width and height).
 */
export function decodeSecond(simccX: ArrayLike<number>, simccY: ArrayLike<number>, box: PixelBox, width: number, height: number, keypoints = SECOND_KEYPOINTS): SecondPoint[] {
  const binsX = simccX.length / keypoints;
  const binsY = simccY.length / keypoints;
  const out: SecondPoint[] = [];
  for (let k = 0; k < keypoints; k += 1) {
    let bestX = 0;
    let maxX = -Infinity;
    for (let i = 0; i < binsX; i += 1) {
      const v = simccX[k * binsX + i]!;
      if (v > maxX) {
        maxX = v;
        bestX = i;
      }
    }
    let bestY = 0;
    let maxY = -Infinity;
    for (let i = 0; i < binsY; i += 1) {
      const v = simccY[k * binsY + i]!;
      if (v > maxY) {
        maxY = v;
        bestY = i;
      }
    }
    const inputX = bestX / SECOND_SPLIT;
    const inputY = bestY / SECOND_SPLIT;
    const px = box.x + (inputX / SECOND_INPUT.width) * box.width;
    const py = box.y + (inputY / SECOND_INPUT.height) * box.height;
    out.push({ x: px / width, y: py / height, score: Math.max(0, Math.min(maxX, maxY)) });
  }
  return out;
}

/** The body points both models have: [the estimator's index (LM), the whole-body model's index]. */
export const SECOND_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [LM.nose, 0],
  [LM.shoulderL, 5],
  [LM.shoulderR, 6],
  [LM.elbowL, 7],
  [LM.elbowR, 8],
  [LM.wristL, 9],
  [LM.wristR, 10],
  [LM.hipL, 11],
  [LM.hipR, 12],
  [LM.kneeL, 13],
  [LM.kneeR, 14],
  [LM.ankleL, 15],
  [LM.ankleR, 16],
  [LM.footL, 17],
  [LM.heelL, 19],
  [LM.footR, 20],
  [LM.heelR, 22],
];

/** The second model's score below which its point is not used. */
export const SECOND_MIN_SCORE = 0.5;
/** Two readings this close, in torso lengths, agree (averaged) ... */
export const SECOND_AGREE = 0.1;
/** ... and this far apart disagree (the joint is marked unsure). */
export const SECOND_DISAGREE = 0.25;
/** Visibility given to a joint the two models disagree on (under UNSURE_SEEN once averaged into its part). */
export const SECOND_UNSURE_VISIBILITY = 0.2;

/**
 * The estimator's points of one dancer, checked against the second reading. `aspect`: the
 * picture's width / height (distances are measured in pixels' proportions). Returns the points
 * (averaged where the two agree, marked unsure where they disagree) and how many were compared
 * and agreed.
 */
export function refineWithSecond(landmarks: readonly Landmark[], second: readonly SecondPoint[], aspect: number): { landmarks: Landmark[]; checked: number; agreed: number } {
  const out = landmarks.map((p) => ({ ...p }));
  const shoulderMid = mid(landmarks[LM.shoulderL], landmarks[LM.shoulderR]);
  const hipMid = mid(landmarks[LM.hipL], landmarks[LM.hipR]);
  if (!shoulderMid || !hipMid) return { landmarks: out, checked: 0, agreed: 0 };
  const torso = Math.hypot((shoulderMid.x - hipMid.x) * aspect, shoulderMid.y - hipMid.y);
  if (!(torso > 1e-3)) return { landmarks: out, checked: 0, agreed: 0 };
  let checked = 0;
  let agreed = 0;
  for (const [mine, theirs] of SECOND_PAIRS) {
    const p = out[mine];
    const q = second[theirs];
    if (!p || !q || q.score < SECOND_MIN_SCORE) continue;
    checked += 1;
    const d = Math.hypot((p.x - q.x) * aspect, p.y - q.y) / torso;
    p.disputed = d >= SECOND_DISAGREE;
    if (d <= SECOND_AGREE) {
      agreed += 1;
      p.x = (p.x + q.x) / 2;
      p.y = (p.y + q.y) / 2;
    } else if (d >= SECOND_DISAGREE) {
      p.visibility = Math.min(p.visibility, SECOND_UNSURE_VISIBILITY);
    }
  }
  return { landmarks: out, checked, agreed };
}

function mid(a: Landmark | undefined, b: Landmark | undefined): { x: number; y: number } | null {
  if (!a || !b) return null;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** The picture's pixels (RGBA, row by row) as the model's input: three planes of normalised RGB. */
export function secondInput(rgba: ArrayLike<number>, width: number = SECOND_INPUT.width, height: number = SECOND_INPUT.height): Float32Array {
  const plane = width * height;
  const out = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i += 1) {
    for (let c = 0; c < 3; c += 1) out[c * plane + i] = (rgba[i * 4 + c]! - SECOND_MEAN[c]!) / SECOND_STD[c]!;
  }
  return out;
}

/** The dancer among `people` nearest to where the followed one was (the middle of the hips), or -1. */
export function nearestDancer(people: ReadonlyArray<readonly Landmark[]>, last: readonly Landmark[] | null): number {
  if (!last) return -1;
  const target = mid(last[LM.hipL], last[LM.hipR]);
  if (!target) return -1;
  let best = -1;
  let bestDistance = Infinity;
  people.forEach((points, i) => {
    const hip = mid(points[LM.hipL], points[LM.hipR]);
    if (!hip) return;
    const d = Math.hypot(hip.x - target.x, hip.y - target.y);
    if (d < bestDistance) {
      best = i;
      bestDistance = d;
    }
  });
  return bestDistance < 0.15 ? best : -1;
}
