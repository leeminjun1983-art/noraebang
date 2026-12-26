/**
 * D-109 — camera cuts and smoothing for learned choreography.
 *
 * Camera cuts: the same measure as PySceneDetect's content detector (BSD-3-Clause; the idea, not
 * its code): each picture is turned into hue, saturation and brightness, and the average change
 * of the three between two pictures (0–255) above a threshold is a cut. A dancer moving changes a
 * part of the picture; a new camera angle changes nearly all of it. The pictures here are 0.1 s
 * apart (not 1/30 s as in PySceneDetect), so a big fast dancer can change a lot: a cut must also
 * change most of the picture's areas.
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

/** Tells, picture by picture, where the camera cut to another shot. */
export class CutDetector {
  private previous: Uint8Array | null = null;
  /** `width`: pixels across the small pictures fed. */
  constructor(private readonly width: number) {}

  private lastCutSec = Number.NEGATIVE_INFINITY;
  /** Cuts found so far. */
  cuts = 0;

  /** One small picture (RGBA) at a time of the video; true when it starts a new shot. */
  feed(rgba: ArrayLike<number>, videoSec: number): boolean {
    const hsv = hsvOf(rgba);
    const before = this.previous;
    this.previous = hsv;
    if (!before || before.length !== hsv.length) return false;
    const change = contentChange(before, hsv, this.width);
    if (change.average < CUT_THRESHOLD || change.share < CUT_SHARE) return false;
    const close = videoSec - this.lastCutSec < CUT_MIN_GAP_SEC;
    this.lastCutSec = videoSec;
    if (close) return false;
    this.cuts += 1;
    return true;
  }

  /** Forget the last picture (the video was not seen for a while). */
  reset(): void {
    this.previous = null;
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
