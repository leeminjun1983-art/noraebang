import { ALIGN_HZ, pooledChroma, type AudioTrack } from './audio-align';

/**
 * D-147 — a music video that does not run beside the karaoke video with one start: a story before
 * or in the middle, a longer interlude, another version played a little faster. Both are heard as a
 * whole, and the way through that agrees best is found (Viterbi over the offsets): staying at an
 * offset is free, drifting by a step costs a little (another tempo), jumping costs a lot (a scene
 * put in or left out). The answer is a list of sections, each with its own offset.
 */

/** From this second of the karaoke video on, the video is `offsetSec` ahead of it. */
export interface TimeSection {
  fromSec: number;
  offsetSec: number;
}

/** Most sections kept for one video. */
export const SECTIONS_MAX = 60;
/** Offsets looked at, in seconds: a story before the song makes a music video longer, seldom shorter. */
export const SECTION_RANGE = { min: -60, max: 120 } as const;

const PER = 10;
const STEP = PER / ALIGN_HZ; // 0.2 s
/** Agreement is averaged over this much on both sides: one chord says little. */
const WINDOW = Math.round(2 / STEP);
const DRIFT_COST = 0.5;
const JUMP_COST = 12;
/** A new section once the offset has moved this far. */
const SECTION_STEP_SEC = 0.5;
/** A change of offset larger than this is a cut, not another tempo. */
const CUT_SEC = 1;

/**
 * When the answer is used. First values, set on made-up songs (tests); a person still confirms each
 * one. `margin`: over the best way found with the video moved to a wrong key, which shows how well
 * a way through music that does not belong together scores.
 */
export const SECTION_LIMITS = Object.freeze({ minMatch: 0.35, minMargin: 0.2, minCovered: 0.7, maxCuts: 8 });

export interface SectionResult {
  sections: TimeSection[];
  /** Agreement along the way found (−1 … 1). */
  match: number;
  margin: number;
  /** Share of the song that agrees at least minMatch. */
  covered: number;
  cuts: number;
  /** Clear enough to be offered to the operator. */
  clear: boolean;
}

interface Way {
  score: number;
  path: Int16Array;
  fit: Float32Array;
}

function wayThrough(karaoke: Float32Array[], video: Float32Array[], startK: number, startV: number, shift: number): Way {
  const T = karaoke.length;
  const low = Math.round(SECTION_RANGE.min / STEP);
  const N = Math.round(SECTION_RANGE.max / STEP) - low + 1;
  const lead = Math.round((startK - startV) / STEP);
  // Agreement of each moment at each offset, then averaged along the song.
  const fit = new Float32Array(T * N);
  for (let o = 0; o < N; o += 1) {
    const sums = new Float32Array(T + 1);
    for (let t = 0; t < T; t += 1) {
      const k = karaoke[t]!;
      const v = video[t + lead + low + o];
      let dot = 0;
      if (v) for (let c = 0; c < 12; c += 1) dot += k[c]! * v[(c + shift) % 12]!;
      sums[t + 1] = sums[t]! + dot;
    }
    for (let t = 0; t < T; t += 1) {
      const a = Math.max(0, t - WINDOW);
      const b = Math.min(T, t + WINDOW + 1);
      fit[t * N + o] = (sums[b]! - sums[a]!) / (b - a);
    }
  }
  let before = new Float32Array(N);
  let now = new Float32Array(N);
  const from = new Int16Array(T * N);
  for (let t = 0; t < T; t += 1) {
    let best = 0;
    for (let o = 1; o < N; o += 1) if (before[o]! > before[best]!) best = o;
    const jump = before[best]! - JUMP_COST;
    for (let o = 0; o < N; o += 1) {
      let value = before[o]!;
      let source = o;
      if (o > 0 && before[o - 1]! - DRIFT_COST > value) {
        value = before[o - 1]! - DRIFT_COST;
        source = o - 1;
      }
      if (o < N - 1 && before[o + 1]! - DRIFT_COST > value) {
        value = before[o + 1]! - DRIFT_COST;
        source = o + 1;
      }
      if (jump > value) {
        value = jump;
        source = best;
      }
      now[o] = value + fit[t * N + o]!;
      from[t * N + o] = source;
    }
    [before, now] = [now, before];
  }
  let at = 0;
  for (let o = 1; o < N; o += 1) if (before[o]! > before[at]!) at = o;
  const score = before[at]! / T;
  const path = new Int16Array(T);
  const along = new Float32Array(T);
  for (let t = T - 1; t >= 0; t -= 1) {
    path[t] = at;
    along[t] = fit[t * N + at]!;
    at = from[t * N + at]!;
  }
  return { score, path, fit: along };
}

