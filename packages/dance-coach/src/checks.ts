import { blackBars } from './scene';
import { LM, type Landmark } from './scoring';

/**
 * D-135 — the check sheet of a scanned dance video: what was seen while it was read, item by
 * item (people, whole body, size, light, angle, clothes, picture quality, camera cuts), each with
 * what was measured and whether it is good. It is shown to the operator and never leaves a video
 * out by itself (D-134: what the operator put in is always learned).
 *
 * The limits are first values from test pictures, to be tuned on real videos.
 */
export interface ScanChecks {
  /** Pictures looked at. */
  pictures: number;
  /** Shares of the pictures with one person, two or more, and nobody clearly seen. */
  one: number;
  many: number;
  none: number;
  /** D-225: how many people are in the picture at once, as a rule, counted close up; absent: never counted that way. */
  dancers?: number | undefined;
  /** D-240: counted by who moves, dolls, posters and reflections left out; absent: every shape of a person was counted. */
  moving?: boolean | undefined;
  /** Of the pictures with the dancer: the whole body seen, hands and feet included. */
  body: number;
  /** The dancer's usual height (head to feet) as a share of the picture's height (null: never measured). */
  height: number | null;
  /** Usual brightness and contrast of the picture (0–255; null: no picture could be read). */
  light: number | null;
  contrast: number | null;
  /** Of the pictures with the dancer: facing the camera, turned half way, and side on. */
  front: number;
  diagonal: number;
  side: number;
  /** ... and seen from behind (D-190; absent: looked at before it was told apart from the front). */
  back?: number | undefined;
  /** Of the pictures with the dancer: the trunk seen but the arms and legs hidden (loose clothes, props). */
  covered: number;
  /** Usual sharpness of the picture (edges for its contrast; null: no picture could be read). */
  sharp: number | null;
  /** Usual size, in pixels, of the picture read. */
  pixelsW: number;
  pixelsH: number;
  /** Camera cuts per minute, counted once the dancer has been seen (D-178). */
  cutsPerMin: number;
  /** Seconds of the video watched for the sheet. */
  seconds: number;
}

export type CheckKey = 'people' | 'body' | 'size' | 'light' | 'angle' | 'clothes' | 'picture' | 'cuts';
/** 'info': shown without a verdict (D-179). */
export type CheckLevel = 'ok' | 'warn' | 'bad' | 'unknown' | 'info';

/** The order of the sheet. */
export const CHECK_KEYS: readonly CheckKey[] = ['people', 'body', 'size', 'light', 'angle', 'clothes', 'picture', 'cuts'];

/** First values: good from `ok`, worth a look from `warn` (see checkLevels). */
export const CHECK_LIMITS = {
  /** `empty`: pictures with nobody in them (a title, an end card) allowed when nobody else is ever seen, `others` at most (D-179). */
  people: { ok: 0.9, bad: 1 / 3, empty: 1 / 3, others: 0.02 },
  body: { ok: 0.8, warn: 0.5 },
  size: { okMin: 0.35, okMax: 0.85, warnMin: 0.25, warnMax: 0.95 },
  light: { okMin: 60, okMax: 200, warnMin: 35, warnMax: 225, contrast: 25 },
  clothes: { ok: 0.1, warn: 0.3 },
  picture: { ok: 3.5, warn: 2.5, pixels: 300 },
  cuts: { ok: 1, warn: 3 },
  /** D-190: seen from behind in more than this share: the arms are hidden by the body. */
  back: 0.5,
} as const;

/** D-178: while a video is read, its cuts are not judged before this much was watched: one cut in the first seconds is many "a minute". */
export const CUTS_JUDGED_SEC = 60;

const SEEN = 0.5;
const seen = (points: readonly Landmark[], index: number): boolean => (points[index]?.visibility ?? 0) >= SEEN;
const TRUNK = [LM.shoulderL, LM.shoulderR, LM.hipL, LM.hipR];
const LIMBS = [LM.elbowL, LM.elbowR, LM.wristL, LM.wristR, LM.kneeL, LM.kneeR, LM.ankleL, LM.ankleR];
/** Heels and toes (MediaPipe 29–32): a foot is seen when its heel or its toe is. */
const FEET: ReadonlyArray<readonly [number, number]> = [
  [29, 31],
  [30, 32],
];
/** The joints whose average visibility tells a person is clearly seen (the same as the learning's). */
const CLEAR = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

/** A person clearly seen: the average visibility of the 12 body joints is at least a half. */
export function clearPerson(points: ReadonlyArray<{ visibility: number }>): boolean {
  return CLEAR.reduce((sum, index) => sum + (points[index]?.visibility ?? 0), 0) / CLEAR.length >= SEEN;
}

