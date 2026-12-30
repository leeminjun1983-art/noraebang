/**
 * D-120 — finds where a learned dance starts in a noraebang video from the sound of the two.
 *
 * The operator decided (2026-12-21) that the timing of a learned dance against its noraebang
 * video is found from the sound: the official player plays a stretch of each, the shared tab's
 * sound is turned into features on the operator's computer (pitch classes and onsets, see the
 * admin's audio-features), and only the resulting number of seconds is kept. Nothing here
 * touches sound: it compares two feature tracks.
 *
 * The noraebang video is usually a backing track (no singer, another recording, maybe in another
 * key) with an intro of another length, so:
 *   1. pitch classes (chroma), compared in all 12 keys, find the offset roughly (0.1 s steps);
 *   2. onsets (where notes and beats strike) refine it to 0.02 s;
 *   3. it is only sure when the best match clearly beats every other (a chorus repeats, so a
 *      second offset may match almost as well) and the parts of the stretch agree on it.
 *
 * `offsetSec` follows the stored link (D-113): time in the dance video = time in the noraebang
 * video + offsetSec.
 */

/** Feature frames per second of the video. */
export const ALIGN_HZ = 50;
/** The offsets searched, in seconds either way. */
export const ALIGN_RANGE_SEC = 30;

/** A track of features on a fixed grid of the video's own time (ALIGN_HZ a second). */
export interface AudioTrack {
  /** Video time of the first frame, in seconds. */
  startSec: number;
  /** 12 pitch classes per frame. */
  chroma: Float32Array;
  /** Onset strength per frame (0 where nothing was heard). */
  onset: Float32Array;
}

/** One reading of the sound, at a time of the video. */
export interface AudioSample {
  videoSec: number;
  chroma: ArrayLike<number>;
  onset: number;
}

/** Frames without a reading this many in a row or fewer are filled in from their neighbours. */
const MAX_GAP_FRAMES = 5;

export const trackFrames = (track: AudioTrack): number => track.onset.length;

/**
 * Puts readings on the fixed grid (nearest reading within one frame; gaps stay empty). Readings
 * come at the sound card's pace, a little irregular against the video's time.
 */
export function toTrack(samples: readonly AudioSample[]): AudioTrack | null {
  const sorted = samples.filter((s) => Number.isFinite(s.videoSec) && s.chroma.length === 12).sort((a, b) => a.videoSec - b.videoSec);
  if (sorted.length < ALIGN_HZ) return null;
  const startSec = Math.ceil(sorted[0]!.videoSec * ALIGN_HZ) / ALIGN_HZ;
  const n = Math.floor((sorted[sorted.length - 1]!.videoSec - startSec) * ALIGN_HZ) + 1;
  if (n < ALIGN_HZ) return null;
  const chroma = new Float32Array(n * 12);
  const onset = new Float32Array(n);
  const weight = new Float32Array(n);
  for (const s of sorted) {
    const i = Math.round((s.videoSec - startSec) * ALIGN_HZ);
    if (i < 0 || i >= n) continue;
    for (let c = 0; c < 12; c += 1) chroma[i * 12 + c]! += Number(s.chroma[c]) || 0;
    onset[i]! += Number.isFinite(s.onset) ? s.onset : 0;
    weight[i]! += 1;
  }
  for (let i = 0; i < n; i += 1) {
    if (weight[i]! > 1) {
      for (let c = 0; c < 12; c += 1) chroma[i * 12 + c]! /= weight[i]!;
      onset[i]! /= weight[i]!;
    }
  }
  // Readings come about every 21 ms of sound, which is every 42 ms of a video played at 2×: a
  // frame without one takes the line between its neighbours (short gaps only; a long one, the
  // video loading more, stays empty).
  let before = -1;
  for (let i = 0; i < n; i += 1) {
    if (weight[i]! === 0) continue;
    if (before >= 0 && i - before > 1 && i - before <= MAX_GAP_FRAMES) {
      for (let g = before + 1; g < i; g += 1) {
        const t = (g - before) / (i - before);
        for (let c = 0; c < 12; c += 1) chroma[g * 12 + c] = chroma[before * 12 + c]! * (1 - t) + chroma[i * 12 + c]! * t;
        onset[g] = onset[before]! * (1 - t) + onset[i]! * t;
      }
    }
    before = i;
  }
  return { startSec, chroma, onset };
}

