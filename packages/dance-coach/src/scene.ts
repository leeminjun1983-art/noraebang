/**
 * D-109 — camera cuts and smoothing for learned choreography.
 *
 * Camera cuts: the same measure as PySceneDetect's content detector (BSD-3-Clause; the idea, not
 * its code): each picture is turned into hue, saturation and brightness, and the average change
 * of the three between two pictures (0–255) above a threshold is a cut. A dancer moving changes a
 * part of the picture; a new camera angle changes nearly all of it. The pictures here are 0.1 s
 * apart (not 1/30 s as in PySceneDetect), so a big fast dancer can change a lot: a cut must also
 * change most of the picture's areas. What a flash, a lamp or a shaking camera changes is told
 * from a cut by the pictures around it (D-179, see CutDetector).
 *
 * Smoothing: the One Euro filter (Casiez, Roussel and Vogel, CHI 2012): little smoothing where a
 * value moves fast (a real move is not dulled), much where it barely moves (the shaking of a
 * misread joint is). Run forwards and backwards and averaged, so that it adds no delay.
 */

/** Average hue, saturation and brightness change (0–255) above which two pictures are different shots (PySceneDetect's default). */
export const CUT_THRESHOLD = 27;
/** ... and change at least this share of the picture's areas (an 8 × 6 grid) by half the threshold or more. */
export const CUT_SHARE = 0.6;
const GRID_X = 8;
const GRID_Y = 6;
/** Two cuts closer than this are one (a dissolve or a flash spans a few pictures). */
export const CUT_MIN_GAP_SEC = 0.5;

/** Hue (0–179, as OpenCV), saturation and value (0–255) of every pixel of RGBA picture data. */
export function hsvOf(rgba: ArrayLike<number>): Uint8Array {
  const pixels = Math.floor(rgba.length / 4);
  const out = new Uint8Array(pixels * 3);
  for (let i = 0; i < pixels; i += 1) {
    const r = rgba[i * 4]!;
    const g = rgba[i * 4 + 1]!;
    const b = rgba[i * 4 + 2]!;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    let hue = 0;
    if (delta > 0) {
      if (max === r) hue = ((g - b) / delta) % 6;
      else if (max === g) hue = (b - r) / delta + 2;
      else hue = (r - g) / delta + 4;
      hue *= 30;
      if (hue < 0) hue += 180;
    }
    out[i * 3] = Math.round(hue) % 180;
    out[i * 3 + 1] = max === 0 ? 0 : Math.round((delta / max) * 255);
    out[i * 3 + 2] = max;
  }
  return out;
}

/**
 * The average change of hue, saturation and brightness between two pictures of the same size
 * (0–255), and the share of the picture's areas changed by at least half the threshold.
 */
export function contentChange(a: Uint8Array, b: Uint8Array, width: number): { average: number; share: number } {
  if (a.length !== b.length || a.length === 0 || width <= 0) return { average: 0, share: 0 };
  const pixels = a.length / 3;
  const height = Math.floor(pixels / width);
  const cells = new Float64Array(GRID_X * GRID_Y);
  const counts = new Float64Array(GRID_X * GRID_Y);
  let total = 0;
  for (let p = 0; p < pixels; p += 1) {
    // Hue goes round (179 and 0 are neighbours), and counts little where the colour is nearly grey or nearly black.
    const hueGap = Math.abs(a[p * 3]! - b[p * 3]!);
    const hue = Math.min(hueGap, 180 - hueGap) * Math.min(1, Math.min(a[p * 3 + 1]!, b[p * 3 + 1]!) / 32) * Math.min(1, Math.min(a[p * 3 + 2]!, b[p * 3 + 2]!) / 32);
    const change = (hue + Math.abs(a[p * 3 + 1]! - b[p * 3 + 1]!) + Math.abs(a[p * 3 + 2]! - b[p * 3 + 2]!)) / 3;
    total += change;
    const cx = Math.min(GRID_X - 1, Math.floor(((p % width) / width) * GRID_X));
    const cy = Math.min(GRID_Y - 1, Math.floor((Math.floor(p / width) / Math.max(1, height)) * GRID_Y));
    cells[cy * GRID_X + cx]! += change;
    counts[cy * GRID_X + cx]! += 1;
  }
  let changed = 0;
  let used = 0;
  for (let c = 0; c < cells.length; c += 1) {
    if (!counts[c]) continue;
    used += 1;
    if (cells[c]! / counts[c]! >= CUT_THRESHOLD / 2) changed += 1;
  }
  return { average: total / pixels, share: used ? changed / used : 0 };
}