/** The black bars of a picture, as shares of its width and height on each side. */
export interface Bars {
  x: number;
  y: number;
}
export const NO_BARS: Bars = { x: 0, y: 0 };

/**
 * The feet are in the picture and one of them is seen, with the trunk (D-179). A foot or a hand
 * behind the body for a moment is dancing; feet below the edge are a body cut off.
 */
export function feetInPicture(points: readonly Landmark[], bars: Bars = NO_BARS): boolean {
  const within = (index: number) => {
    const p = points[index];
    return !!p && p.x >= bars.x - 0.01 && p.x <= 1.01 - bars.x && p.y >= bars.y && p.y <= 1 - bars.y;
  };
  return TRUNK.every((index) => seen(points, index)) && (seen(points, LM.ankleL) || seen(points, LM.ankleR)) && within(LM.ankleL) && within(LM.ankleR);
}

/** The whole body in the picture, a hand (wrist) and a foot (heel or toe) seen. */
export function wholeBodySeen(points: readonly Landmark[], bars: Bars = NO_BARS): boolean {
  return feetInPicture(points, bars) && (seen(points, LM.wristL) || seen(points, LM.wristR)) && FEET.some(([heel, toe]) => seen(points, heel) || seen(points, toe));
}

/** Head to feet as a share of the picture's height (null: the nose or both ankles unseen). */
export function dancerHeightIn(points: readonly Landmark[]): number | null {
  const nose = points[LM.nose];
  const ankles = [points[LM.ankleL], points[LM.ankleR]].filter((p): p is Landmark => !!p && p.visibility >= SEEN);
  if (!nose || nose.visibility < SEEN || ankles.length === 0) return null;
  return (Math.max(...ankles.map((p) => p.y)) - nose.y) * 1.1;
}

/**
 * How the dancer faces the camera: the width of the shoulders against the length of the trunk
 * (both in the picture's proportions). Facing the camera (or turned away) the shoulders are about
 * as wide as three quarters of the trunk; side on, they nearly overlap. Null: not seen.
 */
export function facing(points: readonly Landmark[], aspect: number): 'front' | 'diagonal' | 'side' | null {
  if (!TRUNK.every((index) => seen(points, index))) return null;
  const sl = points[LM.shoulderL]!;
  const sr = points[LM.shoulderR]!;
  const hl = points[LM.hipL]!;
  const hr = points[LM.hipR]!;
  const width = Math.hypot((sl.x - sr.x) * aspect, sl.y - sr.y);
  const trunk = Math.hypot(((sl.x + sr.x - hl.x - hr.x) / 2) * aspect, (sl.y + sr.y - hl.y - hr.y) / 2);
  if (!(trunk > 0)) return null;
  const ratio = width / trunk;
  return ratio >= 0.55 ? 'front' : ratio >= 0.3 ? 'diagonal' : 'side';
}

/**
 * D-190 — seen from behind: the left shoulder is on the left of the picture. The width of the
 * shoulders alone (`facing`) is the same from the front and from behind.
 */
export function fromBehind(points: readonly Landmark[], aspect: number): boolean {
  const way = facing(points, aspect);
  return way !== null && way !== 'side' && points[LM.shoulderL]!.x < points[LM.shoulderR]!.x;
}

/** The trunk is seen but the arms and legs mostly are not (loose clothes, a long skirt, props). */
export function limbsCovered(points: readonly Landmark[]): boolean {
  if (!TRUNK.every((index) => seen(points, index))) return false;
  return LIMBS.reduce((sum, index) => sum + (points[index]?.visibility ?? 0), 0) / LIMBS.length < SEEN;
}

export interface PictureStats {
  /** Average brightness and its spread (0–255). */
  light: number;
  contrast: number;
  /** Edges for the picture's contrast: about 5 for a sharp picture, under 2.5 for a blurred or very low resolution one (at 640 × 360). */
  sharp: number;
  /** The black bars left out (D-179). */
  bars: Bars;
}