/** Chroma averaged over `per` frames and made unit length (empty frames stay zero). */
export function pooledChroma(track: AudioTrack, per: number): Float32Array[] {
  const n = Math.floor(trackFrames(track) / per);
  const out: Float32Array[] = [];
  for (let k = 0; k < n; k += 1) {
    const v = new Float32Array(12);
    for (let i = k * per; i < (k + 1) * per; i += 1) for (let c = 0; c < 12; c += 1) v[c]! += track.chroma[i * 12 + c]!;
    // Pitch classes as they stand out from the frame's own mean (a loud drum lifts them all).
    let mean = 0;
    for (let c = 0; c < 12; c += 1) mean += v[c]! / 12;
    let norm = 0;
    for (let c = 0; c < 12; c += 1) {
      v[c] = v[c]! - mean;
      norm += v[c]! * v[c]!;
    }
    norm = Math.sqrt(norm);
    if (norm > 1e-9) for (let c = 0; c < 12; c += 1) v[c]! /= norm;
    else v.fill(0);
    out.push(v);
  }
  return out;
}

const COARSE_PER = 5; // 10 chroma frames a second
const COARSE_STEP = COARSE_PER / ALIGN_HZ; // 0.1 s
/** The onset refinement searches ±0.16 s (8 steps of 0.02 s) around the rough offset. */
const FINE_STEPS = 8;

/**
 * Chroma agreement of the dance stretch [from, to) (pooled frame indexes) with the noraebang
 * track at each offset, in key `shift` (the noraebang track's pitch classes moved up by it).
 * NaN where too little of the stretch has a counterpart.
 */
function chromaCurve(dance: Float32Array[], karaoke: Float32Array[], danceStart: number, karaokeStart: number, offsets: readonly number[], shift: number, from = 0, to = dance.length): Float64Array {
  const curve = new Float64Array(offsets.length);
  const length = to - from;
  for (let o = 0; o < offsets.length; o += 1) {
    let sum = 0;
    let count = 0;
    for (let i = from; i < to; i += 1) {
      const d = dance[i]!;
      // dance time = karaoke time + offset
      const karaokeSec = danceStart + i * COARSE_STEP - offsets[o]!;
      const j = Math.round((karaokeSec - karaokeStart) / COARSE_STEP);
      const k = karaoke[j];
      if (!k) continue;
      let dot = 0;
      for (let c = 0; c < 12; c += 1) dot += d[c]! * k[(c + shift) % 12]!;
      sum += dot;
      count += 1;
    }
    curve[o] = count >= length * 0.7 ? sum / count : Number.NaN;
  }
  return curve;
}

/** Onsets made comparable: the change from the local mean, in units of the track's spread. */
function normalizedOnsets(track: AudioTrack): Float32Array {
  const n = trackFrames(track);
  const out = new Float32Array(n);
  let mean = 0;
  for (let i = 0; i < n; i += 1) mean += track.onset[i]! / n;
  let spread = 0;
  for (let i = 0; i < n; i += 1) spread += (track.onset[i]! - mean) ** 2 / n;
  spread = Math.sqrt(spread);
  if (!(spread > 1e-9)) return out;
  for (let i = 0; i < n; i += 1) out[i] = (track.onset[i]! - mean) / spread;
  return out;
}

/** Onset agreement (a correlation, −1 … 1) at one offset. */
function onsetAgreement(dance: Float32Array, karaoke: Float32Array, danceStart: number, karaokeStart: number, offset: number): number {
  let sum = 0;
  let dd = 0;
  let kk = 0;
  let count = 0;
  for (let i = 0; i < dance.length; i += 1) {
    const j = Math.round((danceStart + i / ALIGN_HZ - offset - karaokeStart) * ALIGN_HZ);
    if (j < 0 || j >= karaoke.length) continue;
    sum += dance[i]! * karaoke[j]!;
    dd += dance[i]! * dance[i]!;
    kk += karaoke[j]! * karaoke[j]!;
    count += 1;
  }
  if (count < dance.length * 0.7 || !(dd > 0) || !(kk > 0)) return Number.NaN;
  return sum / Math.sqrt(dd * kk);
}

