/**
 * The concert stage, the part without 3D: who stands where, and what the lights do at a moment of
 * the song. Everything here is a pure function of its input, so a seek in the video needs no care.
 */

/** How many people come at a level of quality (`crowd` of the profile, 0–1): a light stage needs far fewer to look full. */
export const crowdSize = (crowd: number): number => Math.round(850 * Math.max(0.15, Math.min(1, crowd)) ** 1.4);
/** Light sticks held up between the camera and the stage. */
export const frontSize = (crowd: number): number => 2 * Math.round(2 + 4 * Math.max(0, Math.min(1, crowd)));

/** What the show is worked out from. */
export interface ConcertFrame {
  /** A clock that always runs, in seconds. */
  seconds: number;
  /** Beats since the start. */
  beat: number;
  /** How fast the beats pass; 0 while the song stands still. */
  beatsPerSecond: number;
  /** Less movement (the visitor's device asks for it). */
  calm: boolean;
}

export interface ConcertShow {
  /** 1 on the beat, falling to 0 before the next one. */
  pulse: number;
  /** Where the raised arms are in their swing, in radians (0…2π). */
  sway: number;
  /** How far apart people are in that swing: near 0 they move as one. */
  scatter: number;
  /** Height of the hop on the beat, 0…1. */
  hop: number;
  /** Which picture the big screen shows. */
  scene: number;
  /** Which colours are on, and how far the change to the next ones has gone (0…1). */
  palette: number;
  blend: number;
}

/** Three colours each: the main light, its opposite, and the accent. */
export const CONCERT_PALETTES: ReadonlyArray<readonly [string, string, string]> = [
  ['#ff3d9a', '#3f6bff', '#ffd9a0'],
  ['#8a4bff', '#19d3e6', '#ff8ad1'],
  ['#ff4fc3', '#6a4bff', '#ffe27a'],
  ['#ff5a7a', '#22a7ff', '#d8f6ff'],
];
export const SCENES = 4;

const TAU = Math.PI * 2;
const wrap = (value: number, size: number) => ((value % size) + size) % size;
const ease = (t: number) => t * t * (3 - 2 * t);

/**
 * Lights may not flash more than three times a second (WCAG 2.3.1): above this many beats a second
 * they answer every second beat.
 */
export const MOST_PULSES_PER_SECOND = 2.5;

/** Beats a set of colours stays: eight bars. */
const PALETTE_BEATS = 32;
/** Beats one picture stays on the big screen: four bars. */
const SCENE_BEATS = 16;

export function showAt({ seconds, beat, beatsPerSecond, calm }: ConcertFrame): ConcertShow {
  const playing = beatsPerSecond > 0;
  const stride = beatsPerSecond > MOST_PULSES_PER_SECOND ? 2 : 1;
  const inBeat = wrap(beat / stride, 1);
  const pulse = !playing ? 0.35 + 0.15 * Math.sin(seconds * 0.9) : calm ? 0.4 : (1 - inBeat) ** 2;
  const along = wrap(beat / PALETTE_BEATS, CONCERT_PALETTES.length);
  const palette = Math.floor(along);
  return {
    pulse,
    // Two beats to one side, two back when they are quick; one and one otherwise.
    sway: playing ? wrap((beat / (2 * stride)) * TAU, TAU) : wrap(seconds * 1.1, TAU),
    scatter: playing ? 0.35 : 1.6,
    hop: playing && !calm ? Math.abs(Math.sin(inBeat * Math.PI)) : 0,
    scene: Math.floor(wrap(beat / SCENE_BEATS, SCENES)),
    palette,
    // The colours cross over during the last bar.
    blend: ease(Math.max(0, (along - palette) * PALETTE_BEATS - (PALETTE_BEATS - 4)) / 4),
  };
}

export interface Seat {
  x: number;
  y: number;
  z: number;
  /** Turn around the upright axis: everybody looks at the dancer. */
  yaw: number;
  scale: number;
  /** 0…1, different for everybody: when they move, how high they reach, which colour they hold. */
  chance: number;
}

/** The floor of the hall lies below the stage. */
export const HALL_FLOOR = -0.75;
/** Behind the stage: a standing floor, then rising rows. Distances from the dancer. */
const FLOOR_FROM = 5.4;
const RISE_FROM = 8;
const ROW = 0.48;
const SEAT = 0.42;
/** Half the angle a row fills: a little more than a wide picture shows of it, from a camera 4 in front of the dancer. */
const halfAngle = (r: number) => Math.asin(Math.min(0.9, (0.44 * (r + 4)) / r));
const inRow = (r: number) => Math.floor((2 * halfAngle(r) * r) / SEAT);

/** Places behind the stage, the nearest rows first, evenly thinned out when there are fewer people than places. */
export function crowdSeats(count: number, random: () => number): Seat[] {
  const seats: Seat[] = [];
  // A small crowd fills fewer rows instead of standing lost in many.
  const last = 13.2 + 4.5 * Math.min(1, count / 700);
  // First count the places, then leave out the same share of every row.
  let places = 0;
  for (let r = FLOOR_FROM; r < last; r += ROW) places += inRow(r);
  const share = Math.min(1, count / places);
  let owed = 0;
  for (let r = FLOOR_FROM; r < last; r += ROW) {
    const here = inRow(r);
    const half = halfAngle(r);
    for (let i = 0; i < here; i += 1) {
      owed += share;
      if (owed < 1) continue;
      owed -= 1;
      const angle = -half + ((i + 0.5 + (random() - 0.5) * 0.7) / here) * 2 * half;
      const radius = r + (random() - 0.5) * 0.24;
      seats.push({
        x: Math.sin(angle) * radius,
        y: r < RISE_FROM ? HALL_FLOOR : HALL_FLOOR + 0.35 + (r - RISE_FROM) * 0.36,
        z: -Math.cos(angle) * radius,
        yaw: -angle,
        scale: 0.92 + random() * 0.2,
        chance: random(),
      });
    }
  }
  return seats;
}

/**
 * People in front of the stage, of whom only the light sticks reach into the picture. They stand
 * left and right: nobody is ever between the camera and the dancer.
 */
export function frontSeats(count: number, random: () => number): Seat[] {
  return Array.from({ length: count }, (_, index) => {
    const side = index % 2 ? 1 : -1;
    const out = (Math.floor(index / 2) + 0.5 + (random() - 0.5) * 0.5) / Math.ceil(count / 2);
    const z = 1.75 + random() * 0.35;
    const x = side * (0.4 + out * 0.34);
    return { x, y: -0.72 + out * 0.14 + random() * 0.06, z, yaw: Math.PI - Math.atan2(x, z), scale: 0.7, chance: random() };
  });
}

/** Tells how fast the beats pass from the pictures themselves; a jump in the song is not a tempo. */
export function createTempoWatch(): (beat: number, delta: number) => number {
  const FASTEST = 5;
  let last = Number.NaN;
  let rate = 2;
  let still = 0;
  return (beat, delta) => {
    const passed = beat - last;
    last = beat;
    if (!(delta > 0) || Number.isNaN(passed)) return rate;
    // Two readings may fall on the same moment of the video: only a longer standstill is a pause.
    still = passed === 0 ? still + delta : 0;
    if (still > 0.25) return 0;
    const now = passed / delta;
    if (now > 0 && now <= FASTEST) rate += (now - rate) * Math.min(1, delta * 2);
    return rate;
  };
}
