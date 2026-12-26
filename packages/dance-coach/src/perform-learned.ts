import type { LearnedDance } from './learned';
import { DOFS, clampDof, solvePose, type Dof, type Pose } from './rig';

/**
 * D-163 — learned choreography as the coach shows it. The stored moves are angles read from a
 * video 30 times a second and rounded to whole degrees; danced as they are, the body trembles
 * and the feet skate over the floor. Two corrections, made once when a dance is loaded:
 *  - every angle follows the curve through the moment around it (a quadratic fit, which keeps the
 *    height and the time of quick moves, where an average would dull them);
 *  - while a foot carries the body it stays where it is: the body moves over the foot.
 * Only for showing: the score compares the camera with the stored moves.
 */

/** Seconds on each side of a frame that its curve is fitted to: arms and head keep more detail than what carries the body. */
const REACH_SEC = { limbs: 0.13, body: 0.2 } as const;
const BODY_DOFS: ReadonlySet<Dof> = new Set<Dof>(['rootX', 'rootZ', 'turn', 'hipSway', 'lean', 'bend', 'twist', 'legLiftL', 'legSpreadL', 'legTwistL', 'kneeL', 'footTurnL', 'footPointL', 'legLiftR', 'legSpreadR', 'legTwistR', 'kneeR', 'footTurnR', 'footPointR']);

/** Weights of the quadratic (Savitzky–Golay) fit over 2 · half + 1 values. */
function fitWeights(half: number): number[] {
  const n = 2 * half + 1;
  const scale = (n * (n * n - 4)) / 3;
  return Array.from({ length: n }, (_, i) => ((3 * n * n - 7 - 20 * (i - half) ** 2) / 4) / scale);
}

/** One value over time, fitted; near the ends the reach shrinks. */
export function fitCurve(values: readonly number[], half: number): number[] {
  const weights = Array.from({ length: half + 1 }, (_, h) => (h === 0 ? [1] : fitWeights(h)));
  return values.map((_, i) => {
    const h = Math.min(half, i, values.length - 1 - i);
    return weights[h]!.reduce((sum, weight, k) => sum + weight * values[i - h + k]!, 0);
  });
}

/** How quickly the correction of the feet is given back, in seconds: the dancer does not drift away. */
const RETURN_SEC = 1.5;
/** A foot this much higher than the other one (body heights) carries nothing. */
const LIFTED = 0.03;
/** D-173: the whole body higher than this above the floor (body heights) is in a jump. */
const AIR = 0.005;
/** At most this far from where the video showed the dancer (body heights). */
const MAX_SHIFT = 0.15;

/** Hold the carrying foot in place by moving the body, over one stretch of frames. */
function plantFeet(poses: readonly Pose[], fps: number): Pose[] {
  const rigs = poses.map((pose) => solvePose(pose).joints);
  const keep = Math.exp(-1 / (RETURN_SEC * fps));
  const shifts = (order: readonly number[]) => {
    const out: Array<[number, number]> = new Array(poses.length);
    let x = 0;
    let z = 0;
    order.forEach((i, n) => {
      if (n > 0) {
        const a = rigs[order[n - 1]!]!;
        const b = rigs[i]!;
        // D-173: in the air no foot carries the body: it flies on, and only the correction is given back.
        if (poses[order[n - 1]!]!.rootY > AIR && poses[i]!.rootY > AIR) {
          x *= keep;
          z *= keep;
          out[i] = [x, z];
          return;
        }
        const gap = (a.ankleL[1] + b.ankleL[1] - a.ankleR[1] - b.ankleR[1]) / 2;
        // 1: the left foot carries the body, 0: the right one, in between: both.
        const left = Math.min(1, Math.max(0, 0.5 - gap / (2 * LIFTED)));
        x = keep * x - left * (b.ankleL[0] - a.ankleL[0]) - (1 - left) * (b.ankleR[0] - a.ankleR[0]);
        z = keep * z - left * (b.ankleL[2] - a.ankleL[2]) - (1 - left) * (b.ankleR[2] - a.ankleR[2]);
        x = Math.min(MAX_SHIFT, Math.max(-MAX_SHIFT, x));
        z = Math.min(MAX_SHIFT, Math.max(-MAX_SHIFT, z));
      }
      out[i] = [x, z];
    });
    return out;
  };
  // Forwards and backwards, so that the correction does not lag behind the step.
  const order = poses.map((_, i) => i);
  const there = shifts(order);
  const back = shifts([...order].reverse());
  // The weight goes over from foot to foot softly.
  const half = Math.max(1, Math.round(REACH_SEC.body * fps));
  const [byX, byZ] = ([0, 1] as const).map((axis) => fitCurve(poses.map((_, i) => (there[i]![axis] + back[i]![axis]) / 2), half)) as [number[], number[]];
  return poses.map((pose, i) => ({ ...pose, rootX: clampDof('rootX', pose.rootX + byX[i]!), rootZ: clampDof('rootZ', pose.rootZ + byZ[i]!) }));
}

const near = (degrees: number, to: number): number => to + ((((degrees - to + 180) % 360) + 360) % 360) - 180;
const wrap = (degrees: number): number => near(degrees, 0);

/** The dance to show: same frames, same times. */
export function performLearned(dance: LearnedDance): LearnedDance {
  const frames = [...dance.frames];
  let from = 0;
  while (from < frames.length) {
    if (!frames[from]) {
      from += 1;
      continue;
    }
    let end = from;
    while (end < frames.length && frames[end]) end += 1;
    const stretch = frames.slice(from, end) as Pose[];
    const fitted = stretch.map(() => ({}) as Record<Dof, number>);
    for (const dof of DOFS) {
      const values = stretch.map((pose) => pose[dof]);
      if (dof === 'turn') for (let i = 1; i < values.length; i += 1) values[i] = near(values[i]!, values[i - 1]!);
      const half = Math.max(1, Math.round((BODY_DOFS.has(dof) ? REACH_SEC.body : REACH_SEC.limbs) * dance.fps));
      fitCurve(values, half).forEach((value, i) => {
        fitted[i]![dof] = dof === 'turn' ? wrap(value) : clampDof(dof, value);
      });
    }
    plantFeet(fitted, dance.fps).forEach((pose, i) => {
      frames[from + i] = pose;
    });
    from = end;
  }
  return { ...dance, frames };
}
