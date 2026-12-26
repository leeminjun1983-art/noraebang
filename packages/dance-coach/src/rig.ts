import { add, apply, cross, dot, mirrorMat, mirrorVec, mul, mulAll, rotX, rotY, rotZ, scale, type Mat3, type Vec3 } from './math';

/**
 * M12 / M13 — the common rig (work order §15 "공통 리깅 및 애니메이션 인터페이스").
 *
 * A dance move is a list of poses; a pose is a set of joint angles ("degrees of freedom").
 * `solvePose` turns a pose into joint positions for a body of given proportions. Characters only
 * decide how the body between those joints looks, so every character can dance every move, and
 * the motion data never mentions a character (§15 "캐릭터 외형과 안무 동작 데이터를 분리").
 *
 * Space: the character stands on the floor (y = 0), y is up, the character faces +z (toward the
 * viewer) and its LEFT side is at +x. Lengths are fractions of the body height of the default
 * proportions; angles are degrees.
 */

export const DOFS = [
  // Whole body: shift sideways / jump / shift forward (fractions of the body height), turn about the vertical axis.
  'rootX', 'rootY', 'rootZ', 'turn',
  // Pelvis and torso.
  'hipSway', 'lean', 'bend', 'twist',
  'headTurn', 'headNod', 'headTilt',
  // Arms: raise to the side (0 down, 90 level, 180 up), swing to the front, turn of the upper arm, elbow.
  'armRaiseL', 'armSwingL', 'armTwistL', 'elbowL',
  'armRaiseR', 'armSwingR', 'armTwistR', 'elbowR',
  // Wrists (D-101): bend toward the side the elbow folds to (the palm side), and to the side. 0 = straight.
  'wristBendL', 'wristSideL',
  'wristBendR', 'wristSideR',
  // Legs: lift to the front, spread to the side, turn of the thigh (D-174: the knee outward (+) or inward), knee.
  'legLiftL', 'legSpreadL', 'legTwistL', 'kneeL',
  'legLiftR', 'legSpreadR', 'legTwistR', 'kneeR',
  // Feet (D-114): turn of the toes outward (+) or inward, toes pointed down (+) or pulled up. 0 = straight ahead, flat.
  'footTurnL', 'footPointL',
  'footTurnR', 'footPointR',
] as const;

export type Dof = (typeof DOFS)[number];
export type Pose = Readonly<Record<Dof, number>>;
export type PartialPose = Readonly<Partial<Record<Dof, number>>>;

/** What each value may be. A pose outside these limits is pulled back (no broken elbows). */
export const DOF_LIMITS: Readonly<Record<Dof, readonly [min: number, max: number]>> = {
  rootX: [-0.35, 0.35],
  rootY: [0, 0.25],
  rootZ: [-0.3, 0.3],
  turn: [-360, 360],
  hipSway: [-25, 25],
  lean: [-35, 35],
  bend: [-25, 60],
  twist: [-50, 50],
  headTurn: [-70, 70],
  headNod: [-30, 40],
  headTilt: [-35, 35],
  armRaiseL: [-20, 180],
  armSwingL: [-60, 180],
  armTwistL: [-90, 90],
  elbowL: [0, 150],
  armRaiseR: [-20, 180],
  armSwingR: [-60, 180],
  armTwistR: [-90, 90],
  elbowR: [0, 150],
  wristBendL: [-70, 80],
  wristSideL: [-35, 35],
  wristBendR: [-70, 80],
  wristSideR: [-35, 35],
  legLiftL: [-35, 120],
  legSpreadL: [-20, 60],
  legTwistL: [-45, 60],
  kneeL: [0, 140],
  legLiftR: [-35, 120],
  legSpreadR: [-20, 60],
  legTwistR: [-45, 60],
  kneeR: [0, 140],
  footTurnL: [-30, 60],
  footPointL: [-30, 70],
  footTurnR: [-30, 60],
  footPointR: [-30, 70],
};