/** Brightness, contrast and sharpness of RGBA picture data (`width` pixels across), without the black bars of an upright or 4:3 video (D-179). */
export function pictureStats(rgba: ArrayLike<number>, width: number): PictureStats | null {
  const pixels = Math.floor(rgba.length / 4);
  const height = Math.floor(pixels / Math.max(1, width));
  if (width < 3 || height < 3) return null;
  const luma = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) luma[i] = 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
  const bars = blackBars((i) => luma[i]!, width, height);
  // Beside a bar the edge of the video is blurred into it: two pixels more are left out.
  const x0 = bars.x > 0 ? bars.x + 2 : 0;
  const y0 = bars.y > 0 ? bars.y + 2 : 0;
  const x1 = width - x0;
  const y1 = height - y0;
  if (x1 - x0 < 3 || y1 - y0 < 3) return null;
  const count = (x1 - x0) * (y1 - y0);
  let sum = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) sum += luma[y * width + x]!;
  const mean = sum / count;
  let spread = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) spread += (luma[y * width + x]! - mean) ** 2;
  const contrast = Math.sqrt(spread / count);
  let edges = 0;
  for (let y = y0 + 1; y < y1 - 1; y += 1) {
    for (let x = x0 + 1; x < x1 - 1; x += 1) {
      const i = y * width + x;
      edges += Math.abs(4 * luma[i]! - luma[i - 1]! - luma[i + 1]! - luma[i - width]! - luma[i + width]!);
    }
  }
  const lap = edges / ((x1 - x0 - 2) * (y1 - y0 - 2));
  return { light: mean, contrast, sharp: (lap / Math.max(contrast, 1)) * 40, bars: { x: bars.x / width, y: bars.y / height } };
}

/** One picture looked at for the sheet. */
export interface CheckSample {
  /** People clearly seen. */
  people: number;
  /** The dancer followed (or the largest person), when one was seen. */
  dancer: readonly Landmark[] | null;
  /** Width / height of the picture. */
  aspect: number;
  picture: PictureStats | null;
  pixelsW: number;
  pixelsH: number;
}

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};
const round = (value: number, places = 3) => Math.round(value * 10 ** places) / 10 ** places;

/** Gathers the sheet while a video is read. */
export class ChecksCollector {
  private readonly samples: CheckSample[] = [];
  private cuts = 0;
  /** Seconds of the video watched (jumps between stretches left out). */
  private watched = 0;
  private lastSec: number | null = null;
  private readonly heads: number[] = [];

  /** D-225: everybody who dances in one picture (D-240: `dancingIn`), counted close up. The pose reader finds only two of four small ones. */
  countHeads(people: number): void {
    this.heads.push(people);
  }

  get headsCounted(): number {
    return this.heads.length;
  }

  /**
   * A picture of the video (`cut`: the camera cut at it), every picture read. The caller leaves out
   * a change before the dancer was seen (D-178): a black screen or a title giving way to the dance.
   */
  time(seconds: number, cut: boolean): void {
    if (this.lastSec !== null) {
      const step = seconds - this.lastSec;
      if (step > 0 && step <= 1) this.watched += step;
    }
    this.lastSec = seconds;
    if (cut) this.cuts += 1;
  }

  add(sample: CheckSample): void {
    this.samples.push(sample);
  }

  get count(): number {
    return this.samples.length;
  }

  result(): ScanChecks {
    const samples = this.samples;
    const n = samples.length;
    const share = (count: number, of = n) => (of ? round(count / of) : 0);
    const withDancer = samples.filter((s) => s.dancer);
    const d = withDancer.length;
    const facings = withDancer.map((s) => (fromBehind(s.dancer!, s.aspect) ? 'back' : facing(s.dancer!, s.aspect)));
    const pictures = samples.flatMap((s) => (s.picture ? [s.picture] : []));
    const minutes = this.watched / 60;
    const heights = withDancer.flatMap((s) => {
      const height = dancerHeightIn(s.dancer!);
      return height === null ? [] : [height];
    });
    const pick = (values: number[], places: number) => {
      const value = median(values);
      return value === null ? null : round(value, places);
    };
    return {
      pictures: n,
      one: share(samples.filter((s) => s.people === 1).length),
      many: share(samples.filter((s) => s.people > 1).length),
      none: share(samples.filter((s) => s.people === 0).length),
      ...(this.heads.length > 0 ? { dancers: Math.round(median(this.heads)!), moving: true } : {}),
      body: share(withDancer.filter((s) => wholeBodySeen(s.dancer!, s.picture?.bars)).length, d),
      height: pick(heights, 3),
      light: pick(pictures.map((p) => p.light), 0),
      contrast: pick(pictures.map((p) => p.contrast), 0),
      front: share(facings.filter((f) => f === 'front').length, d),
      diagonal: share(facings.filter((f) => f === 'diagonal').length, d),
      side: share(facings.filter((f) => f === 'side').length, d),
      back: share(facings.filter((f) => f === 'back').length, d),
      covered: share(withDancer.filter((s) => limbsCovered(s.dancer!)).length, d),
      sharp: pick(pictures.map((p) => p.sharp), 2),
      pixelsW: Math.round(median(samples.map((s) => s.pixelsW)) ?? 0),
      pixelsH: Math.round(median(samples.map((s) => s.pixelsH)) ?? 0),
      cutsPerMin: minutes > 0 ? round(this.cuts / minutes, 2) : 0,
      seconds: Math.round(this.watched),
    };
  }
}