/** Darker than this (0–255) everywhere: a bar beside or above the video, not the video. */
const BAR_LEVEL = 12;

/**
 * D-179: the black bars the player puts beside an upright or 4:3 video (and above a wide one), in
 * pixels of each side. They are the same on both sides, so the narrower one counts: a dark stage
 * on one side only is part of the video. `level`: the brightness of a pixel.
 */
export function blackBars(level: (index: number) => number, width: number, height: number): { x: number; y: number } {
  const dark = (index: number) => level(index) < BAR_LEVEL;
  const column = (x: number) => {
    for (let y = 0; y < height; y += 1) if (!dark(y * width + x)) return false;
    return true;
  };
  const row = (y: number) => {
    for (let x = 0; x < width; x += 1) if (!dark(y * width + x)) return false;
    return true;
  };
  // An all black picture has no bars; a video is never narrower than about an eighth of the player.
  let x = 0;
  while (x < width * 0.44 && column(x) && column(width - 1 - x)) x += 1;
  let y = 0;
  while (y < height * 0.44 && row(y) && row(height - 1 - y)) y += 1;
  if (y === 0 && width - 2 * x > height) {
    const wide = barsWithSigns(dark, width, height);
    if (wide > 0) return { x: wide, y: 0 };
  }
  return { x: x >= width * 0.44 ? 0 : x, y: y >= height * 0.44 ? 0 : y };
}

/** A column of a bar is dark in this share of its height at least: the player's own signs stand in the rest. */
const BAR_DARK = 0.7;

/**
 * D-186: beside a Shorts video the player writes its logo, the title and its buttons on the bars, so
 * they are not all dark. Such bars are told by what they leave: an upright picture in the middle that
 * is not dark at both of its edges (a dark stage around a dancer has no such edges). 0: none.
 */
function barsWithSigns(dark: (index: number) => boolean, width: number, height: number): number {
  const share = (x: number) => {
    let count = 0;
    for (let y = 0; y < height; y += 1) if (dark(y * width + x)) count += 1;
    return count / height;
  };
  const side = (at: (x: number) => number) => {
    let x = 0;
    while (x < width * 0.44 && share(at(x)) >= BAR_DARK) x += 1;
    // One column on: the first one of the video may be blurred into the bar.
    return x < width * 0.44 && share(at(x + 1)) < 1 - BAR_DARK ? x : 0;
  };
  const left = side((x) => x);
  const right = side((x) => width - 1 - x);
  const x = Math.min(left, right);
  return Math.abs(left - right) <= Math.max(1, width * 0.01) && width - 2 * x <= height * 0.9 ? x : 0;
}

/** One picture without its bars, as hsvOf gives it. */
function inside(hsv: Uint8Array, width: number, height: number, bars: { x: number; y: number }): Uint8Array {
  if (bars.x === 0 && bars.y === 0) return hsv;
  const w = width - 2 * bars.x;
  const h = height - 2 * bars.y;
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y += 1) {
    const from = ((y + bars.y) * width + bars.x) * 3;
    out.set(hsv.subarray(from, from + w * 3), y * w * 3);
  }
  return out;
}

/** How far a picture is looked for beside its old place (pixels of the small picture). */
const SHIFT_X = 5;
const SHIFT_Y = 3;

/**
 * How alike two pictures are in where they are bright and dark (1: the same), at the best place
 * within a small shift. A lamp, a flash or a hand that shakes the camera leaves that much the same;
 * another shot does not.
 */