/** The sections of `video` against `karaoke`, both heard from (about) their start to their end; null when there is too little to compare. */
export function alignSections(video: AudioTrack, karaoke: AudioTrack): SectionResult | null {
  const kc = pooledChroma(karaoke, PER);
  const vc = pooledChroma(video, PER);
  // Half a minute at least: anything shorter is no song.
  if (kc.length < 30 / STEP || vc.length < 30 / STEP) return null;
  const ways = Array.from({ length: 12 }, (_, shift) => wayThrough(kc, vc, karaoke.startSec, video.startSec, shift));
  const best = ways.reduce((a, b) => (b.score > a.score ? b : a));
  const second = Math.max(...ways.filter((way) => way !== best).map((way) => way.score));
  const offsetOf = (t: number) => (best.path[t]! + Math.round(SECTION_RANGE.min / STEP)) * STEP;
  const round = (value: number) => Math.round(value * 100) / 100;
  const sections: TimeSection[] = [{ fromSec: 0, offsetSec: round(offsetOf(0)) }];
  let cuts = 0;
  let sum = 0;
  let agreeing = 0;
  for (let t = 0; t < kc.length; t += 1) {
    sum += best.fit[t]!;
    if (best.fit[t]! >= SECTION_LIMITS.minMatch) agreeing += 1;
    if (t > 0 && Math.abs(offsetOf(t) - offsetOf(t - 1)) > CUT_SEC) cuts += 1;
    const change = offsetOf(t) - sections[sections.length - 1]!.offsetSec;
    if (Math.abs(change) < SECTION_STEP_SEC) continue;
    // Another tempo goes on drifting the same way: a little ahead of it, so the error stays even on both sides.
    const ahead = Math.abs(change) > CUT_SEC ? 0 : Math.sign(change) * STEP;
    sections.push({ fromSec: round(karaoke.startSec + t * STEP), offsetSec: round(offsetOf(t) + ahead) });
  }
  const match = sum / kc.length;
  const margin = best.score - second;
  const covered = agreeing / kc.length;
  const clear = match >= SECTION_LIMITS.minMatch && margin >= SECTION_LIMITS.minMargin && covered >= SECTION_LIMITS.minCovered && cuts <= SECTION_LIMITS.maxCuts && sections.length <= SECTIONS_MAX;
  return { sections, match: round(match), margin: round(margin), covered: round(covered), cuts, clear };
}

/** How far ahead the video is at a moment of the karaoke video; `fallback` without sections. */
export function sectionOffset(sections: readonly TimeSection[], atSec: number, fallback = 0): number {
  let offset = sections[0]?.offsetSec ?? fallback;
  for (const section of sections) {
    if (section.fromSec > atSec) break;
    offset = section.offsetSec;
  }
  return offset;
}

/** Reads stored or received sections: in order, within range; [] when not well formed. */
export function readSections(raw: unknown): TimeSection[] {
  if (!Array.isArray(raw) || raw.length > SECTIONS_MAX) return [];
  const out: TimeSection[] = [];
  for (const item of raw as unknown[]) {
    const s = item as Partial<TimeSection> | null;
    if (typeof s?.fromSec !== 'number' || typeof s.offsetSec !== 'number' || !(s.fromSec >= 0) || !(Math.abs(s.offsetSec) <= 600)) return [];
    if (out.length > 0 && s.fromSec <= out[out.length - 1]!.fromSec) return [];
    out.push({ fromSec: s.fromSec, offsetSec: s.offsetSec });
  }
  return out;
}
