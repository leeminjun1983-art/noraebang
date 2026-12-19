import { BODY_PARTS, DOFS, DOF_LIMITS, DOF_PART, STANCE, blendPose, completePose, mirrorPose, type BodyPart, type Dof, type PartialPose, type Pose } from './rig';

/**
 * M12 — motion data: moves made of keyframes, and the track (a row of poses on the beats of a
 * song) that is built from a list of moves.
 *
 * How a pose is reached:
 *   smooth  the body travels during the whole time since the previous pose (sways, waves)
 *   hit     the previous pose is held, then the body moves quickly and arrives on the beat
 *   snap    the same, even later and faster (claps, punches)
 */
export const EASES = ['smooth', 'hit', 'snap'] as const;
export type Ease = (typeof EASES)[number];

export interface Keyframe {
  /** Beats from the start of the move (0 ≤ at < beats). */
  at: number;
  /** What differs from the dance stance. */
  pose: PartialPose;
  ease?: Ease;
}

/** 1 = arms and upper body, 2 = with steps, 3 = whole body with turns, jumps and off-beat accents. 0 = waiting. */
export type MoveLevel = 0 | 1 | 2 | 3;

export interface Move {
  id: string;
  /** Length in beats. */
  beats: number;
  level: MoveLevel;
  /** Moves of one family are the same idea at different levels of difficulty. */
  family: string;
  keyframes: readonly Keyframe[];
  /** Full turns the body has made when the move ends (the next move goes on from there). */
  netTurn?: number;
  /** How much the knees give on every beat (0 – 1). */
  groove?: number;
}

/** A pose at a beat of the song. */
export interface TrackPoint {
  beat: number;
  pose: Pose;
  ease: Ease;
}

export interface Track {
  points: readonly TrackPoint[];
  /** Length in beats. */
  beats: number;
  /** A looping track starts again after its last beat (basic practice); otherwise the last pose is held. */
  loop: boolean;
  /** Degrees the body has turned after one pass (a multiple of 360). */
  netTurn: number;
  /** Knee bounce per beat, as steps: [from beat, amount]. */
  groove: ReadonlyArray<readonly [beat: number, amount: number]>;
}

/** How long before the beat the body starts to move, in beats. */
const LEAD: Record<Ease, number> = { smooth: Number.POSITIVE_INFINITY, hit: 0.5, snap: 0.3 };

/** A move reference: the id, optionally followed by "@m" for the mirrored version (left ↔ right). */
export const MIRROR_SUFFIX = '@m';

export function parseMoveRef(ref: string): { id: string; mirrored: boolean } {
  return ref.endsWith(MIRROR_SUFFIX) ? { id: ref.slice(0, -MIRROR_SUFFIX.length), mirrored: true } : { id: ref, mirrored: false };
}

export interface PlacedMove {
  move: Move;
  mirrored: boolean;
  startBeat: number;
}

/**
 * Lay moves one after the other from `startBeat` on and return their poses. Turns add up: after
 * a move that spins the body once, the following moves continue from there instead of unwinding.
 */
export function buildTrack(placed: readonly PlacedMove[], options: { beats: number; loop: boolean }): Track {
  const points: TrackPoint[] = [];
  const groove: Array<readonly [number, number]> = [];
  let turnBase = 0;
  for (const { move, mirrored, startBeat } of placed) {
    const sign = mirrored ? -1 : 1;
    groove.push([startBeat, move.groove ?? 0.5]);
    for (const frame of [...move.keyframes].sort((a, b) => a.at - b.at)) {
      const local = completePose(frame.pose, STANCE);
      const pose = mirrored ? mirrorPose(local) : local;
      points.push({ beat: startBeat + frame.at, pose: { ...pose, turn: pose.turn + turnBase }, ease: frame.ease ?? 'hit' });
    }
    turnBase += sign * (move.netTurn ?? 0);
  }
  points.sort((a, b) => a.beat - b.beat);
  return { points, beats: options.beats, loop: options.loop, netTurn: turnBase, groove };
}

const smoothstep = (t: number): number => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, t)));

function shiftTurn(pose: Pose, degrees: number): Pose {
  return degrees === 0 ? pose : { ...pose, turn: pose.turn + degrees };
}

function grooveAt(track: Track, beat: number): number {
  let amount = 0;
  for (const [from, value] of track.groove) {
    if (from > beat) break;
    amount = value;
  }
  return amount;
}

/** The knees give a little on every beat, so that a held pose is still alive. */
function withGroove(pose: Pose, amount: number, beat: number): Pose {
  if (amount <= 0) return pose;
  const phase = beat - Math.floor(beat);
  // Lowest on the beat, up again in between.
  const dip = amount * (0.5 + 0.5 * Math.cos(2 * Math.PI * phase));
  const clampTo = (dof: Dof, value: number) => Math.min(DOF_LIMITS[dof][1], value);
  return {
    ...pose,
    kneeL: clampTo('kneeL', pose.kneeL + dip * 12),
    kneeR: clampTo('kneeR', pose.kneeR + dip * 12),
    legLiftL: clampTo('legLiftL', pose.legLiftL + dip * 6),
    legLiftR: clampTo('legLiftR', pose.legLiftR + dip * 6),
  };
}

