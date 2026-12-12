import { add, apply, lerpVec, scale, type Mat3, type RigState, type Vec3 } from '@gk/dance-coach';
import type { CharacterSpec } from './definitions';

/**
 * M13 — from a character definition and the joints of the rig to a list of simple shapes.
 * This list is all a renderer needs: the 3D view turns each shape into a mesh, the 2D view
 * paints it. One definition of a character therefore gives the same figure in both views
 * (work order §15 "공통 리깅 및 애니메이션 인터페이스").
 *
 * The list has the same shapes in the same order for every pose of a character, so a renderer
 * can keep its objects and only move them.
 */
export type Part =
  /** A rod with round ends between two points. */
  | { kind: 'capsule'; a: Vec3; b: Vec3; radius: number; color: string }
  | { kind: 'ball'; at: Vec3; radius: number; color: string }
  /** A box: `size` along the axes of `frame`. */
  | { kind: 'box'; at: Vec3; size: Vec3; frame: Mat3; color: string }
  /** A flat cylinder or cone slice standing on the y axis of `frame`. */
  | { kind: 'disc'; at: Vec3; radiusTop: number; radiusBottom: number; height: number; frame: Mat3; color: string };

export function buildFigure(spec: CharacterSpec, rig: RigState): Part[] {
  const { joints: j, frames: f } = rig;
  const { colors: c, build: b, proportions: p } = spec;
  const parts: Part[] = [];
  const capsule = (a: Vec3, bb: Vec3, radius: number, color: string) => parts.push({ kind: 'capsule', a, b: bb, radius, color });
  const ball = (at: Vec3, radius: number, color: string) => parts.push({ kind: 'ball', at, radius, color });
  const box = (at: Vec3, size: Vec3, frame: Mat3, color: string) => parts.push({ kind: 'box', at, size, frame, color });
  const disc = (at: Vec3, radiusTop: number, radiusBottom: number, height: number, frame: Mat3, color: string) => parts.push({ kind: 'disc', at, radiusTop, radiusBottom, height, frame, color });
  /** A point given in the axes of a frame. */
  const on = (frame: Mat3, origin: Vec3, local: Vec3): Vec3 => add(origin, apply(frame, local));
  const has = (extra: CharacterSpec['extras'][number]) => spec.extras.includes(extra);

  const armTop = spec.sleeves === 'none' ? c.skin : c.top;
  const armLow = spec.sleeves === 'long' ? c.top : c.skin;
  const legTop = spec.trousers === 'none' ? c.skin : c.bottom;
  const legLow = spec.trousers === 'long' ? c.bottom : c.skin;
  const block = spec.torso === 'block';
  const r = p.head;

  // ---- behind the body ----
  if (has('tail')) ball(on(f.pelvis, j.pelvis, [0, 0.035, -b.torso * 0.95]), 0.045, c.accent);
  if (has('scarf')) capsule(on(f.chest, j.neck, [0.25 * r, 0, -0.5 * r]), on(f.chest, j.neck, [0.95 * r, -1.5 * r, -1.1 * r]), 0.11 * r, c.accent);
  if (has('headband')) {
    capsule(on(f.head, j.head, [0.12 * r, 0.32 * r, -0.95 * r]), on(f.head, j.head, [0.55 * r, -0.35 * r, -1.75 * r]), 0.08 * r, c.accent);
    capsule(on(f.head, j.head, [-0.1 * r, 0.32 * r, -0.95 * r]), on(f.head, j.head, [-0.35 * r, -0.55 * r, -1.6 * r]), 0.08 * r, c.accent);
  }
  if (has('bangs')) ball(on(f.head, j.head, [0, 0.18 * r, -0.2 * r]), 1.05 * r, c.hair);

  // ---- legs ----
  for (const side of ['L', 'R'] as const) {
    const hip = j[`hip${side}`];
    const knee = j[`knee${side}`];
    const ankle = j[`ankle${side}`];
    capsule(hip, knee, b.leg, legTop);
    capsule(knee, ankle, b.leg * 0.85, legLow);
    capsule(ankle, j[`toe${side}`], b.foot, c.shoes);
    if (block) ball(knee, b.leg * 1.08, c.hair);
  }

  // ---- torso ----
  if (block) {
    box(on(f.pelvis, j.pelvis, [0, p.torso * 0.1, 0]), [p.hipWidth * 1.55, p.torso * 0.36, b.depth * 1.7], f.pelvis, c.bottom);
    box(on(f.chest, j.spine, [0, p.torso * 0.24, 0]), [p.shoulderWidth * 1.02, p.torso * 0.6, b.depth * 2], f.chest, c.top);
  } else {
    capsule(j.hipL, j.hipR, b.leg, legTop);
    const low = lerpVec(j.pelvis, j.spine, 0.25);
    const high = lerpVec(j.spine, j.chest, 0.55);
    capsule(low, j.spine, b.torso, c.top);
    capsule(j.spine, high, b.torso, c.top);
    capsule(j.shoulderL, j.shoulderR, b.arm * 1.2, c.top);
  }
  if (has('skirt')) disc(on(f.pelvis, j.pelvis, [0, -0.02, 0]), b.torso * 1.02, b.torso * 1.95, 0.105, f.pelvis, c.bottom);
  if (has('belly')) ball(on(f.chest, j.spine, [0, -0.015, b.torso * 0.5]), b.torso * 0.72, c.accent);
  if (has('chestLight')) ball(on(f.chest, j.spine, [0, p.torso * 0.3, b.depth]), 0.028, c.accent);

  // ---- neck and head ----
  capsule(j.chest, j.neck, b.neck, spec.head === 'block' ? c.hair : c.skin);
  if (has('scarf')) disc(on(f.chest, j.neck, [0, -0.012, 0]), 0.52 * r, 0.62 * r, 0.34 * r, f.chest, c.accent);
  if (spec.head === 'block') box(j.head, [2.2 * r, 1.9 * r, 2 * r], f.head, c.skin);
  else ball(j.head, r, has('mask') ? c.top : c.skin);
  if (has('mask')) box(on(f.head, j.head, [0, 0.14 * r, 0.62 * r]), [1.36 * r, 0.44 * r, 0.6 * r], f.head, c.skin);
  if (has('headband')) disc(on(f.head, j.head, [0, 0.46 * r, 0]), 0.93 * r, 0.97 * r, 0.26 * r, f.head, c.accent);
  if (has('buns')) {
    ball(on(f.head, j.head, [0.72 * r, 0.84 * r, -0.1 * r]), 0.42 * r, c.hair);
    ball(on(f.head, j.head, [-0.72 * r, 0.84 * r, -0.1 * r]), 0.42 * r, c.hair);
  }
  if (has('ears')) {
    for (const side of [1, -1]) {
      ball(on(f.head, j.head, [side * 0.7 * r, 0.76 * r, 0]), 0.36 * r, c.skin);
      ball(on(f.head, j.head, [side * 0.7 * r, 0.76 * r, 0.17 * r]), 0.2 * r, c.accent);
    }
  }
  if (has('headphones')) {
    const band: Vec3[] = [
      [-0.98 * r, 0.2 * r, -0.16 * r],
      [-0.62 * r, 0.9 * r, -0.1 * r],
      [0.62 * r, 0.9 * r, -0.1 * r],
      [0.98 * r, 0.2 * r, -0.16 * r],
    ];
    for (let i = 0; i + 1 < band.length; i += 1) capsule(on(f.head, j.head, band[i]!), on(f.head, j.head, band[i + 1]!), 0.085 * r, c.hair);
    // Small and a little behind the ears: seen from the side a cup must not read as an eye.
    ball(on(f.head, j.head, [-1.02 * r, 0, -0.16 * r]), 0.24 * r, c.accent);
    ball(on(f.head, j.head, [1.02 * r, 0, -0.16 * r]), 0.24 * r, c.accent);
  }
  if (has('antenna')) {
    capsule(on(f.head, j.head, [0, 0.95 * r, 0]), on(f.head, j.head, [0, 1.5 * r, 0]), 0.06 * r, c.hair);
    ball(on(f.head, j.head, [0, 1.6 * r, 0]), 0.15 * r, c.accent);
  }

  // ---- face ----
  if (has('snout')) {
    ball(on(f.head, j.head, [0, -0.22 * r, 0.8 * r]), 0.36 * r, c.accent);
    ball(on(f.head, j.head, [0, -0.1 * r, 1.13 * r]), 0.1 * r, c.eye);
  }
  if (has('visor')) box(on(f.head, j.head, [0, 0.08 * r, 0.98 * r]), [1.5 * r, 0.42 * r, 0.25 * r], f.head, c.accent);
  if (spec.eyes !== 'none') {
    const size = spec.eyes === 'big' ? 0.15 * r : 0.11 * r;
    const depth = has('mask') ? 0.93 * r : 0.9 * r;
    ball(on(f.head, j.head, [0.36 * r, 0.1 * r, depth]), size, c.eye);
    ball(on(f.head, j.head, [-0.36 * r, 0.1 * r, depth]), size, c.eye);
  }

  // ---- arms (last in the list: at the same depth they are in front of the body) ----
  for (const side of ['L', 'R'] as const) {
    const shoulder = j[`shoulder${side}`];
    const elbow = j[`elbow${side}`];
    const wrist = j[`wrist${side}`];
    if (block) ball(shoulder, b.arm * 1.35, c.hair);
    capsule(shoulder, elbow, b.arm, armTop);
    capsule(elbow, wrist, b.arm * 0.88, armLow);
    if (block) ball(elbow, b.arm * 1.1, c.hair);
    ball(lerpVec(wrist, j[`hand${side}`], 0.55), b.hand, block ? c.hair : c.skin);
  }
  return parts;
}