/** Standing still with the arms hanging down. */
export const ZERO_POSE: Pose = Object.freeze(Object.fromEntries(DOFS.map((dof) => [dof, 0])) as Record<Dof, number>);

/** A relaxed dance stance: arms a little away from the body, knees soft. Moves describe what differs from it. */
export const STANCE: Pose = Object.freeze({
  ...ZERO_POSE,
  armRaiseL: 14,
  armRaiseR: 14,
  armSwingL: 6,
  armSwingR: 6,
  armTwistL: -25,
  armTwistR: -25,
  elbowL: 22,
  elbowR: 22,
  legSpreadL: 5,
  legSpreadR: 5,
  kneeL: 4,
  kneeR: 4,
});

export const isDof = (value: unknown): value is Dof => typeof value === 'string' && (DOFS as readonly string[]).includes(value);

export function clampDof(dof: Dof, value: number): number {
  const [min, max] = DOF_LIMITS[dof];
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : 0;
}

/** A complete, valid pose from a partial one (missing values come from `base`). */
export function completePose(partial: PartialPose, base: Pose = STANCE): Pose {
  const pose = { ...base } as Record<Dof, number>;
  for (const dof of DOFS) {
    const value = partial[dof];
    if (typeof value === 'number') pose[dof] = clampDof(dof, value);
  }
  return pose;
}

export function blendPose(a: Pose, b: Pose, t: number): Pose {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const pose = {} as Record<Dof, number>;
  for (const dof of DOFS) pose[dof] = a[dof] + (b[dof] - a[dof]) * t;
  return pose;
}

const SIDE_PAIRS: ReadonlyArray<readonly [Dof, Dof]> = [
  ['armRaiseL', 'armRaiseR'],
  ['armSwingL', 'armSwingR'],
  ['armTwistL', 'armTwistR'],
  ['elbowL', 'elbowR'],
  ['wristBendL', 'wristBendR'],
  ['wristSideL', 'wristSideR'],
  ['legLiftL', 'legLiftR'],
  ['legSpreadL', 'legSpreadR'],
  ['legTwistL', 'legTwistR'],
  ['kneeL', 'kneeR'],
  ['footTurnL', 'footTurnR'],
  ['footPointL', 'footPointR'],
];
/** Values whose sign says "to the left" or "to the right". */
const LATERAL: readonly Dof[] = ['rootX', 'turn', 'hipSway', 'lean', 'twist', 'headTurn', 'headTilt'];

/** The same pose with left and right exchanged (what a mirror shows). */
export function mirrorPose(pose: Pose): Pose {
  const out = { ...pose } as Record<Dof, number>;
  for (const [left, right] of SIDE_PAIRS) {
    out[left] = pose[right];
    out[right] = pose[left];
  }
  for (const dof of LATERAL) out[dof] = -pose[dof];
  return out;
}

/** Groups of values, for "which parts of the body does this move use". */
export const BODY_PARTS = ['arms', 'torso', 'head', 'legs', 'travel', 'turn', 'jump'] as const;
export type BodyPart = (typeof BODY_PARTS)[number];

export const DOF_PART: Readonly<Record<Dof, BodyPart>> = {
  rootX: 'travel',
  rootZ: 'travel',
  rootY: 'jump',
  turn: 'turn',
  hipSway: 'torso',
  lean: 'torso',
  bend: 'torso',
  twist: 'torso',
  headTurn: 'head',
  headNod: 'head',
  headTilt: 'head',
  armRaiseL: 'arms',
  armSwingL: 'arms',
  armTwistL: 'arms',
  elbowL: 'arms',
  armRaiseR: 'arms',
  armSwingR: 'arms',
  armTwistR: 'arms',
  elbowR: 'arms',
  wristBendL: 'arms',
  wristSideL: 'arms',
  wristBendR: 'arms',
  wristSideR: 'arms',
  legLiftL: 'legs',
  legSpreadL: 'legs',
  legTwistL: 'legs',
  kneeL: 'legs',
  legLiftR: 'legs',
  legSpreadR: 'legs',
  legTwistR: 'legs',
  kneeR: 'legs',
  footTurnL: 'legs',
  footPointL: 'legs',
  footTurnR: 'legs',
  footPointR: 'legs',
};

