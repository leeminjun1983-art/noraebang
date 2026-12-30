import { DEFAULT_PROPORTIONS, DOF_LIMITS, DOFS, FACE, STANCE, clampDof, facePoints, isDof, solvePose, type Dof, type Joint, type Pose } from './rig';
import { LM, type Landmark } from './scoring';
import type { Vec3 } from './math';
import { oneEuroBoth } from './scene';
import { bodyLevel, findJumps, jumpHeight, type BodyLevel } from './jumps';
import { readScanChecks, type ScanChecks } from './checks';
import { detailShare, partsSeen, readDetailTrack, smoothDetail, FACE_VALUES, HAND_VALUES, PART_NAMES } from './detail';

/**
 * M12 — choreography learned from a dance video (the operator's own screen share of the official
 * player, D-100). Each frame of the video gives the joint points of every dancer; the dancer in
 * the centre of the formation is followed, and the rig pose that best explains those points is
 * found by fitting the coach's own body to them. The result is a list of poses at a fixed rate,
 * danced as it is: there are no easier versions of it (D-151).
 */

// ---- Fitting one frame ----------------------------------------------------------------------------

/** The points that are read from the picture, with the rig joint each one stands for. */
const FIT_POINTS: ReadonlyArray<readonly [index: number, joint: Joint]> = [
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
  [LM.footL, 'toeL'],
  [LM.footR, 'toeR'],
];

type FitPoint = Joint | 'hips' | 'chest' | 'heelL' | 'heelR' | 'nose' | 'ears' | 'earL' | 'earR';

/** D-151: the face; the rig's own points for it are `facePoints` (its `head` joint is the middle of the skull, which nobody sees). */
const FACE_POINTS: ReadonlyArray<readonly [index: number, point: 'nose' | 'earL' | 'earR']> = [
  [LM.nose, 'nose'],
  [LM.earL, 'earL'],
  [LM.earR, 'earR'],
];

/** D-119: the heels, read from the picture; the rig has none, so they are placed on the foot's line (heelOf). */
const HEEL_POINTS: ReadonlyArray<readonly [index: number, point: 'heelL' | 'heelR']> = [
  [LM.heelL, 'heelL'],
  [LM.heelR, 'heelR'],
];

/** D-119: which feet show clearly (heel and toe), as the live preview marks them. */
export interface FeetSeen {
  left: boolean;
  right: boolean;
}

export function feetSeen(landmarks: readonly Landmark[]): FeetSeen {
  const clear = (index: number) => (landmarks[index]?.visibility ?? 0) >= VISIBLE;
  return { left: clear(LM.heelL) && clear(LM.footL), right: clear(LM.heelR) && clear(LM.footR) };
}

/** How far behind the ankle the heel sits, as a share of the ankle-to-toe length. */
const HEEL_BACK = 0.3;

/**
 * D-119 — where the heel of a rig foot is: behind the ankle on the line of the foot, so the line
 * from heel to toe points where the rig's foot points (flat on the floor when not pointed).
 */
export function heelOf(ankle: Vec3, toe: Vec3): Vec3 {
  return [ankle[0] - (toe[0] - ankle[0]) * HEEL_BACK, ankle[1] - (toe[1] - ankle[1]) * HEEL_BACK, ankle[2] - (toe[2] - ankle[2]) * HEEL_BACK];
}

/**
 * The bones that are compared. A dancer in a video is not built like the coach (longer legs, a
 * different camera), so the fit compares the direction of each bone in the picture and how much
 * of its length shows (a bone pointing at the camera looks short), not where the points are.
 */
const BONES: ReadonlyArray<readonly [from: FitPoint, to: FitPoint, weight: number, directionOnly?: true, unless?: FitPoint]> = [
  ['shoulderL', 'elbowL', 1.2],
  ['elbowL', 'wristL', 1.5],
  ['shoulderR', 'elbowR', 1.2],
  ['elbowR', 'wristR', 1.5],
  // The hand: the estimator's points are the knuckles, not the finger tips, so only the direction counts.
  ['wristL', 'handL', 0.6, true],
  ['wristR', 'handR', 0.6, true],
  ['hipL', 'kneeL', 1],
  ['kneeL', 'ankleL', 1],
  ['hipR', 'kneeR', 1],
  ['kneeR', 'ankleR', 1],
  // The foot (D-114): which way the toes point. Seen from the front a foot points at the camera and
  // shows short, so how much of it shows counts as well (its direction alone would be a guess).
  // D-119: read along the sole, heel to toe, when the heel is seen: the ankle sits above the floor,
  // so the line from the ankle to the toe slopes down even on a flat foot and read as a pointed one.
  // Only without the heel is the ankle used (as before D-119).
  ['heelL', 'toeL', 1],
  ['heelR', 'toeR', 1],
  ['ankleL', 'toeL', 0.5, undefined, 'heelL'],
  ['ankleR', 'toeR', 0.5, undefined, 'heelR'],
  // Across the body: how wide hips and shoulders look depends on the build and on how the
  // points are placed, so only their direction counts (and depth says which way the body turns).
  ['hipR', 'hipL', 1, true],
  ['shoulderR', 'shoulderL', 1.2, true],
  ['hips', 'chest', 1.5],
  ['chest', 'nose', 0.5],
  // The face (D-151): from between the ears to the nose is where the dancer looks, whatever the
  // length of the neck; the line through the ears is how the head tilts.
  ['ears', 'nose', 1],
  ['earR', 'earL', 0.5, true],
];

/** Body parts moved by the fit; the position of the whole body is measured separately. */
const FIT_DOFS: readonly Dof[] = DOFS.filter((dof) => dof !== 'rootX' && dof !== 'rootY' && dof !== 'rootZ');
/**
 * Depth from a single picture is a guess: it only says which way a shortened bone points (toward
 * the camera or away), so it counts for little. D-105: lowered from 0.15 after measuring that
 * noise in the depth reading was the main cause of poses jumping between frames.
 */
const DEPTH_WEIGHT = 0.05;
/** A pull toward the starting pose (the previous frame), so an unclear picture keeps the motion. */
const STAY_WEIGHT = 0.05;
/**
 * D-105: while a whole video is learned, the pull toward the previous frame is stronger: a
 * picture that two poses explain about equally well (an arm to the front or up, seen from the
 * front) keeps the pose of 0.1 s before instead of jumping between the two every frame.
 */
export const CONTINUITY_WEIGHT = 0.3;
/** D-105: a dancer seen from the front unless the picture clearly says otherwise (front and back look alike in 2D). */
const FRONT_WEIGHT = 0.15;
/**
 * D-174: a pull of the turn of the thighs toward straight ahead. On a straight leg it does not show,
 * and seen from the front a knee turned out looks much like one lifted: without the pull the turn
 * wandered to its limits (measured on real clips), with it the legs fit the picture as well.
 */
const TWIST_REST_WEIGHT = 0.2;
const VISIBLE = 0.5;

