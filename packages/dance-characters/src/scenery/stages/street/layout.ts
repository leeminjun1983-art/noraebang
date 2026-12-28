import { GATE_SIGN, MARK_SIGNS, TALL_SIGNS, WIDE_SIGNS, type SignCell } from './signs';

/**
 * What stands where in the neon street, as plain data: no 3D library, no browser. The same
 * numbers always give the same street.
 *
 * Units are those of the stage: the dancer is about 1 tall, stands at the origin and faces +z,
 * where the camera is. The street runs away from the camera, to −z. It is built at about half the
 * scale of the dancer, because the long lens of the stage sees only a low slice of it.
 */
export type Vec = readonly [number, number, number];

/**
 *  plain  painted in one colour, lit by the street
 *  house  a wall with windows, some of them lit
 *  shop   a lit shop window
 *  lamp   gives light itself
 */
export type SolidKind = 'plain' | 'house' | 'shop' | 'lamp';
export type SolidShape = 'box' | 'tube' | 'cone' | 'ball';

export interface Solid {
  shape: SolidShape;
  kind: SolidKind;
  at: Vec;
  size: Vec;
  color: string;
  /** Turned about the y axis, then leaned about the z axis (radians). */
  turn?: number;
  lean?: number;
  /** How bright a lamp or a shop is; the look of the windows for a house (0–1). */
  amount?: number;
}

export interface Sign {
  cell: SignCell;
  at: Vec;
  width: number;
  height: number;
  /** About the y axis: 0 faces the camera. */
  turn: number;
  bright: number;
  /** 0: steady. Otherwise an old tube that dips now and then, each at its own time. */
  flicker: number;
}

export interface StreetLight {
  at: Vec;
  color: string;
  strength: number;
}

export interface StreetLayout {
  solids: Solid[];
  signs: Sign[];
  /** Cables: points of hanging lines. */
  wires: Vec[][];
  /** The street lamps, for a beam of light under each. */
  lamps: StreetLight[];
  /** All that throws light on the walls and the road. */
  lights: StreetLight[];
}

export const STREET = {
  /** Half of the road, and how far from the middle the walls start. */
  road: 1.72,
  wall: 2.4,
  near: -1.2,
  /** Nothing stands nearer to the dancer than this: a wide stance and raised arms stay free. */
  clear: 1,
  far: { short: -38, long: -58 },
} as const;

/** Brick, tile, plaster, concrete: the walls of a Seoul back street. */
const WALLS = ['#7d4034', '#8c5444', '#6f6a78', '#8b8794', '#5c6478', '#a0917e', '#4c5a66', '#77626e'];
const AWNINGS = ['#c23a3a', '#2f7d64', '#d9a035', '#34579f', '#8a4a86'];
const UMBRELLAS = ['#ff5f7a', '#ffd35a', '#5fd8d0', '#8a7bff', '#f3f3ff', '#ff9a4a'];
const METAL = '#3b4152';
const DARK = '#23283a';

