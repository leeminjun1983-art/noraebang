import type { Ease, Keyframe, Move } from './motion';
import type { PartialPose } from './rig';

/**
 * M12 — the library of practice moves. Every move here was written for this project (work order
 * §14.4: no choreography of an existing song is copied). A move lasts one bar of four beats.
 *
 * Six families, each the same idea at three levels (work order §14.2):
 *   level 1  arms and upper body only, a new pose every beat or two
 *   level 2  the same idea with steps and weight shifts
 *   level 3  the whole body: turns, jumps, kicks and accents between the beats
 */

type Arm = readonly [raise: number, swing: number, twist: number, elbow: number];
type Leg = readonly [lift: number, spread: number, knee: number];

const L = (a: Arm): PartialPose => ({ armRaiseL: a[0], armSwingL: a[1], armTwistL: a[2], elbowL: a[3] });
const R = (a: Arm): PartialPose => ({ armRaiseR: a[0], armSwingR: a[1], armTwistR: a[2], elbowR: a[3] });
const both = (a: Arm): PartialPose => ({ ...L(a), ...R(a) });
const legL = (l: Leg): PartialPose => ({ legLiftL: l[0], legSpreadL: l[1], kneeL: l[2] });
const legR = (l: Leg): PartialPose => ({ legLiftR: l[0], legSpreadR: l[1], kneeR: l[2] });
const legs = (l: Leg): PartialPose => ({ ...legL(l), ...legR(l) });

const k = (at: number, ease: Ease, ...parts: PartialPose[]): Keyframe => ({ at, ease, pose: Object.assign({}, ...parts) as PartialPose });

/** Arm shapes, for the left arm (the right arm is the mirror image). */
const ARM = {
  /** Hand on the hip. */
  hip: [35, 0, -90, 100],
  /** Hand in the middle in front of the chest — two of them make a clap. */
  clap: [10, 40, -48, 95],
  /** Hands apart in front of the body, ready to clap. */
  open: [30, 36, -12, 88],
  up: [172, 8, 0, 12],
  /** Up and out: the two arms make a V. */
  vee: [148, 4, 0, 8],
  side: [90, 0, 0, 6],
  /** Stretched to the front. */
  front: [0, 88, 0, 6],
  /** Fist next to the chest, elbow back. */
  chest: [16, 12, 0, 132],
  /** Upper arm level, forearm straight up. */
  goal: [88, 0, 88, 90],
  /** Pointing up and out. */
  high: [136, 8, 0, 4],
  /** Pointing down and out. */
  low: [46, 12, 0, 4],
  /** Pointing down across the body. */
  across: [-14, 60, -30, 26],
  /** Running arm in front: elbow bent, fist up. */
  pump: [14, 50, 10, 112],
  /** Running arm behind. */
  back: [10, -38, 0, 88],
  /** Hands meeting above the head. */
  crown: [156, 4, 90, 102],
  /** Punch straight up. */
  punch: [168, 14, 0, 6],
} as const satisfies Record<string, Arm>;

/** Leg shapes, for the left leg. */
const LEG = {
  /** Knees soft, feet under the hips. */
  soft: [9, 5, 18],
  /** Deeper bend. */
  low: [17, 7, 34],
  /** Feet apart. */
  wide: [4, 19, 8],
  /** Feet apart, knees bent. */
  wideLow: [16, 20, 32],
  /** Knee up in front. */
  knee: [80, 4, 88],
  /** Straight kick to the front. */
  kick: [72, 3, 6],
  /** Foot closing in with the toe touching the floor. */
  touch: [14, -3, 30],
  /** Leg reaching to the side for a step. */
  reach: [0, 14, 2],
  /** Leg behind the body. */
  behind: [-24, 3, 26],
  /** Running: knee half up. */
  run: [58, 3, 96],
} as const satisfies Record<string, Leg>;

function define(move: Move): Move {
  return Object.freeze({ ...move, keyframes: Object.freeze([...move.keyframes]) });
}