export interface AlignResult {
  offsetSec: number;
  /** Chroma agreement at the offset (−1 … 1). */
  match: number;
  /** How much better the offset matches than the best other one (more than a second away). */
  margin: number;
  /** Onset correlation at the offset after refining (−1 … 1). */
  onsets: number;
  /** Parts of the dance stretch (of ALIGN_PARTS) whose own best offset agrees. */
  agreeing: number;
  /** Semitones the noraebang video is moved (0 … 11) to match. */
  keyShift: number;
  /** Clear enough to be used without the operator. */
  sure: boolean;
}

export const ALIGN_PARTS = 3;
/**
 * Thresholds for a sure answer. Set from synthetic tracks (tests) and to be checked on real videos
 * (step ⑤ of the restructuring): below them the offset is only suggested to the operator.
 */
export const ALIGN_LIMITS = Object.freeze({ minMatch: 0.35, minMargin: 0.06, minOnsets: 0.2, partTolerance: 0.3 });

/**
 * D-187 — an answer that is not sure, but no chance either: parts of the stretch say the same, or it
 * clearly beats every other start. Two different songs give some best start too: that is no guess.
 */
export const credibleStart = (result: AlignResult): boolean =>
  result.sure || result.agreeing >= ALIGN_PARTS - 1 || (result.match >= ALIGN_LIMITS.minMatch && result.margin >= ALIGN_LIMITS.minMargin);

/**
 * The offset of `dance` against `karaoke` (dance time = karaoke time + offset), searched within
 * `range` (seconds, default ±ALIGN_RANGE_SEC). Null when the tracks are too short or overlap too little.
 */
export function alignTracks(dance: AudioTrack, karaoke: AudioTrack, range: { min?: number; max?: number } = {}): AlignResult | null {
  const min = range.min ?? -ALIGN_RANGE_SEC;
  const max = range.max ?? ALIGN_RANGE_SEC;
  const dc = pooledChroma(dance, COARSE_PER);
  const kc = pooledChroma(karaoke, COARSE_PER);
  if (dc.length < 30 || kc.length < 30) return null;
  const offsets: number[] = [];
  for (let o = Math.round(min / COARSE_STEP); o <= Math.round(max / COARSE_STEP); o += 1) offsets.push(Math.round(o * COARSE_STEP * 1000) / 1000);
  // 1. The key, then the rough offset.
  let best = { shift: 0, index: -1, value: Number.NEGATIVE_INFINITY };
  const curves: Float64Array[] = [];
  for (let shift = 0; shift < 12; shift += 1) {
    const c = chromaCurve(dc, kc, dance.startSec, karaoke.startSec, offsets, shift);
    curves.push(c);
    for (let o = 0; o < c.length; o += 1) if (c[o]! > best.value) best = { shift, index: o, value: c[o]! };
  }
  if (best.index < 0) return null;
  const rough = offsets[best.index]!;
  // The best other offset, in any key (another key at another offset is another answer too).
  // Nothing to compare with (a narrow search) leaves the margin at 0: not sure.
  let second = Number.NEGATIVE_INFINITY;
  for (const c of curves) for (let o = 0; o < c.length; o += 1) if (Math.abs(offsets[o]! - rough) > 1 && c[o]! > second) second = c[o]!;
  const margin = Number.isFinite(second) ? best.value - second : 0;
  // 2. Refined on the onsets, close to the rough offset only: beats repeat, so one beat away the
  // onsets match almost as well (a beat is 0.4 s at 150 per minute); the chroma says which beat.
  const dOn = normalizedOnsets(dance);
  const kOn = normalizedOnsets(karaoke);
  let fine = { offset: rough, value: onsetAgreement(dOn, kOn, dance.startSec, karaoke.startSec, rough) };
  for (let step = -FINE_STEPS; step <= FINE_STEPS; step += 1) {
    const offset = Math.round((rough + step / ALIGN_HZ) * 1000) / 1000;
    const value = onsetAgreement(dOn, kOn, dance.startSec, karaoke.startSec, offset);
    if (value > fine.value || !Number.isFinite(fine.value)) fine = { offset, value };
  }
  // 3. Each part of the stretch on its own.
  let agreeing = 0;
  const part = Math.floor(dc.length / ALIGN_PARTS);
  for (let p = 0; p < ALIGN_PARTS; p += 1) {
    const c = chromaCurve(dc, kc, dance.startSec, karaoke.startSec, offsets, best.shift, p * part, (p + 1) * part);
    let at = -1;
    for (let o = 0; o < c.length; o += 1) if (Number.isFinite(c[o]!) && (at < 0 || c[o]! > c[at]!)) at = o;
    if (at >= 0 && Math.abs(offsets[at]! - rough) <= ALIGN_LIMITS.partTolerance) agreeing += 1;
  }
  const onsets = Number.isFinite(fine.value) ? fine.value : 0;
  const sure =
    best.value >= ALIGN_LIMITS.minMatch && margin >= ALIGN_LIMITS.minMargin && onsets >= ALIGN_LIMITS.minOnsets && agreeing === ALIGN_PARTS;
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return { offsetSec: round(fine.offset), match: round(best.value), margin: round(margin), onsets: round(onsets), agreeing, keyShift: best.shift, sure };
}