/** The pose of a track at a beat (any real number; a looping track repeats). */
export function trackPose(track: Track, beat: number): Pose {
  const { points } = track;
  if (points.length === 0) return STANCE;
  let lap = 0;
  let local = beat;
  if (track.loop && track.beats > 0) {
    lap = Math.floor(beat / track.beats);
    local = beat - lap * track.beats;
  } else {
    local = Math.min(Math.max(beat, 0), track.beats);
  }
  const turned = lap * track.netTurn;

  // The last point at or before `local`.
  let low = 0;
  let high = points.length - 1;
  let index = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (points[mid]!.beat <= local) {
      index = mid;
      low = mid + 1;
    } else high = mid - 1;
  }

  let from: TrackPoint;
  let to: TrackPoint;
  if (index === -1) {
    // Before the first point: coming from the end of the previous lap (or simply waiting there).
    to = points[0]!;
    if (!track.loop) return withGroove(shiftTurn(to.pose, turned), grooveAt(track, local), beat);
    const last = points[points.length - 1]!;
    from = { ...last, beat: last.beat - track.beats, pose: shiftTurn(last.pose, -track.netTurn) };
  } else if (index === points.length - 1) {
    from = points[index]!;
    if (!track.loop) return withGroove(shiftTurn(from.pose, turned), grooveAt(track, local), beat);
    const first = points[0]!;
    to = { ...first, beat: first.beat + track.beats, pose: shiftTurn(first.pose, track.netTurn) };
  } else {
    from = points[index]!;
    to = points[index + 1]!;
  }

  const interval = to.beat - from.beat;
  const lead = Math.min(interval, LEAD[to.ease]);
  const progress = lead <= 0 ? 1 : (local - (to.beat - lead)) / lead;
  const pose = blendPose(from.pose, to.pose, smoothstep(progress));
  return withGroove(shiftTurn(pose, turned), grooveAt(track, local), beat);
}

// ---- How the coach performs a track -------------------------------------------------------------

/**
 * The joints that follow the body like a soft spring (overlapping action and follow-through): they
 * start a moment later, swing a little past a quick move and settle. Each group answers the target
 * with the response of a damped spring, sampled over the last beats (no state between frames).
 *   frequency  how quickly it follows, in radians per beat     damping  below 1 swings past
 */
const FOLLOW: ReadonlyArray<{ dofs: readonly Dof[]; frequency: number; damping: number; window: number }> = [
  { dofs: ['armRaiseL', 'armSwingL', 'armTwistL', 'armRaiseR', 'armSwingR', 'armTwistR'], frequency: 14, damping: 0.6, window: 0.6 },
  { dofs: ['elbowL', 'elbowR'], frequency: 11, damping: 0.55, window: 0.75 },
  { dofs: ['headTurn', 'headNod', 'headTilt'], frequency: 11, damping: 0.75, window: 0.6 },
];
const FOLLOW_SAMPLES = 16;

/** Sample delays and weights of a damped spring's impulse response (the weights add up to 1). */
const FOLLOW_KERNELS = FOLLOW.map(({ frequency, damping, window }) => {
  const step = window / FOLLOW_SAMPLES;
  const damped = frequency * Math.sqrt(1 - damping * damping);
  const taps = Array.from({ length: FOLLOW_SAMPLES }, (_, index) => {
    const delay = (index + 0.5) * step;
    return { delay, weight: Math.exp(-damping * frequency * delay) * Math.sin(damped * delay) };
  });
  const total = taps.reduce((sum, tap) => sum + tap.weight, 0);
  return taps.map((tap) => ({ delay: tap.delay, weight: tap.weight / total }));
});

/**
 * The pose the coach shows (D-093). It is the track pose performed the way a person dances it:
 *  - the arms, the forearms and the head follow the body like a soft spring: a moment later, a
 *    little past a quick move, then settling, instead of every joint starting and stopping together;
 *  - the weight shifts from foot to foot every two beats, with the hips, the chest and the head
 *    answering each other, and the shoulders and arms give with the knees on every beat;
 *  - a held pose keeps breathing, so the body is never frozen.
 * Only for showing: the score compares the camera with `trackPose`, so the target does not move.
 */