// ---- Body --------------------------------------------------------------------------------------

/** Lengths of the body, as fractions of the height of the default body. Characters change them. */
export interface Proportions {
  legUpper: number;
  legLower: number;
  /** Height of the ankle above the floor. */
  foot: number;
  footLength: number;
  hipWidth: number;
  /** Pelvis to shoulder line. */
  torso: number;
  shoulderWidth: number;
  neck: number;
  /** Radius of the head. */
  head: number;
  armUpper: number;
  armLower: number;
  hand: number;
}

export const DEFAULT_PROPORTIONS: Proportions = Object.freeze({
  legUpper: 0.235,
  legLower: 0.235,
  foot: 0.04,
  footLength: 0.11,
  hipWidth: 0.15,
  torso: 0.3,
  shoulderWidth: 0.3,
  neck: 0.04,
  head: 0.085,
  armUpper: 0.165,
  armLower: 0.155,
  hand: 0.06,
});

export const JOINTS = [
  'pelvis', 'spine', 'chest', 'neck', 'head',
  'shoulderL', 'elbowL', 'wristL', 'handL',
  'shoulderR', 'elbowR', 'wristR', 'handR',
  'hipL', 'kneeL', 'ankleL', 'toeL',
  'hipR', 'kneeR', 'ankleR', 'toeR',
] as const;
export type Joint = (typeof JOINTS)[number];

export interface RigState {
  joints: Readonly<Record<Joint, Vec3>>;
  /** Orientation of the parts that are more than a line between two joints. */
  frames: { pelvis: Mat3; chest: Mat3; head: Mat3 };
}

/** Standing height of a body (floor to the top of the head). */
export function bodyHeight(p: Proportions): number {
  return p.foot + p.legLower + p.legUpper + p.torso + p.neck + p.head * 2;
}

const DOWN: Vec3 = [0, -1, 0];
const FORWARD: Vec3 = [0, 0, 1];

interface Limb {
  /** Direction of the upper part. */
  upper: Vec3;
  /** Direction of the lower part. */
  lower: Vec3;
}

/** Directions of an arm in the frame of the chest, for the LEFT arm (the right one is its mirror image). */
function armDirections(raise: number, swing: number, twist: number, elbow: number, wristBend = 0, wristSide = 0): Limb & { hand: Vec3 } {
  // Hanging down → swung to the front → raised to the side.
  const rotation = mul(rotZ(raise), rotX(-swing));
  const upper = apply(rotation, DOWN);
  // The side the elbow folds to: forward for a hanging arm; a positive twist turns it outward / up.
  const twistRad = (twist * Math.PI) / 180;
  const fold = apply(rotation, [Math.sin(twistRad), 0, Math.cos(twistRad)]);
  const elbowRad = (elbow * Math.PI) / 180;
  const lower = add(scale(upper, Math.cos(elbowRad)), scale(fold, Math.sin(elbowRad)));
  if (!wristBend && !wristSide) return { upper, lower, hand: lower };
  // The hand: straight on from the forearm, bent toward the palm side (the side the elbow folds
  // to, kept square to the forearm) and to the side.
  const palmRaw = add(fold, scale(lower, -dot(fold, lower)));
  const palmLength = Math.hypot(palmRaw[0], palmRaw[1], palmRaw[2]) || 1;
  const palm = scale(palmRaw, 1 / palmLength);
  const side = cross(lower, palm);
  const bendRad = (wristBend * Math.PI) / 180;
  const sideRad = (wristSide * Math.PI) / 180;
  const bent = add(scale(lower, Math.cos(bendRad)), scale(palm, Math.sin(bendRad)));
  return { upper, lower, hand: add(scale(bent, Math.cos(sideRad)), scale(side, Math.sin(sideRad))) };
}

