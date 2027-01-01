import type { SungNote } from './score';

/**
 * D-251 — the music of the room, heard through the same microphone as the voice. No recording is
 * read and nothing of it is kept: while the singer pauses, the phone notes which of the twelve
 * steps sound, and that gives the key the music is played in. (The beat was tried too, D-251: where
 * the first and where the loud beats lie could not be told reliably in ordinary tracks.)
 */

const WORKING_RATE = 16_000;
const WINDOW = 8_192;
const HOP = 4_000;
/** Thirds of a semitone, from A2 to G#5: three places for a track that is not tuned to 440 Hz. */
const LOWEST_NOTE = 45;
const PER_STEP = 3;
const PLACES = 36 * PER_STEP;

export interface BandSound {
  /** One entry per quarter second: when it was, and how strong each of the 36 places of the octave was. */
  steps: { at: number; places: Float32Array }[];
}

export interface BandListener {
  hear(samples: Float32Array): void;
  sound(): BandSound;
}

export function createBandListener(sampleRate: number): BandListener {
  const step = Math.max(1, Math.floor(sampleRate / WORKING_RATE));
  const rate = sampleRate / step;
  const ring = new Float32Array(WINDOW);
  const hann = Float32Array.from({ length: WINDOW }, (_, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / WINDOW));
  const turns = Array.from({ length: PLACES }, (_, place) => 2 * Math.cos((2 * Math.PI * 440 * 2 ** ((LOWEST_NOTE + (place - 1) / PER_STEP - 69) / 12)) / rate));
  const sound: BandSound = { steps: [] };
  let taken = 0;
  let sum = 0;
  let summed = 0;

  const readPlaces = () => {
    const from = taken % WINDOW;
    const places = new Float32Array(12 * PER_STEP);
    turns.forEach((turn, place) => {
      let [a, b] = [0, 0];
      for (let n = 0; n < WINDOW; n += 1) {
        const value = ring[(from + n) % WINDOW]! * hann[n]! + turn * a - b;
        b = a;
        a = value;
      }
      places[(place + (LOWEST_NOTE % 12) * PER_STEP) % places.length]! += Math.sqrt(Math.max(0, a * a + b * b - turn * a * b));
    });
    sound.steps.push({ at: (taken - WINDOW / 2) / rate, places });
  };

  return {
    hear(samples) {
      for (const sample of samples) {
        sum += sample;
        summed += 1;
        if (summed < step) continue;
        const value = sum / step;
        sum = 0;
        summed = 0;
        ring[taken % WINDOW] = value;
        taken += 1;
        if (taken >= WINDOW && taken % HOP === 0) readPlaces();
      }
    },
    sound: () => sound,
  };
}

/** How much each step of a major and a minor key is heard (Krumhansl and Kessler). */
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const SCALE = [0, 2, 4, 5, 7, 9, 11];

const alike = (a: readonly number[], b: readonly number[]): number => {
  const [ma, mb] = [a, b].map((list) => list.reduce((sum, value) => sum + value, 0) / list.length) as [number, number];
  let [ab, aa, bb] = [0, 0, 0];
  a.forEach((value, n) => {
    ab += (value - ma) * (b[n]! - mb);
    aa += (value - ma) ** 2;
    bb += (b[n]! - mb) ** 2;
  });
  return ab / Math.sqrt(aa * bb + 1e-12);
};

export interface BandKey {
  /** First step of the major scale with the same notes, 0 = C. */
  scale: number;
  /** Where its steps lie, in semitones off 440 Hz tuning. */
  tuning: number;
  /** How much better this key fits than one with other notes. */
  sure: number;
}

/** Music is at least this loud next to the singing (about 34 dB below it). */
const QUIET = 0.02;

/** The key of the music while nobody sang; null when there was too little of it. */
export function findKey(steps: BandSound['steps'], notes: readonly SungNote[]): BandKey | null {
  const half = WINDOW / WORKING_RATE / 2;
  const free = steps.filter(({ at }) => !notes.some((note) => note.at < at + half && note.at + note.seconds > at - half));
  const loud = (places: Float32Array) => places.reduce((a, b) => a + b, 0);
  const middle = (list: BandSound['steps']) => list.map(({ places }) => loud(places)).sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
  // A quiet room between two phrases is not music.
  if (free.length < 24 || middle(free) < QUIET * middle(steps.filter((step) => !free.includes(step)))) return null;
  const sum = new Array<number>(36).fill(0);
  for (const { places } of free) {
    const total = loud(places) + 1e-9;
    places.forEach((value, n) => (sum[n]! += value / total));
  }
  const thirds = [0, 1, 2].map((third) => sum.filter((_, n) => n % PER_STEP === third).reduce((a, b) => a + b, 0));
  const third = thirds.indexOf(Math.max(...thirds));
  const steps12 = Array.from({ length: 12 }, (_, n) => sum[n * PER_STEP + third]!);
  const found = Array.from({ length: 12 }, (_, scale) => {
    const from = (key: number) => steps12.map((__, n) => steps12[(n + key) % 12]!);
    return { scale, fit: Math.max(alike(from(scale), MAJOR), alike(from((scale + 9) % 12), MINOR)) };
  }).sort((a, b) => b.fit - a.fit);
  return { scale: found[0]!.scale, tuning: (third - 1) / PER_STEP, sure: found[0]!.fit - found[1]!.fit };
}

/** Share of the singing that stands on the steps of the music's key. */
export function inKey(notes: readonly SungNote[], key: BandKey): number {
  let [inside, total] = [0, 0];
  for (const { note, seconds } of notes) {
    const step = (((Math.round(note - key.tuning) - key.scale) % 12) + 12) % 12;
    if (SCALE.includes(step)) inside += seconds;
    total += seconds;
  }
  return inside / Math.max(total, 1e-9);
}