/** The lowest and highest point a figure reaches, for fitting it into a view. */
export function figureBounds(parts: readonly Part[]): { min: Vec3; max: Vec3 } {
  let min: Vec3 = [Infinity, Infinity, Infinity];
  let max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const grow = (point: Vec3, radius: number) => {
    min = [Math.min(min[0], point[0] - radius), Math.min(min[1], point[1] - radius), Math.min(min[2], point[2] - radius)];
    max = [Math.max(max[0], point[0] + radius), Math.max(max[1], point[1] + radius), Math.max(max[2], point[2] + radius)];
  };
  for (const part of parts) {
    if (part.kind === 'capsule') {
      grow(part.a, part.radius);
      grow(part.b, part.radius);
    } else if (part.kind === 'ball') grow(part.at, part.radius);
    else if (part.kind === 'box') grow(part.at, Math.hypot(part.size[0], part.size[1], part.size[2]) / 2);
    else grow(part.at, Math.hypot(Math.max(part.radiusTop, part.radiusBottom), part.height / 2));
  }
  return { min, max };
}

/** Corners of a box part. */
export function boxCorners(part: Extract<Part, { kind: 'box' }>): Vec3[] {
  const corners: Vec3[] = [];
  for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) corners.push(add(part.at, apply(part.frame, [sx * part.size[0], sy * part.size[1], sz * part.size[2]])));
  return corners;
}

/** Points on the two rims of a disc part. */
export function discRim(part: Extract<Part, { kind: 'disc' }>, steps = 14): Vec3[] {
  const points: Vec3[] = [];
  for (let i = 0; i < steps; i += 1) {
    const angle = (i / steps) * Math.PI * 2;
    const dir: Vec3 = [Math.cos(angle), 0, Math.sin(angle)];
    points.push(add(part.at, apply(part.frame, add(scale(dir, part.radiusTop), [0, part.height / 2, 0]))));
    points.push(add(part.at, apply(part.frame, add(scale(dir, part.radiusBottom), [0, -part.height / 2, 0]))));
  }
  return points;
}
