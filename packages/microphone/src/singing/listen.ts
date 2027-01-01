/**
 * D-254 — what the phone's microphone heard, fifty times a second: how high, how clear, how loud.
 * Pure arithmetic on samples; nothing is stored or sent, and the samples are dropped once read.
 */

export interface HeardFrame {
  /** Seconds since listening began. */
  at: number;
  /** Height of the sound as a MIDI note number (69 = A4, 440 Hz); null when it has none. */
  note: number | null;
  /** How much the sound repeats itself, 0–1. One voice near the microphone is close to 1, a band in the room is not. */
  clarity: number;
  /** Loudness in dB of full scale. */
  db: number;
}

export const FRAME_SEC = 0.02;
const WINDOW_SEC = 0.064;
const WORKING_RATE = 16_000;
const LOW_HZ = 75;
const HIGH_HZ = 1_000;
/** The first wave as good as this share of the best one is the note; later ones are its octaves below. */
const FIRST_PEAK = 0.9;

export const noteOf = (hz: number): number => 69 + 12 * Math.log2(hz / 440);

/** Height and clarity of one window (McLeod's normalised square difference). */
export function readPitch(samples: Float32Array, rate: number): { hz: number | null; clarity: number } {
  const from = Math.floor(rate / HIGH_HZ);
  const to = Math.min(Math.ceil(rate / LOW_HZ), samples.length >> 1);
  const match = new Float32Array(to + 2);
  let energy = 1e-9;
  for (const value of samples) energy += 2 * value * value;
  for (let lag = 0; lag <= to + 1; lag += 1) {
    if (lag > 0) energy -= samples[lag - 1]! ** 2 + samples[samples.length - lag]! ** 2;
    let product = 0;
    for (let n = 0; n + lag < samples.length; n += 1) product += samples[n]! * samples[n + lag]!;
    match[lag] = (2 * product) / energy;
  }
  const peaks: { lag: number; height: number }[] = [];
  let best = 0;
  // Very short lags always match; a real wave comes after the match has fallen below zero once.
  let fallen = false;
  for (let lag = 1; lag <= to; lag += 1) {
    const [before, here, after] = [match[lag - 1]!, match[lag]!, match[lag + 1]!];
    if (here < 0) fallen = true;
    if (lag < from || !fallen || here <= 0 || here < before || here < after) continue;
    // High notes have waves of few samples: the true top lies between two of them.
    const bend = before - 2 * here + after;
    const shift = bend < 0 ? (0.5 * (before - after)) / bend : 0;
    const height = here - 0.25 * (before - after) * shift;
    peaks.push({ lag: lag + shift, height });
    best = Math.max(best, height);
  }
  const first = peaks.find((peak) => peak.height >= best * FIRST_PEAK);
  return first ? { hz: rate / first.lag, clarity: Math.min(1, first.height) } : { hz: null, clarity: 0 };
}

export interface Listener {
  /** Hand over the next samples, in any amount. */
  hear(samples: Float32Array): void;
}

/** Turns the running sound into frames. */
export function createListener(sampleRate: number, onFrame: (frame: HeardFrame) => void): Listener {
  const step = Math.max(1, Math.floor(sampleRate / WORKING_RATE));
  const rate = sampleRate / step;
  const size = Math.round(rate * WINDOW_SEC);
  const hop = Math.round(rate * FRAME_SEC);
  const window = new Float32Array(size);
  let filled = 0;
  let sum = 0;
  let summed = 0;
  let taken = 0;

  const read = () => {
    let energy = 0;
    for (const value of window) energy += value * value;
    const db = 10 * Math.log10(energy / size + 1e-10);
    const { hz, clarity } = db < -70 ? { hz: null, clarity: 0 } : readPitch(window, rate);
    onFrame({ at: taken / rate, note: hz === null ? null : noteOf(hz), clarity, db });
  };

  return {
    hear(samples) {
      for (const sample of samples) {
        // Averaging neighbours is enough of a filter here: what is looked for lies below 1 kHz.
        sum += sample;
        summed += 1;
        if (summed < step) continue;
        window[filled] = sum / step;
        sum = 0;
        summed = 0;
        filled += 1;
        taken += 1;
        if (filled < size) continue;
        read();
        window.copyWithin(0, hop);
        filled = size - hop;
      }
    },
  };
}
