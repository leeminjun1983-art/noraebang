/**
 * D-120 — turns the shared tab's sound into the features the timing is found from: the 12 pitch
 * classes (chroma, by Meyda, MIT licence) and an onset strength (spectral flux) every 1024
 * samples (about 21 ms). The sound itself is not kept: each block is dropped once read.
 */
import Meyda from 'meyda';

/** Samples per reading (a power of two, as Meyda needs). */
export const AUDIO_FRAME = 2048;
/** Samples between readings. */
export const AUDIO_HOP = 1024;

export interface AudioReading {
  /** Time on the sound card's clock (AudioContext.currentTime) of the middle of the reading. */
  audioSec: number;
  chroma: number[];
  onset: number;
}

type MeydaLike = {
  bufferSize: number;
  sampleRate: number;
  extract(features: string[], signal: Float32Array): Record<string, unknown> | null;
};

/** Reads blocks of sound as they arrive; `push` returns the readings completed by a block. */
export class AudioFeatureReader {
  private readonly buffer = new Float32Array(AUDIO_FRAME);
  private filled = 0;
  /** Sound card time of the first sample in `buffer`. */
  private bufferStart = 0;
  private previous: Float32Array | null = null;
  private readonly meyda: MeydaLike;

  constructor(private readonly sampleRate: number) {
    this.meyda = Meyda as unknown as MeydaLike;
  }

  /** `block`: samples (one channel) whose first sample was heard at `startSec` on the sound card's clock. */
  push(block: Float32Array, startSec: number): AudioReading[] {
    const out: AudioReading[] = [];
    let offset = 0;
    if (this.filled === 0) this.bufferStart = startSec;
    while (offset < block.length) {
      const take = Math.min(AUDIO_FRAME - this.filled, block.length - offset);
      this.buffer.set(block.subarray(offset, offset + take), this.filled);
      this.filled += take;
      offset += take;
      if (this.filled === AUDIO_FRAME) {
        const reading = this.read(this.buffer, this.bufferStart + AUDIO_FRAME / 2 / this.sampleRate);
        if (reading) out.push(reading);
        // Keep the second half: readings overlap by half a frame.
        this.buffer.copyWithin(0, AUDIO_HOP);
        this.filled = AUDIO_FRAME - AUDIO_HOP;
        this.bufferStart += AUDIO_HOP / this.sampleRate;
      }
    }
    return out;
  }

  private read(frame: Float32Array, audioSec: number): AudioReading | null {
    // Meyda's settings are global: set them before each reading (another reader may have changed them).
    this.meyda.bufferSize = AUDIO_FRAME;
    this.meyda.sampleRate = this.sampleRate;
    const features = this.meyda.extract(['chroma', 'amplitudeSpectrum'], frame);
    const chroma = features?.chroma as number[] | undefined;
    const spectrum = features?.amplitudeSpectrum as Float32Array | number[] | undefined;
    if (!chroma || !spectrum || chroma.length !== 12) return null;
    // Onset strength: how much louder each frequency got since the last reading (log scale, rises only).
    const now = new Float32Array(spectrum.length);
    for (let k = 0; k < spectrum.length; k += 1) now[k] = Math.log1p(10 * (Number(spectrum[k]) || 0));
    let onset = 0;
    if (this.previous && this.previous.length === now.length) for (let k = 0; k < now.length; k += 1) onset += Math.max(0, now[k]! - this.previous[k]!);
    this.previous = now;
    // Silence: no pitch to compare.
    const silent = chroma.every((value) => !Number.isFinite(value) || value === 0);
    return { audioSec, chroma: silent ? new Array<number>(12).fill(0) : chroma.map((value) => (Number.isFinite(value) ? value : 0)), onset };
  }
}

/**
 * Maps the sound card's clock to the video's time from pairs read while it played (the player's
 * time is only updated every so often, so a line through many pairs is surer than any one).
 * The speed is known (the player's); where the line sits is the median of video time − rate ×
 * sound time over the pairs within CLOCK_WINDOW_SEC, so a pause to load more of the video moves
 * the line from there on. Returns null with too few pairs.
 */
export function videoClock(pairs: ReadonlyArray<{ audioSec: number; videoSec: number }>, rate: number): ((audioSec: number) => number) | null {
  if (pairs.length < 5) return null;
  const shifts = pairs.map((p) => ({ audioSec: p.audioSec, shift: p.videoSec - rate * p.audioSec }));
  const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  const overall = median(shifts.map((s) => s.shift));
  return (audioSec) => {
    const near = shifts.filter((s) => Math.abs(s.audioSec - audioSec) <= CLOCK_WINDOW_SEC).map((s) => s.shift);
    return (near.length >= 3 ? median(near) : overall) + rate * audioSec;
  };
}

/** Pairs this close (sound card seconds) to a reading place it on the video's time. */
export const CLOCK_WINDOW_SEC = 1.5;