export function performPose(track: Track, beat: number): Pose {
  const base = trackPose(track, beat);
  const pose = { ...base } as Record<Dof, number>;
  FOLLOW.forEach(({ dofs }, group) => {
    const sum = Object.fromEntries(dofs.map((dof) => [dof, 0])) as Record<Dof, number>;
    for (const { delay, weight } of FOLLOW_KERNELS[group]!) {
      const earlier = trackPose(track, beat - delay);
      for (const dof of dofs) sum[dof] += weight * earlier[dof];
    }
    for (const dof of dofs) pose[dof] = sum[dof];
  });

  let local = beat;
  if (track.loop && track.beats > 0) local = beat - Math.floor(beat / track.beats) * track.beats;
  // Even a move without knee bounce keeps some life in it; a bouncy move swings more.
  const groove = 0.5 + grooveAt(track, local);
  const phase = beat - Math.floor(beat);
  const dip = 0.5 + 0.5 * Math.cos(2 * Math.PI * phase);
  const shift = Math.sin(Math.PI * beat);
  const breath = Math.sin((Math.PI * beat) / 2);

  pose.hipSway += 6 * groove * shift;
  pose.rootX += 0.012 * groove * shift;
  pose.twist -= 4 * groove * shift;
  pose.headTilt -= 2.5 * groove * shift;
  pose.bend += 3 * groove * dip;
  pose.lean += 0.8 * breath;
  pose.headNod += 3 * groove * (0.5 + 0.5 * Math.cos(2 * Math.PI * (phase - 0.1)));
  pose.elbowL += 6 * groove * dip;
  pose.elbowR += 6 * groove * dip;
  pose.armRaiseL -= 2 * groove * dip;
  pose.armRaiseR -= 2 * groove * dip;
  return completePose(pose, base);
}

// ---- How demanding a piece of choreography is ---------------------------------------------------

export interface Complexity {
  /** Joint angles that really move. */
  activeDofs: number;
  /** Parts of the body that take part: arms, torso, head, legs, travel, turn, jump. */
  parts: BodyPart[];
  /** New poses per beat. */
  posesPerBeat: number;
  /** Share of the poses that are not on a beat (syncopation). */
  offBeat: number;
  /** Share of the poses in which left and right do different things. */
  asymmetry: number;
  /** How far the joints travel per beat (sum of the changes, each relative to its range). */
  travelPerBeat: number;
  /** One number for comparing: higher is harder. */
  score: number;
}

const span = (dof: Dof): number => (dof === 'turn' ? 360 : DOF_LIMITS[dof][1] - DOF_LIMITS[dof][0]);
/** A joint "moves" when it uses more than this share of its range. */
const ACTIVE_SHARE = 0.08;

/**
 * Measures the moves themselves — which joints move, how often, how far, how unevenly — and
 * never the tempo: the same choreography has the same complexity at every speed
 * (work order §14.2 "동작 자체의 복잡성이 달라야 한다").
 */
export function measureComplexity(track: Pick<Track, 'points' | 'beats'>): Complexity {
  const { points } = track;
  const beats = Math.max(1, track.beats);
  if (points.length === 0) return { activeDofs: 0, parts: [], posesPerBeat: 0, offBeat: 0, asymmetry: 0, travelPerBeat: 0, score: 0 };

  const active: Dof[] = [];
  for (const dof of DOFS) {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const point of points) {
      min = Math.min(min, point.pose[dof]);
      max = Math.max(max, point.pose[dof]);
    }
    if ((max - min) / span(dof) > ACTIVE_SHARE) active.push(dof);
  }
  const parts = BODY_PARTS.filter((part) => active.some((dof) => DOF_PART[dof] === part));

  let changes = 0;
  let travel = 0;
  let offBeat = 0;
  let uneven = 0;
  for (let i = 0; i < points.length; i += 1) {
    const point = points[i]!;
    const previous = points[i === 0 ? points.length - 1 : i - 1]!;
    let moved = 0;
    for (const dof of DOFS) moved += Math.abs(point.pose[dof] - previous.pose[dof]) / span(dof);
    if (moved > 0.02) changes += 1;
    travel += moved;
    if (Math.abs(point.beat - Math.round(point.beat)) > 0.01) offBeat += 1;
    const mirrored = mirrorPose(point.pose);
    let difference = 0;
    for (const dof of DOFS) if (DOF_PART[dof] === 'arms' || DOF_PART[dof] === 'legs') difference += Math.abs(point.pose[dof] - mirrored[dof]) / span(dof);
    if (difference > 0.15) uneven += 1;
  }

  const posesPerBeat = changes / beats;
  const travelPerBeat = travel / beats;
  const result = {
    activeDofs: active.length,
    parts: [...parts],
    posesPerBeat,
    offBeat: offBeat / points.length,
    asymmetry: uneven / points.length,
    travelPerBeat,
  };
  // Weights chosen so that each ingredient matters: more joints, more parts, denser, off-beat, uneven, larger.
  const score = result.activeDofs * 1 + result.parts.length * 3 + posesPerBeat * 8 + result.offBeat * 10 + result.asymmetry * 6 + travelPerBeat * 4;
  return { ...result, score: Math.round(score * 100) / 100 };
}