/** D-190: the dancer is seen from behind most of the time (a room filmed towards its mirror). */
export const mostlyBack = (checks: ScanChecks | null | undefined): boolean => (checks?.back ?? 0) > CHECK_LIMITS.back;

/** Whether each item of the sheet is good, worth a look, or bad. */
export function checkLevels(checks: ScanChecks): Record<CheckKey, CheckLevel> {
  const L = CHECK_LIMITS;
  const seenDancer = checks.pictures > 0 && checks.none < 1;
  const band = (value: number | null, okMin: number, okMax: number, warnMin: number, warnMax: number): CheckLevel =>
    value === null ? 'unknown' : value >= okMin && value <= okMax ? 'ok' : value >= warnMin && value <= warnMax ? 'warn' : 'bad';
  const atLeast = (value: number, ok: number, warn: number): CheckLevel => (value >= ok ? 'ok' : value >= warn ? 'warn' : 'bad');
  const atMost = (value: number, ok: number, warn: number): CheckLevel => (value <= ok ? 'ok' : value <= warn ? 'warn' : 'bad');
  const light = band(checks.light, L.light.okMin, L.light.okMax, L.light.warnMin, L.light.warnMax);
  const flat = checks.contrast !== null && checks.contrast < L.light.contrast;
  const picture: CheckLevel =
    checks.sharp === null ? 'unknown' : checks.pixelsH > 0 && checks.pixelsH < L.picture.pixels ? (checks.sharp >= L.picture.warn ? 'warn' : 'bad') : atLeast(checks.sharp, L.picture.ok, L.picture.warn);
  return {
    people: checks.pictures === 0 ? 'unknown' : checks.many > L.people.bad ? 'bad' : checks.one >= L.people.ok || (checks.moving === true && checks.one > 0 && checks.none <= L.people.empty) || (checks.one > 0 && checks.many <= L.people.others && checks.none <= L.people.empty) ? 'ok' : 'warn',
    body: seenDancer ? atLeast(checks.body, L.body.ok, L.body.warn) : 'unknown',
    size: band(checks.height, L.size.okMin, L.size.okMax, L.size.warnMin, L.size.warnMax),
    light: light === 'ok' && flat ? 'warn' : light,
    // D-179: turning is dancing, not a fault of the video: the figure is shown, without a verdict.
    // D-190: seen from behind most of the time is one.
    angle: !seenDancer ? 'unknown' : mostlyBack(checks) ? 'bad' : 'info',
    clothes: seenDancer ? atMost(checks.covered, L.clothes.ok, L.clothes.warn) : 'unknown',
    picture,
    cuts: checks.pictures === 0 ? 'unknown' : atMost(checks.cutsPerMin, L.cuts.ok, L.cuts.warn),
  };
}

/** Reads a stored sheet; undefined when absent or not well formed. */
export function readScanChecks(raw: unknown): ScanChecks | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const num = (value: unknown, max: number): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(value, max) : null);
  const share = (key: string) => num(r[key], 1);
  const pictures = num(r.pictures, 1_000_000);
  const shares = ['one', 'many', 'none', 'body', 'front', 'diagonal', 'side', 'covered'].map(share);
  if (pictures === null || shares.some((value) => value === null)) return undefined;
  const [one, many, none, body, front, diagonal, side, covered] = shares as number[];
  return {
    pictures: Math.round(pictures),
    one: one!,
    many: many!,
    none: none!,
    ...(num(r.dancers, 99) === null ? {} : { dancers: Math.round(num(r.dancers, 99)!) }),
    ...(r.moving === true ? { moving: true } : {}),
    body: body!,
    height: num(r.height, 2),
    light: num(r.light, 255),
    contrast: num(r.contrast, 255),
    front: front!,
    diagonal: diagonal!,
    side: side!,
    ...(share('back') === null ? {} : { back: share('back')! }),
    covered: covered!,
    sharp: num(r.sharp, 1000),
    pixelsW: Math.round(num(r.pixelsW, 100_000) ?? 0),
    pixelsH: Math.round(num(r.pixelsH, 100_000) ?? 0),
    cutsPerMin: num(r.cutsPerMin, 600) ?? 0,
    seconds: Math.round(num(r.seconds, 100_000) ?? 0),
  };
}