export interface WholeAlign {
  offsetSec: number;
  match: number;
  margin: number;
  /** Parts of the song whose own best start is this one. */
  agreeing: number;
  /** A part of the song has clearly another start: something was cut out or put in there. */
  drifts: boolean;
  sure: boolean;
}

/**
 * D-216 — when a start found by hearing both videos from beginning to end is sure. Measured on 20
 * real videos (the first minute of each, at normal and double speed): the right start had a margin
 * of 0.06 to 0.30 and at least two of three parts agreeing; of 299 pairs that do not belong
 * together none had more than 0.043. A stretch of 20 s was not enough: in
 * WANNABE it gave the next phrase, 15.7 s off.
 */
export const WHOLE_LIMITS = Object.freeze({ minMatch: 0.15, minMargin: 0.05, minParts: 2, driftGain: 0.12 });

/** How far a part is looked for to either side: a scene put in is seldom longer. */
const DRIFT_STEPS = Math.round(40 / COARSE_STEP);

/**
 * D-237: both ends of the song are told by themselves: whatever was put in or cut out between them, one
 * of the two is elsewhere. In thirds of the video it went unseen: a longer arrangement leaves little of its last
 * third beside the song, and that third was passed over. `edge`: titles, credits and the fading out.
 */
const ENDS = Object.freeze({ seconds: 30, short: 15, edge: 5, overrun: 15, share: 0.5 });

/** D-237: how much longer the video goes on than the song it starts with. A few seconds of ending are usual, a quarter of a minute may be another arrangement. */
export const goesOn = (videoSeconds: number, songSeconds: number, offsetSec: number): boolean => videoSeconds - offsetSec - songSeconds > ENDS.overrun;