export function likeness(a: Uint8Array, b: Uint8Array, width: number): number {
  const height = Math.floor(a.length / 3 / width);
  let best = -1;
  for (let dy = -SHIFT_Y; dy <= SHIFT_Y; dy += 1) {
    for (let dx = -SHIFT_X; dx <= SHIFT_X; dx += 1) {
      let n = 0;
      let sa = 0;
      let sb = 0;
      let saa = 0;
      let sbb = 0;
      let sab = 0;
      for (let y = Math.max(0, -dy); y < Math.min(height, height - dy); y += 1) {
        for (let x = Math.max(0, -dx); x < Math.min(width, width - dx); x += 1) {
          const u = a[(y * width + x) * 3 + 2]!;
          const v = b[((y + dy) * width + x + dx) * 3 + 2]!;
          n += 1;
          sa += u;
          sb += v;
          saa += u * u;
          sbb += v * v;
          sab += u * v;
        }
      }
      if (n === 0) continue;
      const spread = (saa - (sa * sa) / n) * (sbb - (sb * sb) / n);
      // A flat picture (black, a plain card) is like no other.
      if (spread > 1) best = Math.max(best, (sab - (sa * sb) / n) / Math.sqrt(spread));
    }
  }
  return best;
}

/** From this likeness on it is the same shot. */
const SAME_SHOT = 0.76;
/** A change this large (0–255) may be a cut; the pictures around it tell the rest (D-179; it was CUT_THRESHOLD alone). */
const CUT_MAYBE = 20;
/** Pictures seen after a change before it is called a cut. */
const CUT_AHEAD = 3;
/** The pictures around a cut change less: the second largest of their changes is at most this share of the cut's. */
const CUT_ALONE = 0.42;
/** ... and the change stays: across it, this share of the change at least is still there. */
const CUT_STAYS = 0.7;

/**
 * Tells, picture by picture, where the camera cut to another shot. D-179: the bars beside the video
 * are left out, and a flash, a lamp or a shaking camera is told from a cut by the pictures around
 * it: a cut stands alone, stays, and shows something else. So it is known CUT_AHEAD pictures later;
 * until then it is `pending`. Pictures up to 0.1 s apart work; at 0.3 s every sway looks like a cut.
 */
export class CutDetector {
  private seen: Array<{ hsv: Uint8Array; sec: number; average: number; share: number; maybe: boolean }> = [];
  /** `width`: pixels across the small pictures fed. */
  constructor(private readonly width: number) {}

  /** Video time of the last cut found. */
  lastCutSec = Number.NEGATIVE_INFINITY;
  /** Cuts found so far. */
  cuts = 0;

  /** The picture just fed may belong to another shot: known in a few pictures. */
  get pending(): boolean {
    return this.seen.slice(-CUT_AHEAD).some((one) => one.maybe);
  }

  /** The change between two pictures without the bars both have, and how alike they are. */
  private between(a: Uint8Array, b: Uint8Array): { average: number; share: number; alike: () => number } {
    const height = Math.floor(a.length / 3 / this.width);
    const bars = blackBars((i) => Math.max(a[i * 3 + 2]!, b[i * 3 + 2]!), this.width, height);
    const width = this.width - 2 * bars.x;
    const before = inside(a, this.width, height, bars);
    const after = inside(b, this.width, height, bars);
    return { ...contentChange(before, after, width), alike: () => likeness(before, after, width) };
  }

  /** The changes of the pictures around the one at `index` are small beside its own. */
  private alone(index: number): boolean {
    const around = this.seen
      .slice(Math.max(0, index - CUT_AHEAD), index + 1 + CUT_AHEAD)
      .filter((one) => one !== this.seen[index])
      .map((one) => one.average)
      .sort((x, y) => y - x);
    return (around[1] ?? 0) <= this.seen[index]!.average * CUT_ALONE;
  }