/**
 * Directions of a leg in the frame of the pelvis, for the LEFT leg. The knee folds backward; with the
 * thigh turned outward (D-174) the knee points outward and the foot folds in behind the other leg.
 */
function legDirections(lift: number, spread: number, twist: number, knee: number): Limb {
  const rotation = mul(rotZ(spread), rotX(-lift));
  const upper = apply(rotation, DOWN);
  const twistRad = (twist * Math.PI) / 180;
  const fold = apply(rotation, [-Math.sin(twistRad), 0, -Math.cos(twistRad)]);
  const kneeRad = (knee * Math.PI) / 180;
  return { upper, lower: add(scale(upper, Math.cos(kneeRad)), scale(fold, Math.sin(kneeRad))) };
}

/**
 * Joint positions of a body in a pose. The lower foot always stands on the floor (bending the
 * knees lowers the body); `rootY` lifts the whole body for jumps.
 */
export function solvePose(pose: Pose, p: Proportions = DEFAULT_PROPORTIONS): RigState {
  const pelvisFrame = mul(rotY(pose.turn), rotZ(-pose.hipSway));
  // The spine bends in two steps so that a lean looks like a curve, not a hinge.
  const spineFrame = mulAll(pelvisFrame, rotY(pose.twist / 2), rotZ(-pose.lean / 2), rotX(pose.bend / 2));
  const chestFrame = mulAll(pelvisFrame, rotY(pose.twist), rotZ(-pose.lean), rotX(pose.bend));
  const headFrame = mulAll(chestFrame, rotY(pose.headTurn), rotX(pose.headNod), rotZ(-pose.headTilt));

  const leg = (side: 1 | -1, lift: number, spread: number, twist: number, knee: number, footTurn: number, footPoint: number) => {
    const limb = legDirections(lift, spread, twist, knee);
    const flip = (v: Vec3): Vec3 => (side === 1 ? v : mirrorVec(v));
    const hip = apply(pelvisFrame, [side * (p.hipWidth / 2), 0, 0]);
    const kneeAt = add(hip, scale(apply(pelvisFrame, flip(limb.upper)), p.legUpper));
    const ankle = add(kneeAt, scale(apply(pelvisFrame, flip(limb.lower)), p.legLower));
    // Feet point where the pelvis points, turned outward and pointed down as the pose says (D-114);
    // with both at 0 the foot is flat on the floor as before.
    const foot = flip(apply(mul(rotY(footTurn), rotX(footPoint)), FORWARD));
    const toe = add(ankle, scale(apply(rotY(pose.turn), foot), p.footLength));
    return { hip, knee: kneeAt, ankle, toe };
  };
  const left = leg(1, pose.legLiftL, pose.legSpreadL, pose.legTwistL ?? 0, pose.kneeL, pose.footTurnL ?? 0, pose.footPointL ?? 0);
  const right = leg(-1, pose.legLiftR, pose.legSpreadR, pose.legTwistR ?? 0, pose.kneeR, pose.footTurnR ?? 0, pose.footPointR ?? 0);

  // Height of the pelvis: the lower ankle rests at foot height, and no toe goes below the floor
  // (a pointed foot stands on its toes).
  const pelvisY = Math.max(p.foot - Math.min(left.ankle[1], right.ankle[1]), -Math.min(left.toe[1], right.toe[1])) + pose.rootY;
  const pelvis: Vec3 = [pose.rootX, pelvisY, pose.rootZ];

  const spine = add(pelvis, apply(spineFrame, [0, p.torso / 2, 0]));
  const chest = add(spine, apply(chestFrame, [0, p.torso / 2, 0]));
  const neck = add(chest, apply(chestFrame, [0, p.neck, 0]));
  const head = add(neck, apply(headFrame, [0, p.head, 0]));

  const arm = (side: 1 | -1, raise: number, swing: number, twist: number, elbow: number, wristBend: number, wristSide: number) => {
    const limb = armDirections(raise, swing, twist, elbow, wristBend, wristSide);
    const flip = (v: Vec3): Vec3 => (side === 1 ? v : mirrorVec(v));
    const shoulder = add(chest, apply(chestFrame, [side * (p.shoulderWidth / 2), -p.torso * 0.04, 0]));
    const elbowAt = add(shoulder, scale(apply(chestFrame, flip(limb.upper)), p.armUpper));
    const lower = apply(chestFrame, flip(limb.lower));
    const wrist = add(elbowAt, scale(lower, p.armLower));
    return { shoulder, elbow: elbowAt, wrist, hand: add(wrist, scale(apply(chestFrame, flip(limb.hand)), p.hand)) };
  };
  const armL = arm(1, pose.armRaiseL, pose.armSwingL, pose.armTwistL, pose.elbowL, pose.wristBendL ?? 0, pose.wristSideL ?? 0);
  const armR = arm(-1, pose.armRaiseR, pose.armSwingR, pose.armTwistR, pose.elbowR, pose.wristBendR ?? 0, pose.wristSideR ?? 0);

  const at = (v: Vec3): Vec3 => add(pelvis, v);
  return {
    joints: {
      pelvis,
      spine,
      chest,
      neck,
      head,
      shoulderL: armL.shoulder,
      elbowL: armL.elbow,
      wristL: armL.wrist,
      handL: armL.hand,
      shoulderR: armR.shoulder,
      elbowR: armR.elbow,
      wristR: armR.wrist,
      handR: armR.hand,
      hipL: at(left.hip),
      kneeL: at(left.knee),
      ankleL: at(left.ankle),
      toeL: at(left.toe),
      hipR: at(right.hip),
      kneeR: at(right.knee),
      ankleR: at(right.ankle),
      toeR: at(right.toe),
    },
    frames: { pelvis: pelvisFrame, chest: chestFrame, head: headFrame },
  };
}