/** Are both ends of the song where the start says? `unheard`: it could not be told, which is no yes. */
function endsOf(vc: Float32Array[], kc: Float32Array[], videoStart: number, karaokeStart: number, { offsetSec, keyShift, match }: Pick<AlignResult, 'offsetSec' | 'keyShift' | 'match'>, near: readonly number[]): 'right' | 'elsewhere' | 'unheard' {
  const karaokeEnd = karaokeStart + kc.length * COARSE_STEP;
  const videoEnd = videoStart + vc.length * COARSE_STEP - offsetSec;
  const from = Math.max(karaokeStart, videoStart - offsetSec) + ENDS.edge;
  const to = Math.min(karaokeEnd, videoEnd) - ENDS.edge;
  // The song looked for in the video, so the key and the way of counting turn around.
  const starts = near.map((offset) => -offset);
  const tell = (at: number, seconds: number): 'right' | 'elsewhere' | 'unheard' => {
    const first = Math.round((at - karaokeStart) / COARSE_STEP);
    if (to - from < seconds) return 'unheard';
    const curve = chromaCurve(kc, vc, karaokeStart, videoStart, starts, (12 - keyShift) % 12, first, first + Math.round(seconds / COARSE_STEP));
    const here = curve[DRIFT_STEPS]!;
    if (!Number.isFinite(here)) return 'unheard';
    const best = curve.reduce((top, value) => (value > top ? value : top), Number.NEGATIVE_INFINITY);
    if (best - here >= WHOLE_LIMITS.driftGain && Math.abs(near[curve.indexOf(best)]! - offsetSec) > ALIGN_LIMITS.partTolerance) return 'elsewhere';
    return here >= match * ENDS.share ? 'right' : 'unheard';
  };
  const ends = [tell(from, ENDS.seconds), tell(to - ENDS.seconds, ENDS.seconds), ...(videoEnd - karaokeEnd > ENDS.overrun ? [tell(to - ENDS.short, ENDS.short)] : [])];
  return ends.includes('elsewhere') ? 'elsewhere' : ends.includes('unheard') ? 'unheard' : 'right';
}

/** D-216 — the start of `video` against `karaoke` (video time = karaoke time + offset), both heard as a whole. */
export function alignWhole(video: AudioTrack, karaoke: AudioTrack, range: { min?: number; max?: number } = {}): WholeAlign | null {
  const result = alignTracks(video, karaoke, range);
  if (!result) return null;
  const { offsetSec, match, margin, agreeing } = result;
  const vc = pooledChroma(video, COARSE_PER);
  const kc = pooledChroma(karaoke, COARSE_PER);
  const part = Math.floor(vc.length / ALIGN_PARTS);
  const near: number[] = [];
  for (let step = -DRIFT_STEPS; step <= DRIFT_STEPS; step += 1) near.push(offsetSec + step * COARSE_STEP);
  let drifts = false;
  for (let p = 0; p < ALIGN_PARTS; p += 1) {
    const curve = chromaCurve(vc, kc, video.startSec, karaoke.startSec, near, result.keyShift, p * part, (p + 1) * part);
    const here = curve[DRIFT_STEPS]!;
    if (!Number.isFinite(here)) continue;
    const best = curve.reduce((top, value) => (value > top ? value : top), Number.NEGATIVE_INFINITY);
    const at = curve.indexOf(best);
    if (best - here >= WHOLE_LIMITS.driftGain && Math.abs(near[at]! - offsetSec) > ALIGN_LIMITS.partTolerance) drifts = true;
  }
  const ends = endsOf(vc, kc, video.startSec, karaoke.startSec, result, near);
  if (ends === 'elsewhere') drifts = true;
  return { offsetSec, match, margin, agreeing, drifts, sure: ends === 'right' && !drifts && match >= WHOLE_LIMITS.minMatch && margin >= WHOLE_LIMITS.minMargin && agreeing >= WHOLE_LIMITS.minParts };
}

/**
 * D-120 — the answer of a rough pass (fast playback) checked by a second one at normal speed
 * around it: sure only when both are and they agree within `tolerance` seconds (0.4: the rough pass
 * is off by the delay of the shared sound, counted twice at 2×). The second pass
 * gives the number (at the same speed the delay of the shared tab's sound is the same on both
 * sides and cancels out).
 */
export function confirmAlignment(rough: AlignResult, check: AlignResult | null, tolerance = 0.4): AlignResult {
  if (!check) return { ...rough, sure: false };
  // The fast pass blurs the onsets (the player stretches the sound to keep its pitch): only its
  // chroma has to be clear; the onsets are judged on the check at normal speed.
  const roughClear = rough.match >= ALIGN_LIMITS.minMatch && rough.margin >= ALIGN_LIMITS.minMargin && rough.agreeing === ALIGN_PARTS;
  return { ...check, sure: roughClear && check.sure && Math.abs(check.offsetSec - rough.offsetSec) <= tolerance };
}