  /** One small picture (RGBA) at a time of the video; true when it is known that a new shot started CUT_AHEAD pictures ago. */
  feed(rgba: ArrayLike<number>, videoSec: number): boolean {
    const hsv = hsvOf(rgba);
    const before = this.seen[this.seen.length - 1];
    if (before && before.hsv.length !== hsv.length) this.seen = [];
    const change = before && before.hsv.length === hsv.length ? this.between(before.hsv, hsv) : null;
    const one = { hsv, sec: videoSec, average: change?.average ?? 0, share: change?.share ?? 0, maybe: false };
    this.seen.push(one);
    if (this.seen.length > 2 * CUT_AHEAD + 2) this.seen.shift();
    const last = this.seen.length - 1;
    one.maybe = one.average >= CUT_MAYBE && one.share >= CUT_SHARE && this.alone(last);

    const at = last - CUT_AHEAD;
    const candidate = this.seen[at];
    if (!candidate?.maybe) return false;
    candidate.maybe = false;
    if (!this.alone(at)) return false;
    // From before the change (one picture more: it may be spread over two) to now.
    const across = this.between(this.seen[Math.max(0, at - 2)]!.hsv, hsv);
    if (across.average < candidate.average * CUT_STAYS || across.share < CUT_SHARE || across.alike() >= SAME_SHOT) return false;
    return this.count(candidate.sec);
  }

  private count(videoSec: number): boolean {
    const close = videoSec - this.lastCutSec < CUT_MIN_GAP_SEC;
    this.lastCutSec = videoSec;
    if (close) return false;
    this.cuts += 1;
    return true;
  }

  /** Forget the last pictures (the video was not seen for a while). */
  reset(): void {
    this.seen = [];
  }
}

/** After the player moved on the page, the shared tab may show it at its old place for this long. */
export const MOVED_SETTLE_MS = 500;

/**
 * D-178: whether the player just moved on the page (the operator scrolled, the window changed). The
 * shared picture comes a moment late, so what is cut out of it is off the player: no camera cut.
 */
export class BoxWatch {
  private last: { left: number; top: number; width: number; height: number } | null = null;
  private until = 0;

  moved(box: { left: number; top: number; width: number; height: number }, nowMs: number): boolean {
    const last = this.last;
    this.last = { left: box.left, top: box.top, width: box.width, height: box.height };
    if (!last || Math.max(Math.abs(last.left - box.left), Math.abs(last.top - box.top), Math.abs(last.width - box.width), Math.abs(last.height - box.height)) > 1) this.until = nowMs + MOVED_SETTLE_MS;
    return nowMs < this.until;
  }
}

export interface OneEuroOptions {
  /** Hz: the cut-off frequency of a value at rest (lower: smoother, more lag). */
  minCutoff: number;
  /** How much the cut-off rises with speed (per unit of the value per second). */
  beta: number;
  /** Hz: the cut-off frequency of the speed estimate. */
  dCutoff: number;
}

/** For joint angles in degrees at 10 frames a second (first values, tuned on synthetic shaking). */
export const ONE_EURO_DEGREES: OneEuroOptions = { minCutoff: 1.2, beta: 0.008, dCutoff: 1 };

const alpha = (cutoff: number, dt: number): number => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
};

/** The One Euro filter over equally spaced values, in one direction. */
export function oneEuro(values: readonly number[], fps: number, options: OneEuroOptions = ONE_EURO_DEGREES): number[] {
  const dt = 1 / fps;
  const out: number[] = [];
  let x = values[0] ?? 0;
  let dx = 0;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i]!;
    if (i === 0) {
      out.push(value);
      continue;
    }
    const rawSpeed = (value - x) / dt;
    dx += alpha(options.dCutoff, dt) * (rawSpeed - dx);
    const cutoff = options.minCutoff + options.beta * Math.abs(dx);
    x += alpha(cutoff, dt) * (value - x);
    out.push(x);
  }
  return out;
}

/** The One Euro filter run forwards and backwards and averaged: smooth, without delay. */
export function oneEuroBoth(values: readonly number[], fps: number, options: OneEuroOptions = ONE_EURO_DEGREES): number[] {
  if (values.length < 3) return [...values];
  const forward = oneEuro(values, fps, options);
  const backward = oneEuro([...values].reverse(), fps, options).reverse();
  return forward.map((value, i) => (value + backward[i]!) / 2);
}