const MOVE_LIST: readonly Move[] = [
  // ---- waiting -------------------------------------------------------------------------------
  define({
    id: 'idle',
    beats: 4,
    level: 0,
    family: 'idle',
    groove: 0.6,
    keyframes: [k(0, 'smooth', { hipSway: 5, lean: 2, headTilt: 2 }), k(2, 'smooth', { hipSway: -5, lean: -2, headTilt: -2 })],
  }),

  // ---- family "groove" -------------------------------------------------------------------------
  define({
    id: 'sway-clap',
    beats: 4,
    level: 1,
    family: 'groove',
    groove: 0.5,
    keyframes: [
      k(0, 'smooth', { lean: 9, hipSway: -6, headTilt: 5 }, both(ARM.open)),
      k(1, 'snap', { lean: 9, hipSway: -6, headTilt: 5 }, both(ARM.clap)),
      k(2, 'smooth', { lean: -9, hipSway: 6, headTilt: -5 }, both(ARM.open)),
      k(3, 'snap', { lean: -9, hipSway: 6, headTilt: -5 }, both(ARM.clap)),
    ],
  }),
  define({
    id: 'step-touch',
    beats: 4,
    level: 2,
    family: 'groove',
    groove: 0.7,
    keyframes: [
      k(0, 'hit', { rootX: 0.03, hipSway: -4 }, legL(LEG.reach), legR([0, 9, 2]), both(ARM.open)),
      k(1, 'hit', { rootX: 0.085, lean: 4 }, legL([2, 3, 6]), legR(LEG.touch), both(ARM.clap)),
      k(2, 'hit', { rootX: -0.03, hipSway: 4 }, legR(LEG.reach), legL([0, 9, 2]), both(ARM.open)),
      k(3, 'hit', { rootX: -0.085, lean: -4 }, legR([2, 3, 6]), legL(LEG.touch), both(ARM.clap)),
    ],
  }),
  define({
    id: 'step-turn',
    beats: 4,
    level: 3,
    family: 'groove',
    groove: 0.7,
    netTurn: 360,
    keyframes: [
      k(0, 'hit', { rootX: 0.05, hipSway: -4 }, legL(LEG.reach), legR([0, 9, 2]), L(ARM.side), R(ARM.chest)),
      k(1, 'smooth', { rootX: 0.07, turn: 120 }, legs(LEG.soft), both(ARM.chest)),
      k(1.5, 'smooth', { rootX: 0.04, turn: 210 }, legL([6, 2, 14]), legR([20, 2, 40]), both(ARM.chest)),
      k(2, 'smooth', { rootX: 0, turn: 300 }, legs(LEG.soft), both(ARM.chest)),
      k(2.5, 'smooth', { rootX: -0.03, turn: 360 }, legs([4, 8, 8]), both(ARM.open)),
      k(3, 'snap', { rootX: -0.05, turn: 360, headNod: -6 }, legR([2, 3, 6]), legL(LEG.touch), both(ARM.crown)),
    ],
  }),

  // ---- family "reach" --------------------------------------------------------------------------
  define({
    id: 'arms-up-down',
    beats: 4,
    level: 1,
    family: 'reach',
    groove: 0.5,
    keyframes: [k(0, 'smooth', { headNod: -8 }, both(ARM.up)), k(2, 'smooth', { headNod: 4 }, both(ARM.low))],
  }),
  define({
    id: 'reach-step',
    beats: 4,
    level: 2,
    family: 'reach',
    groove: 0.6,
    keyframes: [
      k(0, 'hit', { rootX: 0.06, lean: 8, headTurn: 18, headNod: -8 }, legL([2, 12, 6]), legR(LEG.reach), L(ARM.high), R(ARM.hip)),
      k(1, 'hit', { rootX: 0 }, legs(LEG.low), both(ARM.chest)),
      k(2, 'hit', { rootX: -0.06, lean: -8, headTurn: -18, headNod: -8 }, legR([2, 12, 6]), legL(LEG.reach), R(ARM.high), L(ARM.hip)),
      k(3, 'hit', { rootX: 0 }, legs(LEG.low), both(ARM.chest)),
    ],
  }),
  define({
    id: 'jump-reach',
    beats: 4,
    level: 3,
    family: 'reach',
    groove: 0.3,
    keyframes: [
      k(0, 'snap', { headNod: -8 }, legs(LEG.wide), both(ARM.vee)),
      k(0.5, 'smooth', { rootY: 0.06 }, legs([6, 4, 14]), both(ARM.chest)),
      k(1, 'hit', {}, legs(LEG.low), both(ARM.low)),
      k(1.5, 'smooth', { rootY: 0.06 }, legs([4, 12, 10]), L(ARM.side), R(ARM.chest)),
      k(2, 'snap', { lean: 8, headTurn: 16 }, legs(LEG.wide), L(ARM.high), R(ARM.low)),
      k(2.5, 'smooth', { rootY: 0.05 }, legs([6, 4, 14]), both(ARM.chest)),
      k(3, 'snap', { headNod: -6 }, legs(LEG.soft), both(ARM.crown)),
    ],
  }),

  // ---- family "point" --------------------------------------------------------------------------
  define({
    id: 'side-point',
    beats: 4,
    level: 1,
    family: 'point',
    groove: 0.5,
    keyframes: [
      k(0, 'hit', { headTurn: 28, lean: 5 }, L(ARM.side), R(ARM.hip)),
      k(2, 'hit', { headTurn: -28, lean: -5 }, R(ARM.side), L(ARM.hip)),
    ],
  }),
  define({
    id: 'diagonal-point',
    beats: 4,
    level: 2,
    family: 'point',
    groove: 0.6,
    keyframes: [
      k(0, 'hit', { hipSway: -9, lean: 6, headTurn: 24, headNod: -10, rootX: 0.03 }, legL([2, 10, 4]), legR([12, 2, 26]), L(ARM.high), R(ARM.hip)),
      k(1, 'hit', { hipSway: 9, lean: -6, twist: -16, headNod: 12, rootX: -0.03 }, legR([2, 10, 4]), legL([12, 2, 26]), L(ARM.across), R(ARM.hip)),
      k(2, 'hit', { hipSway: -9, lean: 6, headTurn: 24, headNod: -10, rootX: 0.03 }, legL([2, 10, 4]), legR([12, 2, 26]), L(ARM.high), R(ARM.hip)),
      k(3, 'hit', { hipSway: 9, lean: -6, twist: -16, headNod: 12, rootX: -0.03 }, legR([2, 10, 4]), legL([12, 2, 26]), L(ARM.across), R(ARM.hip)),
    ],
  }),
  define({
    id: 'spin-point',
    beats: 4,
    level: 3,
    family: 'point',
    groove: 0.5,
    netTurn: 360,
    keyframes: [
      k(0, 'snap', { hipSway: -9, lean: 6, headTurn: 24, headNod: -10 }, legL([2, 10, 4]), legR([12, 2, 26]), L(ARM.high), R(ARM.hip)),
      k(1, 'hit', { hipSway: 6, twist: -16, headNod: 10 }, legs(LEG.low), L(ARM.across), R(ARM.hip)),
      k(1.5, 'smooth', { turn: 70 }, legs(LEG.soft), both(ARM.chest)),
      k(2, 'smooth', { turn: 190 }, legL([6, 2, 14]), legR([22, 2, 44]), both(ARM.chest)),
      k(2.5, 'smooth', { turn: 310 }, legs(LEG.soft), both(ARM.chest)),
      k(3, 'snap', { turn: 360, hipSway: 9, lean: -6, headTurn: -24, headNod: -10 }, legR([2, 10, 4]), legL([12, 2, 26]), R(ARM.high), L(ARM.hip)),
    ],
  }),

  // ---- family "wave" ---------------------------------------------------------------------------
  define({
    id: 'wave-hands',
    beats: 4,
    level: 1,
    family: 'wave',
    groove: 0.5,
    keyframes: [
      k(0, 'smooth', { lean: 11, headTilt: 6 }, L([150, 4, 0, 10]), R([176, 4, 0, 10])),
      k(1, 'smooth', { lean: -11, headTilt: -6 }, R([150, 4, 0, 10]), L([176, 4, 0, 10])),
      k(2, 'smooth', { lean: 11, headTilt: 6 }, L([150, 4, 0, 10]), R([176, 4, 0, 10])),
      k(3, 'smooth', { lean: -11, headTilt: -6 }, R([150, 4, 0, 10]), L([176, 4, 0, 10])),
    ],
  }),
  define({
    id: 'twist',
    beats: 4,
    level: 2,
    family: 'wave',
    groove: 0.4,
    keyframes: [
      k(0, 'smooth', { twist: 26, turn: -12, headTurn: -10, rootX: 0.02 }, legs(LEG.low), L(ARM.back), R(ARM.pump)),
      k(1, 'smooth', { twist: -26, turn: 12, headTurn: 10, rootX: -0.02 }, legs(LEG.soft), R(ARM.back), L(ARM.pump)),
      k(2, 'smooth', { twist: 26, turn: -12, headTurn: -10, rootX: 0.02 }, legs([24, 8, 48]), L(ARM.back), R(ARM.pump)),
      k(3, 'smooth', { twist: -26, turn: 12, headTurn: 10, rootX: -0.02 }, legs(LEG.soft), R(ARM.back), L(ARM.pump)),
    ],
  }),
  define({
    id: 'body-wave',
    beats: 4,
    level: 3,
    family: 'wave',
    groove: 0.2,
    keyframes: [
      k(0, 'smooth', { bend: -12, headNod: -16 }, legs([4, 6, 8]), both([150, 24, 0, 20])),
      k(0.5, 'smooth', { bend: 4, headNod: 12, rootZ: 0.03 }, legs([6, 6, 12]), both([112, 44, 0, 30])),
      k(1, 'smooth', { bend: 22, headNod: 4, rootZ: 0 }, legs([16, 6, 32]), both([62, 52, 0, 40])),
      k(1.5, 'smooth', { bend: 8, headNod: -4, rootZ: -0.02 }, legs([21, 6, 42]), both([24, 30, -20, 30])),
      k(2, 'smooth', { bend: -5, hipSway: 9, rootZ: 0, rootX: 0.03 }, legs([6, 8, 12]), both([18, 0, -20, 14])),
      k(2.5, 'smooth', { lean: 9, hipSway: -9, rootX: -0.03 }, legs([8, 10, 16]), L(ARM.side), R(ARM.low)),
      k(3, 'snap', { lean: -6, hipSway: 10, headTurn: -28, headNod: -6 }, legL([2, 8, 4]), legR([12, 4, 26]), L(ARM.goal), R(ARM.hip)),
    ],
  }),

  // ---- family "punch" --------------------------------------------------------------------------
  define({
    id: 'push-front',
    beats: 4,
    level: 1,
    family: 'punch',
    groove: 0.5,
    keyframes: [
      k(0, 'snap', { bend: 6 }, both(ARM.front)),
      k(1, 'hit', { bend: -2 }, both(ARM.chest)),
      k(2, 'snap', { bend: 6 }, both(ARM.front)),
      k(3, 'hit', { bend: -2 }, both(ARM.chest)),
    ],
  }),
  define({
    id: 'knee-punch',
    beats: 4,
    level: 2,
    family: 'punch',
    groove: 0.5,
    keyframes: [
      k(0, 'snap', { lean: -4, headNod: -6 }, legL(LEG.knee), legR([0, 4, 4]), R(ARM.punch), L(ARM.chest)),
      k(1, 'hit', {}, legs(LEG.low), both(ARM.chest)),
      k(2, 'snap', { lean: 4, headNod: -6 }, legR(LEG.knee), legL([0, 4, 4]), L(ARM.punch), R(ARM.chest)),
      k(3, 'hit', {}, legs(LEG.low), both(ARM.chest)),
    ],
  }),
  define({
    id: 'kick-step',
    beats: 4,
    level: 3,
    family: 'punch',
    groove: 0.3,
    keyframes: [
      k(0, 'snap', { bend: -8 }, legL(LEG.kick), legR([0, 4, 8]), R(ARM.front), L(ARM.back)),
      k(0.5, 'hit', {}, legs(LEG.soft), both(ARM.chest)),
      k(1, 'hit', { rootZ: -0.05, bend: 8 }, legR(LEG.behind), legL([10, 4, 20]), L(ARM.front), R(ARM.back)),
      k(1.5, 'hit', { rootZ: 0 }, legs(LEG.soft), both(ARM.chest)),
      k(2, 'snap', { bend: -8 }, legR(LEG.kick), legL([0, 4, 8]), L(ARM.front), R(ARM.back)),
      k(2.5, 'hit', {}, legs(LEG.soft), both(ARM.chest)),
      k(3, 'snap', { headNod: -5 }, legs(LEG.wideLow), both(ARM.goal)),
    ],
  }),

  // ---- family "finish" -------------------------------------------------------------------------
  define({
    id: 'heart-sway',
    beats: 4,
    level: 1,
    family: 'finish',
    groove: 0.5,
    keyframes: [k(0, 'smooth', { lean: 7, headTilt: 8 }, both(ARM.crown)), k(2, 'smooth', { lean: -7, headTilt: -8 }, both(ARM.crown))],
  }),
  define({
    id: 'hip-pop',
    beats: 4,
    level: 2,
    family: 'finish',
    groove: 0.4,
    keyframes: [
      k(0, 'hit', { hipSway: 12, lean: -5, headTilt: 6, rootX: 0.03 }, legL([10, 3, 22]), legR([0, 8, 2]), L(ARM.hip), R(ARM.goal)),
      k(1, 'hit', { hipSway: -12, lean: 5, headTilt: -6, rootX: -0.03 }, legR([10, 3, 22]), legL([0, 8, 2]), L(ARM.hip), R(ARM.side)),
      k(2, 'hit', { hipSway: 12, lean: -5, headTilt: 6, rootX: 0.03 }, legL([10, 3, 22]), legR([0, 8, 2]), R(ARM.hip), L(ARM.goal)),
      k(3, 'hit', { hipSway: -12, lean: 5, headTilt: -6, rootX: -0.03 }, legR([10, 3, 22]), legL([0, 8, 2]), R(ARM.hip), L(ARM.side)),
    ],
  }),
  define({
    id: 'run-pose',
    beats: 4,
    level: 3,
    family: 'finish',
    groove: 0.2,
    keyframes: [
      k(0, 'hit', { bend: 8, rootY: 0.015 }, legL(LEG.run), legR([4, 3, 12]), R(ARM.pump), L(ARM.back)),
      k(0.5, 'hit', { bend: 8, rootY: 0.015 }, legR(LEG.run), legL([4, 3, 12]), L(ARM.pump), R(ARM.back)),
      k(1, 'hit', { bend: 8, rootY: 0.015 }, legL(LEG.run), legR([4, 3, 12]), R(ARM.pump), L(ARM.back)),
      k(1.5, 'hit', { bend: 8, rootY: 0.015 }, legR(LEG.run), legL([4, 3, 12]), L(ARM.pump), R(ARM.back)),
      k(2, 'snap', { headNod: -10, lean: 6, hipSway: -8 }, legs(LEG.wide), L(ARM.high), R(ARM.low)),
      k(3, 'hit', { headNod: -10, lean: -6, hipSway: 8 }, legs(LEG.wide), R(ARM.high), L(ARM.low)),
    ],
  }),
];

export const MOVES: ReadonlyMap<string, Move> = new Map(MOVE_LIST.map((move) => [move.id, move]));
export const MOVE_IDS: readonly string[] = MOVE_LIST.map((move) => move.id);
export const IDLE_MOVE: Move = MOVES.get('idle')!;
export const MOVE_FAMILIES = ['groove', 'reach', 'point', 'wave', 'punch', 'finish'] as const;
export type MoveFamily = (typeof MOVE_FAMILIES)[number];

export function getMove(id: string): Move | null {
  return MOVES.get(id) ?? null;
}