const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The observed points in the space of the rig (y up, the dancer's left at +x, toward the camera at +z), scaled to the rig's torso. */
interface Observed {
  points: Partial<Record<FitPoint, Vec3>>;
  /** D-146: points seen unsurely (GUESS_VISIBLE to VISIBLE) and how much they count; the others count in full. */
  unsure: Partial<Record<FitPoint, number>>;
}

/**
 * D-146 — a wrist behind the hip (hands on the hips) is read less surely than VISIBLE, but the
 * estimator still places it about right. It was thrown away, so the forearm stayed as in the pose
 * before (or the stance at the start) and pointed outward. Elbows, wrists, knees and ankles read at
 * least this surely, inside the picture, now count for as much as they were seen. Under it (and
 * where the second reading disagrees, SECOND_UNSURE_VISIBILITY) they are left out as before.
 */
const GUESS_VISIBLE = 0.25;
/**
 * D-155 — a hand on the hip can be read as hardly seen at all (3% on a real video) and still be in
 * the right place. D-214: so can an elbow behind the body. On 17 real videos, checked with another
 * model, 87% of the elbows and 81% of the wrists under GUESS_VISIBLE were within a quarter of the
 * torso of their place; left out, the arm stayed as in the pose before, for as long as it was
 * hidden. A wrist with a clearly seen elbow counts for GUESS_VISIBLE, the others for less (at 0.15
 * fewer moves that were right got worse than at 0.25), unless the second reading saw them elsewhere.
 */
const HIDDEN_WEIGHT = 0.15;
const ELBOW_OF: Partial<Record<FitPoint, number>> = { wristL: LM.elbowL, wristR: LM.elbowR };
const HIDDEN: ReadonlySet<FitPoint> = new Set<FitPoint>(['elbowL', 'elbowR', 'wristL', 'wristR']);
const HIDDEN_POINTS: readonly number[] = [LM.elbowL, LM.elbowR, LM.wristL, LM.wristR];
/** D-155: the second reading looks at every third frame only: what it said of a wrist (D-214: or an elbow) holds this long (seconds). */
const DISPUTE_SEC = 0.2;
const GUESSED: ReadonlySet<FitPoint> = new Set<FitPoint>(['elbowL', 'elbowR', 'wristL', 'wristR', 'kneeL', 'kneeR', 'ankleL', 'ankleR']);

function observe(landmarks: readonly Landmark[], aspect: number): Observed | null {
  const at = (index: number, least = VISIBLE): Vec3 | null => {
    const p = landmarks[index];
    if (!p || p.visibility < least) return null;
    return [(p.x - 0.5) * aspect, -p.y, -p.z * aspect];
  };
  const hipL = at(LM.hipL);
  const hipR = at(LM.hipR);
  const shoulderL = at(LM.shoulderL);
  const shoulderR = at(LM.shoulderR);
  if (!hipL || !hipR || !shoulderL || !shoulderR) return null;
  const hips = mid(hipL, hipR);
  const chest = mid(shoulderL, shoulderR);
  // The torso as it shows in the picture (depth left out: it is the least sure).
  const torso = Math.hypot(chest[0] - hips[0], chest[1] - hips[1]);
  if (!(torso > 1e-3)) return null;
  const k = rigTorsoLength() / torso;
  const scaled = (p: Vec3): Vec3 => [(p[0] - hips[0]) * k, (p[1] - hips[1]) * k, (p[2] - hips[2]) * k];
  const points: Partial<Record<FitPoint, Vec3>> = { hips: [0, 0, 0], chest: scaled(chest) };
  const unsure: Partial<Record<FitPoint, number>> = {};
  for (const [index, joint] of FIT_POINTS) {
    const sure = at(index);
    const raw = landmarks[index];
    const least = HIDDEN.has(joint) && !raw?.disputed ? 0 : GUESS_VISIBLE;
    const p = sure ?? (GUESSED.has(joint) && raw && raw.x >= 0 && raw.x <= 1 && raw.y >= 0 && raw.y <= 1 ? at(index, least) : null);
    if (!p) continue;
    points[joint] = scaled(p);
    const elbow = ELBOW_OF[joint];
    const floor = elbow !== undefined && at(elbow) ? GUESS_VISIBLE : HIDDEN_WEIGHT;
    if (!sure) unsure[joint] = raw!.visibility >= GUESS_VISIBLE ? raw!.visibility : floor;
  }
  for (const [index, point] of HEEL_POINTS) {
    const p = at(index);
    if (p) points[point] = scaled(p);
  }
  for (const [index, point] of FACE_POINTS) {
    const p = at(index);
    if (p) points[point] = scaled(p);
  }
  if (points.earL && points.earR) points.ears = mid(points.earL, points.earR);
  // The hand: between the knuckles of the index and little fingers.
  for (const [index, pinky, joint] of [[LM.indexL, LM.pinkyL, 'handL'], [LM.indexR, LM.pinkyR, 'handR']] as const) {
    const a = at(index);
    const b = at(pinky);
    if (a && b) points[joint] = scaled(mid(a, b));
  }
  return { points, unsure };
}

let rigTorsoCache = 0;
function rigTorsoLength(): number {
  if (!rigTorsoCache) {
    const j = solvePose(STANCE).joints;
    rigTorsoCache = dist(mid(j.hipL, j.hipR), mid(j.shoulderL, j.shoulderR));
  }
  return rigTorsoCache;
}

function rigPoints(pose: Pose): Record<FitPoint, Vec3> {
  const state = solvePose(pose);
  const j = state.joints;
  const face = facePoints(state);
  return { ...j, ...face, ears: mid(face.earL, face.earR), hips: mid(j.hipL, j.hipR), chest: mid(j.shoulderL, j.shoulderR), heelL: heelOf(j.ankleL, j.toeL), heelR: heelOf(j.ankleR, j.toeR) };
}

/** An angle in (-180, 180]. */
export const wrapAngle = (degrees: number): number => {
  const a = ((((degrees + 180) % 360) + 360) % 360) - 180;
  return a === -180 ? 180 : a;
};

interface FitWeights {
  stay: number;
  front: number;
}
const SINGLE_FRAME: FitWeights = { stay: STAY_WEIGHT, front: 0 };

function errorOf(pose: Pose, observed: Observed, start: Pose, bones: typeof BONES = BONES, weights: FitWeights = SINGLE_FRAME): number {
  const r = rigPoints(pose);
  let error = 0;
  for (const [from, to, weight, directionOnly, unless] of bones) {
    const oa = observed.points[from];
    const ob = observed.points[to];
    if (!oa || !ob || (unless && observed.points[unless])) continue;
    const ra = r[from];
    const rb = r[to];
    const full = dist(ra, rb);
    if (!(full > 1e-6)) continue;
    // Each bone as it shows in the picture, measured in its own length. The observed bone is
    // measured in the coach's bone length, or its own when it shows longer (a dancer with longer
    // legs), so a different build changes nothing while a bone pointing at the camera still
    // shows short.
    const ox = ob[0] - oa[0];
    const oy = ob[1] - oa[1];
    const oUnit = directionOnly ? Math.hypot(ox, oy) / (Math.hypot(rb[0] - ra[0], rb[1] - ra[1]) / full || 1) : Math.max(full, Math.hypot(ox, oy));
    const dx = (rb[0] - ra[0]) / full - ox / oUnit;
    const dy = (rb[1] - ra[1]) / full - oy / oUnit;
    // The estimator puts the nose several times too far in front of the ears: only the direction is used (D-151).
    const oz = (ob[2] - oa[2]) / oUnit;
    const dz = (rb[2] - ra[2]) / full - (from === 'ears' ? Math.max(-1, Math.min(1, oz)) : oz);
    error += weight * Math.min(observed.unsure[from] ?? 1, observed.unsure[to] ?? 1) * (dx * dx + dy * dy + DEPTH_WEIGHT * dz * dz);
  }
  let stay = 0;
  for (const dof of FIT_DOFS) {
    const change = (pose[dof] ?? 0) - (start[dof] ?? 0);
    const d = (dof === 'turn' ? wrapAngle(change) : change) / 180;
    stay += d * d;
  }
  const back = Math.max(0, Math.abs(wrapAngle(pose.turn)) - 90) / 90;
  const twisted = ((pose.legTwistL ?? 0) / 180) ** 2 + ((pose.legTwistR ?? 0) / 180) ** 2;
  return error + weights.stay * stay + weights.front * back * back + TWIST_REST_WEIGHT * twisted;
}

/** The bones of each limb (LIMB_NAMES order) that tell whether it is where it was seen. */
const LIMB_BONES: ReadonlyArray<ReadonlyArray<readonly [FitPoint, FitPoint]>> = (['L', 'R'] as const).flatMap((side) => [
  [[`shoulder${side}`, `elbow${side}`], [`elbow${side}`, `wrist${side}`]] as const,
  [[`hip${side}`, `knee${side}`], [`knee${side}`, `ankle${side}`]] as const,
]);
/** D-214: a bone this far from where it was seen, in its own length, is wrong: about 45 degrees in the picture. */
const OFF_BONE = 0.765;

/** D-214 — for each limb: whether the pose has it elsewhere than the picture showed (null: it was not seen). */
function limbsOff(pose: Pose, observed: Observed): Array<boolean | null> {
  const r = rigPoints(pose);
  return LIMB_BONES.map((bones) => {
    let off: boolean | null = null;
    for (const [from, to] of bones) {
      const a = observed.points[from];
      const b = observed.points[to];
      if (!a || !b) continue;
      const full = dist(r[from], r[to]);
      const seen = Math.max(full, Math.hypot(b[0] - a[0], b[1] - a[1]));
      off = off === true || Math.hypot((r[to][0] - r[from][0]) / full - (b[0] - a[0]) / seen, (r[to][1] - r[from][1]) / full - (b[1] - a[1]) / seen) > OFF_BONE;
    }
    return off;
  });
}

const STEPS = [12, 6, 3, 1.5, 0.75];

const bonesFrom = (...ends: FitPoint[]): typeof BONES => BONES.filter(([, to]) => ends.includes(to));

/**
 * The main angles of each limb, searched two at a time before the fine steps: first the angles
 * that place the upper bone, judged on that bone alone (a forearm still pointing the wrong way
 * must not pull the upper arm off), then those that place the lower one (the turn of the upper
 * arm decides where a bent forearm points).
 */
const LIMB_GRIDS: ReadonlyArray<readonly [Dof, number, Dof, number, typeof BONES]> = [
  ['armRaiseL', 15, 'armSwingL', 15, bonesFrom('elbowL')],
  ['armTwistL', 15, 'elbowL', 15, bonesFrom('elbowL', 'wristL')],
  ['armRaiseR', 15, 'armSwingR', 15, bonesFrom('elbowR')],
  ['armTwistR', 15, 'elbowR', 15, bonesFrom('elbowR', 'wristR')],
  ['legLiftL', 15, 'legSpreadL', 10, bonesFrom('kneeL')],
  ['kneeL', 10, 'kneeL', 0, bonesFrom('kneeL', 'ankleL')],
  ['legLiftR', 15, 'legSpreadR', 10, bonesFrom('kneeR')],
  ['kneeR', 10, 'kneeR', 0, bonesFrom('kneeR', 'ankleR')],
  ['wristBendL', 10, 'wristSideL', 10, bonesFrom('handL')],
  ['wristBendR', 10, 'wristSideR', 10, bonesFrom('handR')],
  ['footTurnL', 10, 'footPointL', 10, bonesFrom('toeL')],
  ['footTurnR', 10, 'footPointR', 10, bonesFrom('toeR')],
];

function gridOf(dof: Dof, step: number): number[] {
  const [min, max] = DOF_LIMITS[dof];
  const out: number[] = [];
  for (let v = min; v <= max; v += step) out.push(v);
  if (out[out.length - 1] !== max) out.push(max);
  return out;
}

/**
 * The rig pose whose bones best match the observed ones (coordinate descent from `start`,
 * usually the pose of the previous frame, so the motion stays continuous).
 */
export function fitPose(landmarks: readonly Landmark[], options: { start?: Pose; aspect?: number; continuous?: boolean } = {}): Pose | null {
  const observed = observe(landmarks, options.aspect ?? 16 / 9);
  if (!observed) return null;
  const given = options.start ?? STANCE;
  const start: Record<Dof, number> = { ...given, turn: wrapAngle(given.turn), rootX: 0, rootY: 0, rootZ: 0 };
  const pose: Record<Dof, number> = { ...start };
  // A video (D-105): keep to the previous frame where the picture is unclear, and face the front.
  const weights: FitWeights = options.continuous ? { stay: CONTINUITY_WEIGHT, front: FRONT_WEIGHT } : SINGLE_FRAME;
  const fitError = (candidate: Pose, seen: Observed, from: Pose, bones: typeof BONES = BONES) => errorOf(candidate, seen, from, bones, weights);
  let best = fitError(pose, observed, start);
  // First a coarse search for each arm and leg on its own, so a limb that moved far since the
  // previous frame is not stuck on the wrong side; then fine steps for every joint together.
  for (const [a, stepA, b, stepB, bones] of LIMB_GRIDS) {
    let bestPair = [pose[a], pose[b]] as const;
    let bestPart = fitError(pose, observed, start, bones);
    for (const va of gridOf(a, stepA)) {
      pose[a] = va;
      for (const vb of a === b ? [va] : gridOf(b, stepB)) {
        pose[b] = vb;
        const error = fitError(pose, observed, start, bones);
        if (error < bestPart) {
          bestPart = error;
          bestPair = [va, vb];
        }
      }
    }
    [pose[a], pose[b]] = bestPair;
  }
  best = fitError(pose, observed, start);
  for (const step of STEPS) {
    for (let pass = 0; pass < 3; pass += 1) {
      let improved = false;
      for (const dof of FIT_DOFS) {
        const scaleBy = dof === 'turn' ? 2 : 1;
        for (const direction of [1, -1]) {
          const before = pose[dof];
          const next = dof === 'turn' ? wrapAngle(before + direction * step * scaleBy) : clampDof(dof, before + direction * step * scaleBy);
          if (next === before) continue;
          pose[dof] = next;
          const error = fitError(pose, observed, start);
          if (error < best - 1e-9) {
            best = error;
            improved = true;
            break;
          }
          pose[dof] = before;
        }
      }
      if (!improved) break;
    }
  }
  return pose;
}

// ---- Following the centre of the formation ------------------------------------------------------

export interface Dancer {
  landmarks: Landmark[];
  /** Middle of the hips in the picture. */
  hip: readonly [number, number];
}

export function dancersOf(people: ReadonlyArray<readonly Landmark[]>): Dancer[] {
  const out: Dancer[] = [];
  for (const landmarks of people) {
    const a = landmarks[LM.hipL];
    const b = landmarks[LM.hipR];
    if (!a || !b) continue;
    out.push({ landmarks: [...landmarks], hip: [(a.x + b.x) / 2, (a.y + b.y) / 2] });
  }
  return out;
}

/** D-240: how far one person gets between two pictures read (shares of the picture); as much more for every picture unseen. */
const STEP_MAX = 0.2;

/**
 * Which dancer to follow: the one at the centre of the formation, not one person — the centre
 * changes when the formation does. Someone else takes over only when clearly nearer to the centre
 * (no flicker between two dancers side by side). A centre who stands still while the others dance
 * (a rest in a part for several members) is passed over for the busiest dancer near the centre.
 */
export class CentreTracker {
  private current: readonly [number, number] | null = null;
  /** How often another dancer was taken over (D-105: shown as a quality figure). */
  switches = 0;
  private readonly activity = new Map<number, number>();
  private previous: Dancer[] = [];
  /** Pictures in a row without the one person. */
  private unseen = 0;

  /** D-240: the look before the scan saw one person dance (`whoDances`): there is nobody to change to. */
  constructor(private readonly alone = false) {}

  /**
   * D-109: the camera cut to another angle: places in the picture mean something else now, so the
   * dancer in the middle is taken again without counting it as a change of dancer.
   */
  cut(): void {
    this.current = null;
    this.previous = [];
    this.activity.clear();
    this.unseen = 0;
  }

  /** Pass the dancers of one frame; returns the index of the one to follow, or -1 when nobody is seen. */
  pick(dancers: readonly Dancer[]): number {
    if (dancers.length === 0) {
      this.previous = [];
      this.unseen += 1;
      return -1;
    }
    // How much each dancer moved since the previous frame (matched to the nearest previous dancer).
    const motion = dancers.map((dancer) => {
      const before = nearest(this.previous, dancer.hip);
      return before ? movement(before.landmarks, dancer.landmarks) : 0;
    });
    const activity = dancers.map((dancer, i) => {
      const key = Math.round(dancer.hip[0] * 20);
      const value = 0.8 * (this.activity.get(key) ?? motion[i]!) + 0.2 * motion[i]!;
      this.activity.set(key, value);
      return value;
    });
    this.previous = [...dancers];
    const busiest = Math.max(...activity);
    const score = (i: number): number => {
      // D-240: of one person, whoever is nearest to where they were; else the centre.
      const centreDistance = this.alone && this.current ? Math.hypot(dancers[i]!.hip[0] - this.current[0], dancers[i]!.hip[1] - this.current[1]) : Math.abs(dancers[i]!.hip[0] - 0.5);
      // Resting while others dance: a large penalty, so an active dancer near the centre is chosen.
      const resting = busiest > 0.004 && activity[i]! < busiest * 0.25 ? 0.3 : 0;
      return centreDistance + resting;
    };
    let pick = 0;
    for (let i = 1; i < dancers.length; i += 1) if (score(i) < score(pick)) pick = i;
    if (this.alone) {
      // A quick step is no change of dancer. Whoever stands where they cannot have got to is a poster or a reflection.
      if (this.current && Math.hypot(dancers[pick]!.hip[0] - this.current[0], dancers[pick]!.hip[1] - this.current[1]) > STEP_MAX * (1 + this.unseen)) {
        this.unseen += 1;
        return -1;
      }
      this.unseen = 0;
    } else if (this.current) {
      const kept = dancers.findIndex((dancer) => Math.abs(dancer.hip[0] - this.current![0]) < 0.04 && Math.abs(dancer.hip[1] - this.current![1]) < 0.08);
      if (kept >= 0 && score(kept) < score(pick) + 0.05) pick = kept;
      if (pick !== kept) this.switches += 1;
    }
    this.current = dancers[pick]!.hip;
    return pick;
  }
}

function nearest(dancers: readonly Dancer[], hip: readonly [number, number]): Dancer | null {
  let best: Dancer | null = null;
  let bestDistance = 0.08;
  for (const dancer of dancers) {
    const d = Math.hypot(dancer.hip[0] - hip[0], dancer.hip[1] - hip[1]);
    if (d < bestDistance) {
      best = dancer;
      bestDistance = d;
    }
  }
  return best;
}

/** How much the limbs moved relative to the hips (walking to a new place in the formation is not dancing). */
function movement(a: readonly Landmark[], b: readonly Landmark[]): number {
  const hipA = [(a[LM.hipL]!.x + a[LM.hipR]!.x) / 2, (a[LM.hipL]!.y + a[LM.hipR]!.y) / 2];
  const hipB = [(b[LM.hipL]!.x + b[LM.hipR]!.x) / 2, (b[LM.hipL]!.y + b[LM.hipR]!.y) / 2];
  let sum = 0;
  let n = 0;
  for (const index of [LM.wristL, LM.wristR, LM.elbowL, LM.elbowR, LM.ankleL, LM.ankleR]) {
    const p = a[index];
    const q = b[index];
    if (!p || !q) continue;
    sum += Math.hypot(p.x - hipA[0]! - (q.x - hipB[0]!), p.y - hipA[1]! - (q.y - hipB[1]!));
    n += 1;
  }
  return n ? sum / n : 0;
}

// ---- Recording a whole video ----------------------------------------------------------------------

/**
 * Frames per second of learned choreography. D-123: 30 (was 10), so quick moves of the wrists and
 * feet are not blurred into their neighbours. What was learned at 10 still reads (LEARNED_FPS_READ).
 */
export const LEARNED_FPS = 30;
/** The frame rates stored choreography may have. */
export const LEARNED_FPS_READ: readonly number[] = [10, 30];
/** D-123: 6 MB (was 1.5 MB): three times the frames, and the hands, the face and what was seen of each part beside them. */
export const LEARNED_LIMITS = { maxSeconds: 15 * 60, maxBytes: 6_000_000 } as const;
/** The quality figures and the comparison look at the moves 10 times a second, whatever the frame rate (their limits were set at 10). */
export const QUALITY_FPS = 10;
/** Every how many frames a dance of this frame rate is looked at for its quality figures. */
export const qualityStep = (fps: number): number => Math.max(1, Math.round(fps / QUALITY_FPS));

/** The way of reading now (2: D-151, the head and quick moves; 3: D-155, hands on the hips; 4: D-214, arms hidden by the body). Raised when a new scan of the same video is worth making. */
export const LEARNED_READER = 4;
/** D-239: read the way of a group, but there was one person in it as a rule: the other was a reflection, a poster or an arm. */
const aloneInIt = (quality: LearnedQuality): boolean => quality.crowd === 1 && (quality.checks?.one ?? 0) >= 0.9;
/** D-237: is it one and the same person from beginning to end? null: it was a group, and nobody watched for that. */
export const onePerson = (quality: LearnedQuality | null | undefined): boolean | null => (!quality?.crowd || aloneInIt(quality) ? true : quality.mixed === undefined ? null : quality.mixed === 0);

/** D-151: learned with an earlier way of reading: scanning the video again gives truer moves, whatever its score. */
export const learnedOutdated = (quality: LearnedQuality | null | undefined): boolean => (quality?.reader ?? 1) < LEARNED_READER || quality?.best !== undefined || onePerson(quality) === null;

/**
 * D-105 — how well the learning went, for the operator and for automatic learning:
 *  jitter          average back-and-forth of the arms and legs between frames, in degrees, before
 *                  the motion is cleaned (a steady fit stays low; poses flipping between two
 *                  readings every 0.1 s give high values)
 *  switchesPerMin  how often the followed dancer changed
 *  unclear         share of the frames in which the dancer's joints were hard to see
 */
export interface LearnedQuality {
  jitter: number;
  switchesPerMin: number;
  unclear: number;
  /** D-106: share of the frames read from several dancers doing the same move (absent before D-106). */
  grouped?: number | undefined;
  /** D-106: share of the frames dropped as misreadings and filled in from their neighbours. */
  dropped?: number | undefined;
  /** D-109: camera cuts to another angle per minute (absent before D-109). */
  cutsPerMin?: number | undefined;
  /** D-123: share of the frames with the body in which a hand's fingers were read (absent before D-123). */
  hands?: number | undefined;
  /** D-123: share of the frames with the body in which the facial expression was read (absent before D-123). */
  face?: number | undefined;
  /** D-124: share of the frames in which a part seen unsurely was taken from the frames around it (absent before D-124). */
  repaired?: number | undefined;
  /** D-124: of the joints checked by the second reading (RTMW), the share both models put in the same place (absent when it was off). */
  second?: number | undefined;
  /** D-151: which way of reading made it (LEARNED_READER; absent before D-151: quick moves were smoothed away and the head was read wrongly). */
  reader?: number | undefined;
  /** D-160: 1 when the operator pressed whom to follow (absent: the centre was followed). */
  picked?: number | undefined;
  /** D-240: 1: read as the one person the look before the scan saw (absent: whom to follow was told while reading). */
  alone?: number | undefined;
  /** D-218: how many people danced, one of whom the program followed by itself (absent: it was no group). */
  crowd?: number | undefined;
  /** D-237: of a group, how often the one followed became another one or may have: 0: the same person all through (absent before D-237: not known). */
  mixed?: number | undefined;
  /** D-173: jumps read (absent before D-173: the coach stayed on the floor). */
  jumps?: number | undefined;
  /** D-220: the score its moves had before a scan that was no better took their place: it is scanned again until it comes near. */
  best?: number | undefined;
  /** D-135: the check sheet of the video (people, body, size, light, angle, clothes, picture, cuts; absent before D-135). */
  checks?: ScanChecks | undefined;
}

/** Above these, automatic learning does not keep the result but leaves it for the operator (first values, to be tuned on real videos). */
export const LEARNED_QUALITY_LIMITS = { jitter: 12, switchesPerMin: 6, unclear: 0.4, cutsPerMin: 3 } as const satisfies LearnedQuality;

export function learnedQualityOk(quality: LearnedQuality | null | undefined): boolean {
  if (!quality) return true;
  return (
    quality.jitter <= LEARNED_QUALITY_LIMITS.jitter &&
    quality.switchesPerMin <= LEARNED_QUALITY_LIMITS.switchesPerMin &&
    quality.unclear <= LEARNED_QUALITY_LIMITS.unclear &&
    (quality.cutsPerMin ?? 0) <= LEARNED_QUALITY_LIMITS.cutsPerMin
  );
}

export interface LearnedDance {
  version: 1;
  fps: number;
  /** Video time of the first frame. */
  startSec: number;
  /** One pose per frame; null where nobody was seen. Joint values rounded to whole degrees (root: thousandths). */
  frames: Array<Pose | null>;
  /** The video the moves were learned from. */
  sourceVideoId: string;
  /** How well the learning went (absent in what was learned before D-105). */
  quality?: LearnedQuality | undefined;
  /** D-123: per frame, how well each part (PART_NAMES) was seen, 0 – 100; null where nobody was seen. */
  seen?: Array<number[] | null> | undefined;
  /**
   * D-214: per stretch of OFF_STRETCH_SEC, for how many tenths of a second each limb (LIMB_NAMES) of the
   * stored moves is elsewhere than it was seen in the video (absent before D-214: not known).
   */
  off?: number[][] | undefined;
  /** D-123: per frame, the dancer's own left and right hand (HAND_VALUES); null where not read. */
  handL?: Array<number[] | null> | undefined;
  handR?: Array<number[] | null> | undefined;
  /** D-123: per frame, the facial expression (FACE_VALUES); null where not read. */
  face?: Array<number[] | null> | undefined;
}

/** D-214: the stretches `off` is told for (as long as those of the review, SEEN_STRETCH_SEC). */
export const OFF_STRETCH_SEC = 5;

/** Share of a new depth reading in the smoothed depth (D-105). */
const DEPTH_SMOOTHING = 0.4;

// ---- Several dancers doing the same move (D-106) -------------------------------------------------

/** Up to this many dancers nearest the followed one are compared with it. */
const GROUP_SIZE = 5;
/** Two body shapes agree when their joints are on average this close, in torso lengths. */
const AGREE_DISTANCE = 0.4;
/** A body seen less surely than this is not used for agreement, and such a frame is dropped. */
const MIN_VISIBILITY = 0.5;
/** A raise, swing, lift or bend moving more than this since the last frame kept is taken for a misreading ... */
const SPIKE_DEGREES = 80;
/**
 * ... unless it lasts this long in a row (then it is a real move, or the dancer is read differently
 * from now on). D-123: in seconds of the video since the first such reading (was 3 readings, 0.2 s
 * apart at 10 a second), so it means the same however many readings a second the laptop manages.
 */
const SPIKE_SEC = 0.2;
const SPIKE_GAP_SEC = 0.5;
const SPIKE_SEC_WITH_GROUP = 0.5;
const SPIKE_DOFS: readonly Dof[] = DOFS.filter((dof) => /^(armRaise|armSwing|elbow|leg|knee)/.test(dof));
const SHAPE_POINTS = [LM.shoulderL, LM.shoulderR, LM.elbowL, LM.elbowR, LM.wristL, LM.wristR, LM.kneeL, LM.kneeR, LM.ankleL, LM.ankleR];

interface Shape {
  /** Every point relative to the middle of the hips, in torso lengths (across, up, depth). */
  points: Array<readonly [number, number, number]>;
  hip: readonly [number, number];
  torso: number;
}

function shapeOf(landmarks: readonly Landmark[], aspect: number): Shape | null {
  const hl = landmarks[LM.hipL];
  const hr = landmarks[LM.hipR];
  const sl = landmarks[LM.shoulderL];
  const sr = landmarks[LM.shoulderR];
  if (!hl || !hr || !sl || !sr) return null;
  const hip = [(hl.x + hr.x) / 2, (hl.y + hr.y) / 2] as const;
  const torso = Math.hypot(((sl.x + sr.x) / 2 - hip[0]) * aspect, (sl.y + sr.y) / 2 - hip[1]);
  if (torso < 1e-3) return null;
  return { hip, torso, points: landmarks.map((p) => [((p.x - hip[0]) * aspect) / torso, (p.y - hip[1]) / torso, (p.z * aspect) / torso] as const) };
}

function shapeDistance(a: Shape, b: Shape): number {
  let sum = 0;
  for (const index of SHAPE_POINTS) sum += Math.hypot(a.points[index]![0] - b.points[index]![0], a.points[index]![1] - b.points[index]![1]);
  return sum / SHAPE_POINTS.length;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((x, y) => x - y);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/**
 * D-106 — the dancers near the followed one who are doing the same move: the largest group whose
 * body shapes agree, found around the shape that agrees with the most others. Returns their
 * indexes (empty when fewer than three agree), and whether the followed dancer is one of them.
 */
export function agreeingDancers(dancers: readonly Dancer[], followed: number, aspect: number): { members: number[]; withFollowed: boolean } {
  const near = dancers
    .map((dancer, index) => ({ index, distance: Math.abs(dancer.hip[0] - dancers[followed]!.hip[0]) }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, GROUP_SIZE)
    .filter(({ index }) => averageVisibility(dancers[index]!.landmarks) >= MIN_VISIBILITY)
    .map(({ index }) => index);
  const shapes = new Map<number, Shape>();
  for (const index of near) {
    const shape = shapeOf(dancers[index]!.landmarks, aspect);
    if (shape) shapes.set(index, shape);
  }
  const ids = [...shapes.keys()];
  if (ids.length < 3) return { members: [], withFollowed: false };
  let best: number[] = [];
  for (const centre of ids) {
    const group = ids.filter((other) => shapeDistance(shapes.get(centre)!, shapes.get(other)!) <= AGREE_DISTANCE);
    if (group.length > best.length) best = group;
  }
  if (best.length < 3) return { members: [], withFollowed: false };
  return { members: best, withFollowed: best.includes(followed) };
}

/** The joints the agreeing dancers share (the middle reading of each point), placed where the followed dancer stands. */
function agreedLandmarks(dancers: readonly Dancer[], members: readonly number[], followed: Dancer, aspect: number): Landmark[] | null {
  const base = shapeOf(followed.landmarks, aspect);
  if (!base) return null;
  const shapes = members.map((index) => ({ shape: shapeOf(dancers[index]!.landmarks, aspect)!, landmarks: dancers[index]!.landmarks }));
  return followed.landmarks.map((point, k) => {
    const nx = median(shapes.map(({ shape }) => shape.points[k]![0]));
    const ny = median(shapes.map(({ shape }) => shape.points[k]![1]));
    const nz = median(shapes.map(({ shape }) => shape.points[k]![2]));
    return {
      x: base.hip[0] + (nx * base.torso) / aspect,
      y: base.hip[1] + ny * base.torso,
      z: (nz * base.torso) / aspect,
      visibility: Math.max(point.visibility, median(shapes.map(({ landmarks }) => landmarks[k]?.visibility ?? 0))),
    };
  });
}

/**
 * Collects fitted poses at the video time they were seen. Frames arrive whenever the screen
 * capture delivers them; they are put on the fixed grid of LEARNED_FPS.
 */
export class DanceRecorder {
  private readonly tracker: CentreTracker;
  /**
   * D-119 — whether each foot of the followed dancer was seen in the last frame (heel and toe both
   * clear), for the live preview: the operator sees at once whether the feet are read. Null: nobody.
   */
  feet: FeetSeen | null = null;
  /** D-123: the body points of the dancer whose pose was kept in the last frame (null: none), to find their hands and face. */
  followed: readonly Landmark[] | null = null;
  private readonly frames = new Map<number, Pose>();
  /** D-123: what was seen of each part, the hands and the face, on the same grid as the frames. */
  private readonly seenParts = new Map<number, number[]>();
  /** D-214: where the followed dancer's joints were seen, and how the camera's view is turned from the dancer's own facing, on the same grid. */
  private readonly sights = new Map<number, { observed: Observed; turned: number }>();
  private readonly hands = { L: new Map<number, number[]>(), R: new Map<number, number[]>() };
  private readonly faces = new Map<number, number[]>();
  /** D-123: the hands / the face were looked for (their figures are kept even when nothing could be read). */
  private triedHands = false;
  private triedFace = false;
  /** D-124: joints checked by the second reading, and those both models agreed on. */
  private secondChecked = 0;
  private secondAgreed = 0;
  /** D-155: until when (video time) the second reading's "it is elsewhere" holds for each elbow and wrist. */
  private readonly disputedUntil = new Map<number, number>();
  private last: Pose | null = null;
  private hipStart: number | null = null;
  private seen = 0;
  private unclear = 0;
  /** Depth of each point, smoothed over the frames of the same dancer (D-105). */
  private depth: number[] | null = null;
  /** D-106: video time of the last frame kept; frames dropped as misreadings; how many in a row; frames read from several dancers. */
  private lastSec: number | null = null;
  private dropped = 0;
  /** D-123: video time of the first of the readings rejected in a row (null: the last was kept). */
  private rejectedSince: number | null = null;
  private grouped = 0;
  /** D-109: camera cuts; pictures until this video time are not read (the cut may blend two shots); the facing and the place go on from before the cut. */
  private cuts = 0;
  private settleUntil = Number.NEGATIVE_INFINITY;
  private rebase = false;
  private turnOffset = 0;
  private rootBase = 0;
  /** D-160: the operator picked whom to follow. */
  private picked = false;
  /** D-218: people seen at once in a group, and how often another one of them had to be followed. */
  private crowd = 0;
  private others = 0;
  /** D-237: `mixed`, and what the reader had counted last (it starts again when a stopped scan goes on). */
  private mixed = 0;
  private counted = 0;
  /** D-173: where the dancer's feet and hips were, on the same grid, to find the jumps; the shot counts on at a cut or a change of dancer. */
  private readonly levels = new Map<number, BodyLevel>();
  private shot = 0;
  private camera = 0;

  /** `alone` (D-240): one person dances in the video, as the look before the scan saw. */
  constructor(private readonly alone = false) {
    this.tracker = new CentreTracker(alone);
  }

  /** D-173: how far the background has moved down so far (CameraTilt), before the frame is added. */
  noteCamera(moved: number): void {
    this.camera = moved;
  }

  /**
   * One analysed frame: every person found in it, at a time of the video. `cut`: the camera cut
   * to another angle at this frame (D-109, see CutDetector). `person`: whom to read (D-160, see
   * PersonFollower; -1 nobody) instead of the centre. Returns the pose used (for a live preview).
   */
  add(videoSec: number, people: ReadonlyArray<readonly Landmark[]>, aspect: number, cut = false, person?: number): Pose | null {
    this.followed = null;
    if (person !== undefined) this.picked = true;
    if (!(videoSec >= 0) || videoSec > LEARNED_LIMITS.maxSeconds) return null;
    if (cut) {
      // D-178: before the dancer was seen it is the video starting (a black screen, a title), not another camera.
      if (this.last !== null) this.cuts += 1;
      this.shot += 1;
      this.tracker.cut();
      this.depth = null;
      this.lastSec = null;
      this.settleUntil = videoSec + CUT_SETTLE_SEC;
      // The dancer did not turn or move because the camera did: what follows continues from before.
      this.rebase = this.last !== null;
      this.hipStart = null;
      this.rootBase = this.last?.rootX ?? 0;
    }
    if (videoSec < this.settleUntil) {
      this.feet = null;
      return null;
    }
    const dancers = dancersOf(people);
    const switches = this.tracker.switches;
    const index = person === undefined ? this.tracker.pick(dancers) : dancers.findIndex((dancer) => dancer.landmarks[LM.hipL] === people[person]?.[LM.hipL]);
    if (index < 0) {
      this.depth = null;
      this.feet = null;
      return null;
    }
    const dancer = dancers[index]!;
    this.feet = feetSeen(dancer.landmarks);
    // A new dancer: their depth starts afresh, and their first pose is not held against the last one.
    if (this.tracker.switches !== switches) {
      this.depth = null;
      this.lastSec = null;
      this.disputedUntil.clear();
      this.shot += 1;
    }
    const level = bodyLevel(dancer.landmarks, aspect, this.camera, this.shot);
    if (level) this.levels.set(Math.round(videoSec * LEARNED_FPS), level);
    this.holdDisputes(dancer.landmarks, videoSec);
    // D-106: several dancers doing the same move as the followed one: their shared reading is
    // surer than one person's (an arm hidden or misread in one of them is outvoted).
    const group = agreeingDancers(dancers, index, aspect);
    const agreed = group.members.length >= 3 ? agreedLandmarks(dancers, group.members, dancer, aspect) : null;
    const own = this.fit(dancer, group.withFollowed && agreed ? agreed : dancer.landmarks, aspect);
    // Also of a reading that is dropped below: what is put in its place may be wrong.
    const observed = observe(dancer.landmarks, aspect);
    if (observed) this.sights.set(Math.round(videoSec * LEARNED_FPS), { observed, turned: this.turnOffset });
    const ownSteady = own !== null && this.steady(own, videoSec);
    // A change the followed dancer keeps up is real (a part of their own, or a big move): accept it.
    this.rejectedSince = ownSteady ? null : (this.rejectedSince ?? videoSec);
    // Others showing the same move as before: a misreading of the centre is likelier, so wait longer.
    const needed = agreed && !group.withFollowed ? SPIKE_SEC_WITH_GROUP : SPIKE_SEC;
    const lasting = this.rejectedSince !== null && videoSec - this.rejectedSince >= needed - 1e-6 && own !== null && averageVisibility(dancer.landmarks) >= MIN_VISIBILITY;
    let pose = ownSteady || lasting ? own : null;
    let used = group.withFollowed && agreed ? 'group' : 'own';
    // The followed dancer was misread while the others agree: use the others for this frame (not when one person was picked: their moves are wanted).
    if (!pose && !this.picked && agreed && !group.withFollowed) {
      const others = this.fit(dancer, agreed, aspect);
      if (others && this.steady(others, videoSec)) {
        pose = others;
        used = 'group';
      }
    }
    if (!pose) {
      this.dropped += 1;
      return null;
    }
    if (lasting) this.rejectedSince = null;
    if (used === 'group') this.grouped += 1;
    this.last = pose;
    this.lastSec = videoSec;
    const slot = Math.round(videoSec * LEARNED_FPS);
    this.frames.set(slot, pose);
    this.seenParts.set(slot, partsSeen(dancer.landmarks));
    this.followed = dancer.landmarks;
    this.seen += 1;
    if (averageVisibility(dancer.landmarks) < 0.7) this.unclear += 1;
    return pose;
  }

  /** D-218: one of a group is followed; `changes`: how often it became another one; `doubts` (D-237): how often it may have. */
  noteCrowd(people: number, changes: number, doubts: number): void {
    this.crowd = people;
    const count = changes + doubts;
    this.mixed += count >= this.counted ? count - this.counted : count;
    this.counted = count;
    if (changes > this.others) this.restart();
    this.others = Math.max(this.others, changes);
  }

  /** D-160: the operator pressed a person: nothing of their pose is held against what was read before. */
  restart(): void {
    this.shot += 1;
    this.depth = null;
    this.lastSec = null;
    this.rejectedSince = null;
    this.disputedUntil.clear();
  }

  /** D-160: another person was followed by mistake from this video time on: those frames go. */
  dropFrom(videoSec: number): void {
    const from = Math.round(videoSec * LEARNED_FPS);
    for (const map of [this.frames, this.seenParts, this.hands.L, this.hands.R, this.faces, this.levels, this.sights]) {
      for (const slot of [...map.keys()]) {
        if (slot < from) continue;
        map.delete(slot);
        if (map === this.frames) this.seen -= 1;
      }
    }
    this.unclear = Math.min(this.unclear, this.seen);
    this.grouped = Math.min(this.grouped, this.seen);
    this.restart();
  }

  /** D-155: a wrist (D-214: or an elbow) the second reading saw elsewhere is not guessed in the frames it does not look at either. */
  private holdDisputes(landmarks: Landmark[], videoSec: number): void {
    for (const index of HIDDEN_POINTS) {
      const point = landmarks[index];
      if (!point) continue;
      if (point.disputed === true) this.disputedUntil.set(index, videoSec + DISPUTE_SEC);
      else if (point.disputed === false) this.disputedUntil.delete(index);
      else if (videoSec < (this.disputedUntil.get(index) ?? 0)) landmarks[index] = { ...point, disputed: true };
    }
  }

  /** The pose of these points (smoothed depth, continuing from the last frame), moved across the stage as the dancer is. */
  private fit(dancer: Dancer, landmarks: readonly Landmark[], aspect: number): Pose | null {
    // The depth of a point is the least sure reading: smoothed over time.
    const before = this.depth;
    const depth = landmarks.map((point, k) => (before && before[k] !== undefined ? before[k]! * (1 - DEPTH_SMOOTHING) + point.z * DEPTH_SMOOTHING : point.z));
    // The fit works in the camera's view; the facing kept is the dancer's own (D-109: across cuts).
    const start = this.last ? { ...this.last, turn: wrapAngle(this.last.turn - this.turnOffset) } : undefined;
    const raw = fitPose(
      landmarks.map((point, k) => ({ ...point, z: depth[k]! })),
      { start, aspect, continuous: true },
    );
    if (!raw) return null;
    this.depth = depth;
    if (this.rebase && this.last) {
      this.turnOffset = wrapAngle(this.last.turn - raw.turn);
      this.rebase = false;
    }
    const fitted = { ...raw, turn: wrapAngle(raw.turn + this.turnOffset) };
    // Moving across the stage: measured from the hips' place in the picture, in body heights.
    const torso = Math.hypot(
      (dancer.landmarks[LM.shoulderL]!.x + dancer.landmarks[LM.shoulderR]!.x) / 2 - dancer.hip[0],
      (dancer.landmarks[LM.shoulderL]!.y + dancer.landmarks[LM.shoulderR]!.y) / 2 - dancer.hip[1],
    );
    if (this.hipStart === null) this.hipStart = dancer.hip[0];
    const heights = torso > 1e-3 ? ((dancer.hip[0] - this.hipStart) * aspect * rigTorsoLength()) / (torso * aspect) : 0;
    return { ...fitted, rootX: clampDof('rootX', this.rootBase + heights) };
  }

  /** D-106: false for a pose that jumps further than a dancer can move since the last frame kept. */
  private steady(pose: Pose, videoSec: number): boolean {
    // Long after the last frame kept (nobody seen for a while), anything may have happened.
    if (!this.last || this.lastSec === null || videoSec - this.lastSec > SPIKE_GAP_SEC) return true;
    // The same limit across a frame or two that were dropped: a misreading often lasts more than one frame.
    for (const dof of SPIKE_DOFS) if (Math.abs(pose[dof] - this.last[dof]) > SPIKE_DEGREES) return false;
    return true;
  }

  /** D-214: for each stretch, the tenths of a second in which each limb of the moves is elsewhere than it was seen. */
  private offTenths(frames: ReadonlyArray<Pose | null>, first: number): number[][] {
    const per = OFF_STRETCH_SEC * LEARNED_FPS;
    return Array.from({ length: Math.ceil(frames.length / per) }, (_, stretch) => {
      const end = Math.min(frames.length, (stretch + 1) * per);
      const seen = LIMB_BONES.map(() => 0);
      const off = LIMB_BONES.map(() => 0);
      for (let i = stretch * per; i < end; i += 1) {
        const pose = frames[i];
        const sight = this.sights.get(first + i);
        if (!pose || !sight) continue;
        limbsOff({ ...pose, turn: wrapAngle(pose.turn - sight.turned) }, sight.observed).forEach((wrong, limb) => {
          if (wrong === null) return;
          seen[limb]! += 1;
          if (wrong) off[limb]! += 1;
        });
      }
      // Not every frame of the video is read on a slow laptop: the share of those that were, of the time.
      return off.map((count, limb) => (seen[limb] ? Math.round((count / seen[limb]!) * ((end - stretch * per) / LEARNED_FPS) * 10) : 0));
    });
  }

  get frameCount(): number {
    return this.seen;
  }

  /** D-124: a frame's joints checked against the second reading (refineWithSecond). */
  noteSecond(checked: number, agreed: number): void {
    if (!(checked > 0)) return;
    this.secondChecked += checked;
    this.secondAgreed += Math.min(agreed, checked);
  }

  /** D-123: the fingers of one of the followed dancer's hands read at a time of the video (HAND_VALUES; null: tried, not read). */
  addHand(videoSec: number, side: 'L' | 'R', shape: readonly number[] | null): void {
    this.triedHands = true;
    if (!shape || shape.length !== HAND_VALUES.length || !(videoSec >= 0)) return;
    this.hands[side].set(Math.round(videoSec * LEARNED_FPS), [...shape]);
  }

  /** D-123: the followed dancer's facial expression read at a time of the video (FACE_VALUES; null: tried, not read). */
  addFace(videoSec: number, shape: readonly number[] | null): void {
    this.triedFace = true;
    if (!shape || shape.length !== FACE_VALUES.length || !(videoSec >= 0)) return;
    this.faces.set(Math.round(videoSec * LEARNED_FPS), [...shape]);
  }

  finish(sourceVideoId: string): LearnedDance | null {
    if (this.frames.size === 0) return null;
    const keys = [...this.frames.keys()].sort((a, b) => a - b);
    const first = keys[0]!;
    const lastKey = keys[keys.length - 1]!;
    const frames: Array<Pose | null> = [];
    for (let k = first; k <= lastKey; k += 1) frames.push(this.frames.get(k) ?? null);
    const minutes = Math.max(frames.length / LEARNED_FPS / 60, 1 / 6);
    const quality: LearnedQuality = {
      jitter: Math.round(jitterOf(frames, qualityStep(LEARNED_FPS)) * 10) / 10,
      switchesPerMin: Math.round(((this.tracker.switches + this.others) / minutes) * 10) / 10,
      unclear: Math.round((this.unclear / Math.max(1, this.seen)) * 1000) / 1000,
      grouped: Math.round((this.grouped / Math.max(1, this.seen)) * 1000) / 1000,
      dropped: Math.round((this.dropped / Math.max(1, this.seen + this.dropped)) * 1000) / 1000,
      cutsPerMin: Math.round((this.cuts / minutes) * 10) / 10,
      reader: LEARNED_READER,
      ...(this.picked ? { picked: 1 } : {}),
      ...(this.alone ? { alone: 1 } : {}),
      ...(this.crowd > 0 ? { crowd: this.crowd, mixed: this.mixed } : {}),
    };
    // D-124: a limb seen unsurely in a frame takes its angles from the surely seen frames around it.
    const seenRaw: Array<number[] | null> = [];
    for (let k = first; k <= lastKey; k += 1) seenRaw.push(this.seenParts.get(k) ?? null);
    const repaired = repairUnsure(frames, seenRaw, LEARNED_FPS);
    if (this.seen > 0) quality.repaired = Math.round((repaired.repaired / this.seen) * 1000) / 1000;
    if (this.secondChecked > 0) quality.second = Math.round((this.secondAgreed / this.secondChecked) * 1000) / 1000;
    const raw: LearnedDance = { version: 1, fps: LEARNED_FPS, startSec: first / LEARNED_FPS, frames: fillGaps(repaired.frames, LEARNED_FPS), sourceVideoId, quality };
    const clean = smoothLearned(cleanLearned(raw));
    // D-173: put in after the smoothing, which would flatten a jump of half a second.
    const levels = Array.from({ length: lastKey - first + 1 }, (_, i) => this.levels.get(first + i) ?? null);
    const jumps = findJumps(levels, LEARNED_FPS, rigTorsoLength());
    quality.jumps = jumps.length;
    const out = clean.frames.map((pose, i) => (pose ? roundPose({ ...pose, rootY: clampDof('rootY', jumpHeight(jumps, i)) }) : null));
    // D-123: the details on the same grid, made steadier (the hands and the face are read every other
    // frame, so a gap of a few frames is filled), and kept only where the body is.
    const track = (map: Map<number, number[]>, gapSec: number) => {
      if (map.size === 0) return undefined;
      const values: Array<number[] | null> = [];
      for (let k = first; k <= lastKey; k += 1) values.push(map.get(k) ?? null);
      return smoothDetail(values, Math.round(0.2 * LEARNED_FPS) | 1, Math.round(gapSec * LEARNED_FPS)).map((v, i) => (out[i] ? v : null));
    };
    const seen = track(this.seenParts, 1);
    const handL = track(this.hands.L, 0.25);
    const handR = track(this.hands.R, 0.25);
    const face = track(this.faces, 0.25);
    const detailQuality: LearnedQuality = {
      ...quality,
      ...(this.triedHands ? { hands: Math.round(detailShare(out, handL, handR) * 1000) / 1000 } : {}),
      ...(this.triedFace ? { face: Math.round(detailShare(out, face) * 1000) / 1000 } : {}),
    };
    return {
      ...clean,
      frames: out,
      quality: detailQuality,
      off: this.offTenths(out, first),
      ...(seen ? { seen } : {}),
      ...(handL ? { handL } : {}),
      ...(handR ? { handR } : {}),
      ...(face ? { face } : {}),
    };
  }
}

const BODY_POINTS = [LM.shoulderL, LM.shoulderR, LM.elbowL, LM.elbowR, LM.wristL, LM.wristR, LM.hipL, LM.hipR, LM.kneeL, LM.kneeR, LM.ankleL, LM.ankleR];

function averageVisibility(landmarks: readonly Landmark[]): number {
  let sum = 0;
  for (const index of BODY_POINTS) sum += landmarks[index]?.visibility ?? 0;
  return sum / BODY_POINTS.length;
}

const LIMB_DOFS: readonly Dof[] = DOFS.filter((dof) => /^(arm|elbow|leg|knee)/.test(dof));

/**
 * Average back-and-forth of the arms and legs: half the second difference between neighbouring
 * frames, in degrees. D-123: `step` looks at every so many frames (qualityStep), so the figure
 * means the same at 30 frames a second as at 10.
 */
export function jitterOf(frames: ReadonlyArray<Pose | null>, step = 1): number {
  let sum = 0;
  let n = 0;
  for (let i = step; i < frames.length - step; i += step) {
    const a = frames[i - step];
    const b = frames[i];
    const c = frames[i + step];
    if (!a || !b || !c) continue;
    let frame = 0;
    for (const dof of LIMB_DOFS) frame += Math.abs(a[dof] - 2 * b[dof] + c[dof]) / 2;
    sum += frame / LIMB_DOFS.length;
    n += 1;
  }
  return n ? sum / n : 0;
}

/** D-109: after a camera cut, pictures are not read for this long (a dissolve or a blur may mix the two shots). */
const CUT_SETTLE_SEC = 0.2;

/**
 * D-109 — the shaking left after cleaning is smoothed with the One Euro filter (forwards and
 * backwards, so without delay), within each stretch where the dancer was seen. Done once, when
 * the moves are stored: what was learned before D-109 is not smoothed again.
 */
export function smoothLearned(dance: LearnedDance): LearnedDance {
  const frames = [...dance.frames];
  let i = 0;
  while (i < frames.length) {
    if (!frames[i]) {
      i += 1;
      continue;
    }
    let end = i;
    while (end + 1 < frames.length && frames[end + 1]) end += 1;
    const stretch = frames.slice(i, end + 1) as Pose[];
    const smoothed = stretch.map(() => ({}) as Record<Dof, number>);
    for (const dof of DOFS) {
      let values = stretch.map((pose) => pose[dof]);
      // The facing goes on round (no jump from 179° to -179°) while it is smoothed.
      if (dof === 'turn') values = values.reduce<number[]>((out, value) => [...out, out.length ? out[out.length - 1]! + wrapAngle(value - out[out.length - 1]!) : value], []);
      const filtered = oneEuroBoth(values, dance.fps);
      filtered.forEach((value, k) => {
        smoothed[k]![dof] = dof === 'turn' ? wrapAngle(value) : clampDof(dof, value);
      });
    }
    smoothed.forEach((pose, k) => {
      frames[i + k] = pose as Pose;
    });
    i = end + 1;
  }
  return { ...dance, frames };
}

/**
 * The clean-up window (D-123: in frames of the dance's own rate, an odd number of at least three).
 * D-151: 0.17 s, five frames at 30 a second. It was 0.5 s, which takes a move away as soon as it
 * goes there and back within a second: an arm waving twice a second stood still. Longer
 * misreadings are caught where they are read (SPIKE_DEGREES) and where a part was seen unsurely
 * (repairUnsure).
 */
const CLEAN_WINDOW_SEC = 0.17;

/**
 * D-105 — clean learned motion, once, before it is stored (D-151: no longer again before it is
 * danced): the turn is made continuous (no jump from 179° to -179°, no flip to the back for a
 * frame or two), and every value is the median of the moment around it (CLEAN_WINDOW_SEC), so a
 * reading that differs from its neighbours for a frame or two is dropped and the motion of the
 * frames beside it is kept.
 */
export function cleanLearned(dance: LearnedDance): LearnedDance {
  const frames = dance.frames;
  // Continuous turn: each value the one nearest the previous frame's.
  const turns: Array<number | null> = [];
  let previous: number | null = null;
  for (const pose of frames) {
    if (!pose) {
      turns.push(null);
      continue;
    }
    const value: number = previous === null ? wrapAngle(pose.turn) : previous + wrapAngle(pose.turn - previous);
    turns.push(value);
    previous = value;
  }
  const half = Math.max(1, Math.floor((Math.round(CLEAN_WINDOW_SEC * dance.fps) | 1) / 2));
  const out = frames.map((pose, i) => {
    if (!pose) return null;
    const next = {} as Record<Dof, number>;
    for (const dof of DOFS) {
      const values: number[] = [];
      for (let k = Math.max(0, i - half); k <= Math.min(frames.length - 1, i + half); k += 1) {
        const other = frames[k];
        if (other) values.push(dof === 'turn' ? turns[k]! : other[dof]);
      }
      values.sort((a, b) => a - b);
      const median = values.length % 2 ? values[(values.length - 1) / 2]! : (values[values.length / 2 - 1]! + values[values.length / 2]!) / 2;
      next[dof] = dof === 'turn' ? wrapAngle(median) : clampDof(dof, median);
    }
    return next as Pose;
  });
  return { ...dance, frames: out };
}

/** D-124: the angles of each part (PART_NAMES order) that a frame seen unsurely takes from its neighbours. */
const PART_DOFS: ReadonlyArray<readonly Dof[]> = [
  ['armRaiseL', 'armSwingL', 'armTwistL', 'elbowL', 'wristBendL', 'wristSideL'],
  ['armRaiseR', 'armSwingR', 'armTwistR', 'elbowR', 'wristBendR', 'wristSideR'],
  ['legLiftL', 'legSpreadL', 'legTwistL', 'kneeL', 'footTurnL', 'footPointL'],
  ['legLiftR', 'legSpreadR', 'legTwistR', 'kneeR', 'footTurnR', 'footPointR'],
  ['headTurn', 'headNod', 'headTilt'],
];
/** D-124: a part seen less than this (0 – 100) in a frame is unsure ... */
export const UNSURE_SEEN = 50;
/** ... and is taken from frames where it was seen at least this well, ... */
export const SURE_SEEN = 70;
/** ... on both sides, each at most this far away (seconds). Farther, the frame's own reading stays. */
export const REPAIR_REACH_SEC = 0.5;

/**
 * D-124 — the estimator guesses a joint it cannot see (an arm behind the body, a foot out of the
 * picture) and says so in its visibility. Where a part was seen unsurely (UNSURE_SEEN) and the
 * same part was seen surely (SURE_SEEN) shortly before and after, its angles are blended from
 * those frames instead of the guess. Only that part's angles change; the rest of the pose stays.
 * `repaired`: how many frames had at least one part replaced.
 */
export function repairUnsure(frames: ReadonlyArray<Pose | null>, seen: ReadonlyArray<readonly number[] | null>, fps: number): { frames: Array<Pose | null>; repaired: number } {
  const out = [...frames];
  const reach = Math.max(1, Math.round(REPAIR_REACH_SEC * fps));
  const changed = new Set<number>();
  PART_DOFS.forEach((dofs, part) => {
    const sure = (k: number) => Boolean(frames[k]) && (seen[k]?.[part] ?? 0) >= SURE_SEEN;
    for (let i = 0; i < frames.length; i += 1) {
      const pose = frames[i];
      const value = seen[i]?.[part];
      if (!pose || value === undefined || value >= UNSURE_SEEN) continue;
      let before = -1;
      for (let k = i - 1; k >= Math.max(0, i - reach); k -= 1) if (sure(k)) { before = k; break; }
      let after = -1;
      for (let k = i + 1; k <= Math.min(frames.length - 1, i + reach); k += 1) if (sure(k)) { after = k; break; }
      // Both within reach, and the whole blend no longer than that either (a quick move is not drawn as a straight line).
      if (before < 0 || after < 0 || after - before > reach) continue;
      const a = frames[before]!;
      const b = frames[after]!;
      const t = (i - before) / (after - before);
      const next = { ...(out[i] ?? pose) } as Record<Dof, number>;
      for (const dof of dofs) next[dof] = a[dof] + (b[dof] - a[dof]) * t;
      out[i] = next as Pose;
      changed.add(i);
    }
  });
  return { frames: out, repaired: changed.size };
}

/** Short gaps (a dancer hidden for under a second) are filled by blending the poses on both sides. */
function fillGaps(frames: Array<Pose | null>, fps: number): Array<Pose | null> {
  const out = [...frames];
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
    if (before && after && j - i <= fps) {
      for (let k = i; k < j; k += 1) out[k] = blend(before, after, (k - i + 1) / (j - i + 1));
    }
    i = j;
  }
  return out;
}

function blend(a: Pose, b: Pose, t: number): Pose {
  const out = {} as Record<Dof, number>;
  for (const dof of DOFS) out[dof] = a[dof] + (b[dof] - a[dof]) * t;
  return out;
}

function roundPose(pose: Pose): Pose {
  const out = {} as Record<Dof, number>;
  for (const dof of DOFS) out[dof] = dof.startsWith('root') ? Math.round(pose[dof] * 1000) / 1000 : Math.round(pose[dof]);
  return out;
}

// ---- Storing and reading ---------------------------------------------------------------------

/** Compact form for storage: each frame is the joint values in the order of DOFS (null = nobody seen). */
export interface StoredLearnedDance {
  version: 1;
  fps: number;
  startSec: number;
  sourceVideoId: string;
  dofs: readonly string[];
  frames: Array<number[] | null>;
  /** D-151: how the head was read. Absent: the nose was taken for the middle of the head (levelHead). */
  head?: 'face';
  quality?: LearnedQuality;
  /** D-123: the details, one list per frame (see LearnedDance). */
  seen?: Array<number[] | null>;
  off?: number[][];
  handL?: Array<number[] | null>;
  handR?: Array<number[] | null>;
  face?: Array<number[] | null>;
}

export function encodeLearned(dance: LearnedDance): StoredLearnedDance {
  return {
    version: 1,
    fps: dance.fps,
    startSec: dance.startSec,
    sourceVideoId: dance.sourceVideoId,
    dofs: DOFS,
    head: 'face',
    frames: dance.frames.map((pose) => (pose ? DOFS.map((dof) => pose[dof]) : null)),
    ...(dance.quality ? { quality: dance.quality } : {}),
    ...(dance.seen ? { seen: dance.seen } : {}),
    ...(dance.off ? { off: dance.off } : {}),
    ...(dance.handL ? { handL: dance.handL } : {}),
    ...(dance.handR ? { handR: dance.handR } : {}),
    ...(dance.face ? { face: dance.face } : {}),
  };
}

/** Reads stored quality figures; undefined when absent or not well formed. */
export function readLearnedQuality(raw: unknown): LearnedQuality | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const q = raw as Record<string, unknown>;
  const number = (value: unknown, max: number) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(value, max) : null);
  const jitter = number(q.jitter, 180);
  const switchesPerMin = number(q.switchesPerMin, 600);
  const unclear = number(q.unclear, 1);
  if (jitter === null || switchesPerMin === null || unclear === null) return undefined;
  const grouped = number(q.grouped, 1);
  const dropped = number(q.dropped, 1);
  const cutsPerMin = number(q.cutsPerMin, 600);
  const hands = number(q.hands, 1);
  const repaired = number(q.repaired, 1);
  const second = number(q.second, 1);
  const face = number(q.face, 1);
  const checks = readScanChecks(q.checks);
  const reader = number(q.reader, 1000);
  const picked = number(q.picked, 1);
  const alone = number(q.alone, 1);
  const crowd = number(q.crowd, 100);
  const mixed = number(q.mixed, 100_000);
  const jumps = number(q.jumps, 100_000);
  const best = number(q.best, 100);
  return {
    jitter,
    switchesPerMin,
    unclear,
    ...(grouped === null ? {} : { grouped }),
    ...(dropped === null ? {} : { dropped }),
    ...(cutsPerMin === null ? {} : { cutsPerMin }),
    ...(hands === null ? {} : { hands }),
    ...(repaired === null ? {} : { repaired }),
    ...(second === null ? {} : { second }),
    ...(face === null ? {} : { face }),
    ...(checks ? { checks } : {}),
    ...(reader === null ? {} : { reader }),
    ...(picked ? { picked } : {}),
    ...(alone ? { alone } : {}),
    ...(crowd ? { crowd } : {}),
    ...(crowd && mixed !== null ? { mixed } : {}),
    ...(jumps === null ? {} : { jumps }),
    ...(best === null ? {} : { best }),
  };
}