/**
 * D-151 — where the tip of the nose and the ears are on the rig's head, measured from the joint of
 * the neck in the frame of the head (up, forward, to the side; an average adult face at the rig's
 * torso length). An estimator reports the nose and the ears, never the middle of the skull: the
 * nose read as the rig's `head` joint made a person looking straight ahead a coach looking down.
 */
export const FACE = Object.freeze({ nose: [0, 0.055, 0.07] as Vec3, ear: [0.044, 0.067, 0.005] as Vec3 });

export function facePoints(state: RigState): { nose: Vec3; earL: Vec3; earR: Vec3 } {
  const on = (point: Vec3): Vec3 => add(state.joints.neck, apply(state.frames.head, point));
  return { nose: on(FACE.nose), earL: on(FACE.ear), earR: on(mirrorVec(FACE.ear)) };
}

const SIDE_JOINTS: ReadonlyArray<readonly [Joint, Joint]> = [
  ['shoulderL', 'shoulderR'],
  ['elbowL', 'elbowR'],
  ['wristL', 'wristR'],
  ['handL', 'handR'],
  ['hipL', 'hipR'],
  ['kneeL', 'kneeR'],
  ['ankleL', 'ankleR'],
  ['toeL', 'toeR'],
];

/**
 * The picture of a rig in a mirror (work order §14.3 "좌우 반전 보기"): every point changes side,
 * and so do the names — the limb that is now on the left is the left limb of the picture.
 */
export function mirrorRig(state: RigState): RigState {
  const joints = {} as Record<Joint, Vec3>;
  for (const name of JOINTS) joints[name] = mirrorVec(state.joints[name]);
  for (const [left, right] of SIDE_JOINTS) {
    const keep = joints[left];
    joints[left] = joints[right];
    joints[right] = keep;
  }
  return { joints, frames: { pelvis: mirrorMat(state.frames.pelvis), chest: mirrorMat(state.frames.chest), head: mirrorMat(state.frames.head) } };
}