/** `crowd` 0–1: how much stands about (`quality.crowd`). `random`: numbers 0–1. */
export function layoutStreet(crowd: number, random: () => number): StreetLayout {
  const between = (from: number, to: number) => from + (to - from) * random();
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const high = crowd > 0.5;
  const far = high ? STREET.far.long : STREET.far.short;

  const solids: Solid[] = [];
  const signs: Sign[] = [];
  const wires: Vec[][] = [];
  const lamps: StreetLight[] = [];
  const lights: StreetLight[] = [];
  const box = (kind: SolidKind, at: Vec, size: Vec, color: string, more: Partial<Solid> = {}) => solids.push({ shape: 'box', kind, at, size, color, ...more });
  const tube = (at: Vec, radius: number, height: number, color: string, more: Partial<Solid> = {}) => solids.push({ shape: 'tube', kind: 'plain', at, size: [radius, height, radius], color, ...more });

  /** Neighbouring signs never show the same face: each list is gone through in a shuffled order. */
  const deck = (cells: readonly SignCell[]) => {
    let left: SignCell[] = [];
    return () => {
      if (!left.length) left = [...cells].sort(() => random() - 0.5);
      return left.pop()!;
    };
  };
  const tall = deck(TALL_SIGNS);
  const wide = deck(WIDE_SIGNS.filter((face) => face !== GATE_SIGN));
  const mark = deck(MARK_SIGNS);

  const sign = (cell: SignCell, at: Vec, width: number, height: number, turn = 0, bright = 1) => {
    signs.push({ cell, at, width, height, turn, bright, flicker: random() < 0.14 ? between(0.1, 1) : 0 });
    lights.push({ at: [at[0] + Math.sin(turn) * 0.12, at[1], at[2] + Math.cos(turn) * 0.12], color: cell.color, strength: width * height * bright });
  };

  for (const side of [-1, 1] as const) {
    let z: number = STREET.near;
    let index = 0;
    while (z > far) {
      const deep = between(1.7, 3.1);
      const middle = z - deep / 2;
      const back = index === 0 ? 0 : between(0, 0.34);
      const face = side * (STREET.wall + back);
      const floors = 2 + Math.floor(between(1, 5) + Math.min(4, -z / 11));
      const height = 1.02 + floors * 0.78;
      const paint = pick(WALLS);
      // Walls that face the street look to the middle.
      const inward = side > 0 ? -Math.PI / 2 : Math.PI / 2;

      box('house', [face + side * 1.5, height / 2, middle], [3, height, deep - 0.05], paint, { amount: random() });
      // Ledges between the floors, and the corner facing the camera.
      box('plain', [face - side * 0.03, 1.02, middle], [0.12, 0.07, deep], '#4a4658');
      box('plain', [face - side * 0.02, height + 0.04, middle], [0.16, 0.12, deep], '#575266');
      if (high) for (let floor = 1; floor < Math.min(floors, 5); floor += 1) box('plain', [face - side * 0.015, 1.02 + floor * 0.78, middle], [0.05, 0.035, deep - 0.06], '#4a4658');

      // Ground floor: a lit shop, or a shutter pulled down for the night.
      const open = index < 2 || random() < 0.72;
      const warm = pick(['#ffd9a0', '#ffe8c8', '#ffc98a', '#d8ecff', '#ffd0c0']);
      if (open) {
        box('shop', [face - side * 0.012, 0.47, middle], [0.04, 0.78, deep * 0.78], warm, { amount: random() });
        lights.push({ at: [face - side * 0.15, 0.5, middle], color: warm, strength: 0.5 * deep });
        if (random() < 0.6) {
          box('plain', [face - side * 0.19, 0.93, middle], [0.44, 0.03, deep * 0.8], pick(AWNINGS), { lean: side * 0.32 });
        }
      } else box('plain', [face - side * 0.012, 0.44, middle], [0.04, 0.78, deep * 0.78], '#5b6070');

      // The long sign over the shop.
      const long = Math.min(deep * 0.82, 1.7);
      box('plain', [face - side * 0.05, 1.2, middle], [0.09, 0.34, long + 0.05], DARK);
      sign(wide(), [face - side * 0.1, 1.2, middle], long, long / 4 > 0.32 ? 0.32 : long / 4, inward, open ? 1 : 0.35);

      // Upright signs that stick out over the pavement and face the camera.
      const blades = z > -5 ? 1 : random() < 0.75 ? 2 : 1;
      for (let i = 0; i < blades; i += 1) {
        const size = between(0.82, 1.15) * (z < -18 ? 1.25 : 1);
        const w = (size * 128) / 448;
        const x = face - side * (0.14 + w / 2 + i * 0.02);
        const at = z - 0.12 - i * deep * 0.5;
        const y = (z > -7 ? 1.02 : between(1.15, 1.5) + (z < -18 ? between(0, 1.6) : 0)) + size / 2;
        box('plain', [x, y, at - 0.045], [w + 0.03, size + 0.03, 0.08], DARK);
        box('plain', [face - side * 0.07, y + size * 0.36, at - 0.045], [0.16, 0.025, 0.025], METAL);
        box('plain', [face - side * 0.07, y - size * 0.36, at - 0.045], [0.16, 0.025, 0.025], METAL);
        sign(tall(), [x, y, at], w, size);
      }
      // A round picture sign on a short arm.
      if (random() < 0.5) {
        const s = between(0.26, 0.36);
        const x = face - side * (0.2 + s / 2);
        const at = z - deep * 0.72;
        box('plain', [x, 0.98, at - 0.03], [s + 0.02, s + 0.02, 0.05], DARK);
        sign(mark(), [x, 0.98, at], s, s);
      }
      // A lit board standing on the pavement.
      if (random() < 0.62) {
        const x = side * between(1.92, 2.1);
        const at = z - deep * between(0.3, 0.6);
        box('plain', [x, 0.3, at - 0.05], [0.19, 0.6, 0.09], DARK);
        box('plain', [x, 0.02, at - 0.05], [0.24, 0.04, 0.16], METAL);
        sign(tall(), [x, 0.33, at], 0.15, 0.52, 0, 0.9);
      }

      // Boxes of the air conditioners, pipes, and tanks on the roof.
      const coolers = high ? 3 : 1;
      for (let i = 0; i < coolers; i += 1) {
        if (random() < 0.4) continue;
        const y = 1.35 + Math.floor(between(0, Math.min(floors, 4))) * 0.78;
        const at = z - deep * between(0.2, 0.9);
        box('plain', [face - side * 0.11, y, at], [0.2, 0.2, 0.28], '#a7a9b4');
        tube([face - side * 0.215, y, at], 0.075, 0.01, '#4a4d5a', { lean: Math.PI / 2 });
      }
      if (high) tube([face - side * 0.04, height / 2, z - 0.08], 0.022, height, '#5a5868');
      if (random() < 0.5) tube([face + side * 0.5, height + 0.32, middle], 0.24, 0.44, pick(['#d8a93a', '#3f6fb8']));

      // Things on the pavement.
      if (high && random() < 0.55) {
        // A drinks machine.
        const at = z - deep * 0.86;
        box('plain', [face - side * 0.16, 0.36, at], [0.28, 0.72, 0.3], pick(['#b8323a', '#2c57a8', '#e9e9f2']));
        box('shop', [face - side * 0.16, 0.45, at + 0.152], [0.22, 0.4, 0.006], '#dff1ff', { amount: random() });
        lights.push({ at: [face - side * 0.16, 0.45, at + 0.3], color: '#cfe8ff', strength: 0.14 });
      }
      if (high && random() < 0.5) {
        const at = z - deep * between(0.2, 0.8);
        for (let i = 0; i < 3; i += 1) {
          // Plastic stools of a food stall.
          const x = side * between(1.85, 2.2);
          const spot = at + between(-0.3, 0.3);
          tube([x, 0.13, spot], 0.075, 0.03, i ? '#2f6fd0' : '#e04a3a');
          tube([x, 0.06, spot], 0.055, 0.12, i ? '#28599f' : '#b83a2e');
        }
      }
      if (random() < 0.5) {
        const x = side * between(2.12, 2.25);
        const at = z - deep * 0.12;
        tube([x, 0.08, at], 0.085, 0.16, '#7a4634');
        solids.push({ shape: 'ball', kind: 'plain', at: [x, 0.26, at], size: [0.13, 0.17, 0.13], color: '#2f6b48' });
      }
      z -= deep;
      index += 1;
    }

    // The kerb and the low posts along it.
    box('plain', [side * (STREET.road + 0.02), 0.018, (STREET.near + 6 + far) / 2], [0.05, 0.036, 6 + STREET.near - far], '#8d90a3');
    for (let at = STREET.near - 0.6; at > far; at -= high ? 1.25 : 2.5) {
      tube([side * (STREET.road + 0.1), 0.11, at], 0.022, 0.22, '#4b5064');
      tube([side * (STREET.road + 0.1), 0.18, at], 0.0235, 0.025, '#ffd34a');
    }
  }

  // Poles for the cables on the left, street lamps on both sides in turn.
  const poles: Vec[] = [];
  for (let at = -4.4; at > far; at -= 6.2) {
    const x = -(STREET.road + 0.2);
    const top = 3.3;
    tube([x, top / 2, at], 0.055, top, '#6d6a72');
    for (const y of [top - 0.25, top - 0.55]) box('plain', [x, y, at], [0.7, 0.04, 0.05], METAL);
    tube([x + 0.17, top - 0.95, at], 0.1, 0.34, '#8c8f9c');
    // Bands against posters.
    tube([x, 0.5, at], 0.0565, 0.32, '#d8b23a');
    poles.push([x, top, at]);
  }
  poles.forEach((pole, i) => {
    const next = poles[i + 1];
    for (const [dx, dy] of [[-0.32, -0.23], [0, -0.23], [0.32, -0.23], [-0.25, -0.53], [0.25, -0.53]] as const) {
      if (next) wires.push(hang([pole[0] + dx, pole[1] + dy, pole[2]], [next[0] + dx, next[1] + dy, next[2]], 0.22 + random() * 0.12));
    }
    // To the houses across the street.
    for (let k = 0; k < (i < 1 ? 1 : high ? 4 : 2); k += 1) wires.push(hang([pole[0], pole[1] - 0.3 - k * 0.12, pole[2]], [STREET.wall + 0.1, between(1.9, 3.4), pole[2] - between(-2, 3)], between(0.15, 0.4)));
  });
  let side = 1;
  for (let at = -3; at > far; at -= 5.4) {
    const x = side * (STREET.road + 0.14);
    const top = 1.96;
    tube([x, top / 2, at], 0.026, top, METAL);
    box('plain', [x - side * 0.26, top, at], [0.56, 0.03, 0.03], METAL);
    box('plain', [x - side * 0.5, top - 0.005, at], [0.26, 0.045, 0.09], METAL);
    box('lamp', [x - side * 0.5, top - 0.035, at], [0.22, 0.02, 0.075], '#ffd7a0', { amount: 1.5 });
    const lamp: StreetLight = { at: [x - side * 0.5, top - 0.05, at], color: '#ffc98c', strength: 1 };
    lamps.push(lamp);
    lights.push(lamp);
    side = -side;
  }

  // The gate of the alley, in the distance: high enough to stand over the dancer's head, not behind it.
  const gate = -11.2;
  for (const x of [-1.62, 1.62]) {
    tube([x, 1.29, gate], 0.05, 2.58, '#8a2f4e');
    box('plain', [x, 0.08, gate], [0.2, 0.16, 0.2], '#4b4358');
  }
  for (const y of [1.9, 2.56]) box('plain', [0, y, gate - 0.03], [3.3, 0.04, 0.05], '#8a2f4e');
  for (let i = 0; i < 12; i += 1) box('plain', [-1.5 + i * 0.273, 2.23, gate - 0.05], [0.02, 0.66, 0.02], '#6b2740');
  sign(GATE_SIGN, [0, 2.23, gate], 2.36, 0.59, 0, 1.1);
  sign(MARK_SIGNS[0]!, [-1.42, 2.23, gate], 0.4, 0.4);
  sign(MARK_SIGNS[1]!, [1.42, 2.23, gate], 0.4, 0.4);

  // Strings of bulbs across the street.
  for (const at of high ? [-12.8, -15.5, -19, -23.5, -28, -34] : [-12.8, -16.5, -23.5]) {
    const string = hang([-STREET.wall, 1.9 + between(0, 0.5), at + between(-0.5, 0.5)], [STREET.wall, 1.9 + between(0, 0.5), at + between(-0.5, 0.5)], 0.42, 15);
    wires.push(string);
    string.slice(1, -1).forEach((spot, i) => {
      const color = ['#ffcf7a', '#ff7f9c', '#ffe9b8', '#6fe6dc'][i % 4]!;
      solids.push({ shape: 'ball', kind: 'lamp', at: [spot[0], spot[1] - 0.045, spot[2]], size: [0.034, 0.044, 0.034], color, amount: 0.8 });
      if (i % 3 === 1) lights.push({ at: spot, color, strength: 0.07 });
    });
  }

  // A few people on their way home, under umbrellas; never in the middle, behind the dancer.
  if (high) {
    for (let i = 0; i < Math.round(12 * crowd); i += 1) {
      const x = (i % 2 ? 1 : -1) * between(1.1, 1.98);
      const at = -7 - i * 3.1 - random();
      const tallness = between(0.5, 0.57);
      const coat = pick(['#33384f', '#54414f', '#3f4d4a', '#6a5a4a']);
      solids.push({ shape: 'cone', kind: 'plain', at: [x, tallness * 0.52, at], size: [0.085, tallness * 0.62, 0.075], color: coat });
      for (const step of [-0.03, 0.03]) tube([x + step, 0.07, at + step], 0.02, 0.14, '#20222e');
      solids.push({ shape: 'ball', kind: 'plain', at: [x, tallness * 0.9, at], size: [0.045, 0.052, 0.045], color: '#3a2a2c' });
      tube([x + 0.05, tallness * 0.95, at], 0.005, 0.36, '#9aa0b0');
      solids.push({ shape: 'cone', kind: 'plain', at: [x + 0.05, tallness * 1.22, at], size: [0.23, 0.12, 0.23], color: UMBRELLAS[i % UMBRELLAS.length]! });
    }
  }
  return { solids, signs, wires, lamps, lights };
}

/** A hanging cable between two points, `sag` lower in the middle. */
export function hang(a: Vec, b: Vec, sag: number, steps = 10): Vec[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t] as const;
  });
}
