/**
 * M12 — where the beats of a song are (work order §14.3: the coach follows the song).
 *
 * The app never analyses the sound of a video (that would mean extracting it, which the YouTube
 * terms do not allow). The tempo comes from registered choreography, or from the dancer: a
 * default tempo that can be changed with − / +, by tapping along, and by moving the beat a little
 * earlier or later.
 */

export interface Tempo {
  /** Beats per minute. */
  bpm: number;
  /** Position in the video of a beat that starts a bar, in seconds. */
  firstBeatSec: number;
}

export const BPM_MIN = 40;
export const BPM_MAX = 240;
export const DEFAULT_BPM = 100;
export const DEFAULT_TEMPO: Tempo = Object.freeze({ bpm: DEFAULT_BPM, firstBeatSec: 0 });

const BAR = 4;

export function clampBpm(bpm: number): number {
  return Number.isFinite(bpm) ? Math.min(BPM_MAX, Math.max(BPM_MIN, bpm)) : DEFAULT_BPM;
}

/** A tempo read from storage or from the network: always usable. */
export function sanitizeTempo(raw: unknown, fallback: Tempo = DEFAULT_TEMPO): Tempo {
  const source = (typeof raw === 'object' && raw !== null ? raw : {}) as { bpm?: unknown; firstBeatSec?: unknown };
  const bpm = typeof source.bpm === 'number' && Number.isFinite(source.bpm) && source.bpm >= BPM_MIN && source.bpm <= BPM_MAX ? source.bpm : fallback.bpm;
  const first = typeof source.firstBeatSec === 'number' && Number.isFinite(source.firstBeatSec) && source.firstBeatSec >= 0 && source.firstBeatSec <= 3600 ? source.firstBeatSec : fallback.firstBeatSec;
  return { bpm, firstBeatSec: first };
}

/** The beat of the song at a position of the video (negative before the first beat). */
export function beatAt(positionSec: number, tempo: Tempo): number {
  return ((positionSec - tempo.firstBeatSec) * tempo.bpm) / 60;
}

/** The position of the video at a beat of the song. */
export function secondsAt(beat: number, tempo: Tempo): number {
  return tempo.firstBeatSec + (beat * 60) / tempo.bpm;
}

/** The same beats, with the bar starting as early in the video as possible (keeps saved values small). */
function normalizeFirstBeat(firstBeatSec: number, bpm: number): number {
  const bar = (BAR * 60) / bpm;
  const first = firstBeatSec - Math.floor(firstBeatSec / bar) * bar;
  return Math.round(first * 1000) / 1000;
}

/** Faster or slower, keeping the beat under the current position where it is. */
export function changeBpm(tempo: Tempo, bpm: number, positionSec: number): Tempo {
  const next = Math.round(clampBpm(bpm) * 10) / 10;
  if (next === tempo.bpm) return tempo;
  const beat = beatAt(positionSec, tempo);
  // The beat count at the current position stays what it was: the dance does not jump.
  return { bpm: next, firstBeatSec: positionSec - (beat * 60) / next };
}

/** Move every beat earlier (negative) or later (positive), in beats — e.g. ±0.25 for a quarter of a beat. */
export function nudgeTempo(tempo: Tempo, beats: number): Tempo {
  return { bpm: tempo.bpm, firstBeatSec: tempo.firstBeatSec + (beats * 60) / tempo.bpm };
}

// ---- Tapping the tempo ---------------------------------------------------------------------------

export interface Tap {
  /** When the tap happened (a monotonic clock, milliseconds). */
  atMs: number;
  /** Where the video was at that moment, in seconds. */
  positionSec: number;
}

/** Taps further apart than this start a new count. */
export const TAP_RESET_MS = 2000;
/** Taps needed before the tempo is used. */
export const TAPS_NEEDED = 4;
const TAPS_KEPT = 12;