/**
 * D-151 — a pose learned while the nose was taken for the middle of the head, which made everyone
 * look down by some 45°: what the picture showed is worked back and read again with the nose in
 * its place. Where the head was turned was never read (the ears were not looked at), so a nose
 * beside the neck is shared between a turn and a tilt. Only a new scan reads the head itself.
 */
export function levelHead(pose: Pose): Pose {
  const { frames } = solvePose(pose);
  const degrees = 180 / Math.PI;
  const unit = (value: number) => Math.max(-1, Math.min(1, value));
  const [, up, forward] = FACE.nose;
  const reach = Math.hypot(up, forward);
  // How high the point taken for the middle of the head stood above the neck gives the nod.
  const down = Math.acos(unit((DEFAULT_PROPORTIONS.head * frames.head[4]) / reach)) - Math.atan2(forward, up);
  // How far beside the neck it was, seen from the chest.
  const beside = DEFAULT_PROPORTIONS.head * (frames.chest[0] * frames.head[1] + frames.chest[3] * frames.head[4] + frames.chest[6] * frames.head[7]);
  return {
    ...pose,
    headNod: clampDof('headNod', down * degrees - pose.bend),
    headTurn: clampDof('headTurn', Math.asin(unit(beside / 2 / forward)) * degrees),
    headTilt: clampDof('headTilt', Math.asin(unit(beside / 2 / up)) * degrees),
  };
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** Reads stored (or uploaded) learned choreography; null when it is not well formed. Values are clamped to the rig's limits. */
export function decodeLearned(raw: unknown): LearnedDance | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<StoredLearnedDance>;
  if (r.version !== 1 || typeof r.fps !== 'number' || !LEARNED_FPS_READ.includes(r.fps)) return null;
  const fps = r.fps;
  if (typeof r.startSec !== 'number' || !(r.startSec >= 0) || r.startSec > LEARNED_LIMITS.maxSeconds) return null;
  if (typeof r.sourceVideoId !== 'string' || !VIDEO_ID.test(r.sourceVideoId)) return null;
  // The values are named, so data stored before the rig gained a value (the wrists, D-101) still
  // reads: what it does not name stays as in the stance.
  if (!Array.isArray(r.dofs) || r.dofs.length === 0 || r.dofs.length > DOFS.length || !r.dofs.every((dof) => isDof(dof)) || new Set(r.dofs).size !== r.dofs.length) return null;
  const names = r.dofs as Dof[];
  if (!Array.isArray(r.frames) || r.frames.length === 0 || r.frames.length > LEARNED_LIMITS.maxSeconds * fps) return null;
  const frames: Array<Pose | null> = [];
  for (const frame of r.frames) {
    if (frame === null) {
      frames.push(null);
      continue;
    }
    if (!Array.isArray(frame) || frame.length !== names.length) return null;
    const pose = { ...STANCE } as Record<Dof, number>;
    for (let i = 0; i < names.length; i += 1) {
      const value = frame[i];
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      pose[names[i]!] = clampDof(names[i]!, value);
    }
    frames.push(r.head === 'face' ? pose : levelHead(pose));
  }
  const quality = readLearnedQuality(r.quality);
  // D-123: a detail track that is not well formed is left out (the moves still read).
  const seen = r.seen === undefined ? null : readDetailTrack(r.seen, frames.length, PART_NAMES.length);
  const off = r.off === undefined ? null : readDetailTrack(r.off, Math.ceil(frames.length / (OFF_STRETCH_SEC * fps)), LIMB_BONES.length);
  const handL = r.handL === undefined ? null : readDetailTrack(r.handL, frames.length, HAND_VALUES.length);
  const handR = r.handR === undefined ? null : readDetailTrack(r.handR, frames.length, HAND_VALUES.length);
  const face = r.face === undefined ? null : readDetailTrack(r.face, frames.length, FACE_VALUES.length);
  return {
    version: 1,
    fps,
    startSec: r.startSec,
    sourceVideoId: r.sourceVideoId,
    frames,
    ...(quality ? { quality } : {}),
    ...(seen ? { seen } : {}),
    ...(off ? { off: off.map((row) => row ?? LIMB_BONES.map(() => 0)) } : {}),
    ...(handL ? { handL } : {}),
    ...(handR ? { handR } : {}),
    ...(face ? { face } : {}),
  };
}