/** Add a tap to the current count (a long pause starts over). */
export function addTap(taps: readonly Tap[], tap: Tap): Tap[] {
  const last = taps[taps.length - 1];
  if (last && (tap.atMs - last.atMs > TAP_RESET_MS || tap.atMs <= last.atMs)) return [tap];
  return [...taps, tap].slice(-TAPS_KEPT);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The tempo of a row of taps. The beat length is the median distance between taps (one late tap
 * does not spoil it), measured in video time while the video plays — so tapping along at a
 * slower practice speed still gives the tempo of the song. The first tap is the "one" of a bar.
 * Null until there are enough taps.
 */
export function tempoFromTaps(taps: readonly Tap[]): Tempo | null {
  if (taps.length < TAPS_NEEDED) return null;
  const first = taps[0]!;
  const last = taps[taps.length - 1]!;
  // With the video paused the position stands still: the taps alone give the tempo.
  const moving = last.positionSec - first.positionSec > 0.25;
  const intervals: number[] = [];
  for (let i = 1; i < taps.length; i += 1) {
    intervals.push(moving ? taps[i]!.positionSec - taps[i - 1]!.positionSec : (taps[i]!.atMs - taps[i - 1]!.atMs) / 1000);
  }
  const tapped = median(intervals);
  if (!(tapped > 0)) return null;
  const bpm = Math.round(clampBpm(60 / tapped));
  if (!moving) return { bpm, firstBeatSec: normalizeFirstBeat(first.positionSec, bpm) };
  // Every tap is (about) on a beat: the average of where each one puts the first beat.
  const beatSec = 60 / bpm;
  let sum = 0;
  for (const tap of taps) {
    const beats = Math.round((tap.positionSec - first.positionSec) / beatSec);
    sum += tap.positionSec - beats * beatSec;
  }
  return { bpm, firstBeatSec: normalizeFirstBeat(sum / taps.length, bpm) };
}

// ---- The position of the video between two readings ----------------------------------------------

/** Differences above this (seconds) are a seek: gone to at once. */
const SEEK_SEC = 0.3;
/** Share of a new reading in the difference that is corrected: one uneven reading hardly shows. */
const READING_SHARE = 0.25;
/** Seconds in which a steady difference is made up, and how much faster or slower the clock runs for it at most. */
const CATCH_UP_SEC = 1;
const MAX_SLEW = 0.12;

/**
 * The official player reports its position only when asked, a few times per second, and not
 * evenly. Between two readings the position is carried on with the clock. A small difference is
 * made up by running a little faster or slower (D-163: it was a jump at every reading, seen as
 * a stutter of the dancer), a large one (a seek) at once.
 */
export class PlaybackClock {
  private positionSec = 0;
  private atMs = 0;
  private rate = 1;
  private slew = 0;
  private error = 0;
  private playing = false;
  private started = false;

  /** A reading of the player. */
  sync(reading: { positionSec: number; rate: number; playing: boolean }, nowMs: number): void {
    const expected = this.now(nowMs);
    const error = reading.positionSec - expected;
    const jump = !this.started || !this.playing || !reading.playing || Math.abs(error) > SEEK_SEC;
    this.positionSec = jump ? reading.positionSec : expected;
    this.error = jump ? 0 : this.error + (error - this.error) * READING_SHARE;
    this.slew = Math.min(MAX_SLEW, Math.max(-MAX_SLEW, this.error / CATCH_UP_SEC));
    this.atMs = nowMs;
    this.rate = Number.isFinite(reading.rate) && reading.rate > 0 ? reading.rate : 1;
    this.playing = reading.playing;
    this.started = true;
  }

  /** The position of the video now. */
  now(nowMs: number): number {
    if (!this.started) return 0;
    return this.playing ? this.positionSec + ((nowMs - this.atMs) / 1000) * this.rate * (1 + this.slew) : this.positionSec;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get speed(): number {
    return this.rate;
  }
}