// ---- Playing it back ----------------------------------------------------------------------------

/**
 * The coach's pose at a time of the video: the learned moves as they are (D-151: the easier
 * versions, which left out the legs and the turns, are gone). Null before the first and after the
 * last learned frame, and where nobody was seen.
 */
export function learnedPose(dance: LearnedDance, videoSec: number): Pose | null {
  const at = (videoSec - dance.startSec) * dance.fps;
  if (!(at >= 0) || at > dance.frames.length - 1) return null;
  const i = Math.floor(at);
  const t = at - i;
  const a = dance.frames[i];
  const b = dance.frames[Math.min(dance.frames.length - 1, i + 1)] ?? a;
  if (!a || !b) return null;
  const pose = {} as Record<Dof, number>;
  // From 179° to -179° is a step of 2°, not once round.
  for (const dof of DOFS) pose[dof] = dof === 'turn' ? wrapAngle(a.turn + wrapAngle(b.turn - a.turn) * t) : clampDof(dof, a[dof] + (b[dof] - a[dof]) * t);
  return pose;
}

/** Share of frames in which the dancer was seen (for the operator: how good the learning went). */
export function learnedCoverage(dance: LearnedDance): number {
  if (dance.frames.length === 0) return 0;
  return dance.frames.filter(Boolean).length / dance.frames.length;
}
