import { describe, expect, it } from 'vitest';
import { createListener, noteOf, type HeardFrame } from './listen';
import { findNotes, scoreSinging } from './score';

const RATE = 48_000;
/** A small random source that gives the same numbers every time. */
const random = (seed: number) => () => {
  seed = (seed * 16_807) % 2_147_483_647;
  return seed / 2_147_483_647;
};
const hzOf = (note: number) => 440 * 2 ** ((note - 69) / 12);

/** A voice: one note after another, each with overtones, a little vibrato and a breath after every fourth. */
function sing(notes: readonly number[], seconds = 0.5, loud = 0.2): Float32Array {
  const each = Math.round(seconds * RATE);
  const breath = Math.round(0.4 * RATE);
  const out = new Float32Array(notes.length * each + Math.ceil(notes.length / 4) * breath);
  let at = 0;
  let phase = 0;
  notes.forEach((note, index) => {
    for (let n = 0; n < each; n += 1) {
      phase += (2 * Math.PI * hzOf(note + 0.25 * Math.sin((2 * Math.PI * 5.5 * n) / RATE))) / RATE;
      const edge = Math.min(1, n / 960, (each - n) / 960);
      out[at + n] = loud * edge * (Math.sin(phase) + 0.6 * Math.sin(2 * phase) + 0.3 * Math.sin(3 * phase));
    }
    at += each + (index % 4 === 3 ? breath : 0);
  });
  return out;
}

/** Backing music as a room carries it to the phone: chords, a guide melody and a drum, without a pause. */
function band(length: number, loud: number): Float32Array {
  const next = random(5);
  const out = new Float32Array(length);
  const beat = RATE / 2;
  for (let start = 0, n = 0; start < length; start += beat, n += 1) {
    const root = [48, 55, 57, 53][(n >> 2) % 4]!;
    const heights = [root - 12, root, root + 4, root + 7, 72 + Math.floor(next() * 8)].map(hzOf);
    for (let k = 0; k < beat && start + k < length; k += 1) {
      let value = k < 4_000 ? (next() - 0.5) * 2 * (1 - k / 4_000) : 0;
      for (const hz of heights) value += 0.5 * Math.sin((2 * Math.PI * hz * k) / RATE) * Math.exp(-k / RATE);
      out[start + k] = value * loud;
    }
  }
  return out;
}
const together = (a: Float32Array, b: Float32Array) => a.map((value, n) => value + (b[n] ?? 0));

function listen(sound: Float32Array, chunk = 128): HeardFrame[] {
  const frames: HeardFrame[] = [];
  const listener = createListener(RATE, (frame) => frames.push(frame));
  for (let at = 0; at < sound.length; at += chunk) listener.hear(sound.subarray(at, at + chunk));
  return frames;
}

const SCALE = [60, 62, 64, 65, 67, 69, 71, 72];
const tune = (count: number) => {
  const next = random(11);
  return Array.from({ length: count }, () => SCALE[Math.floor(next() * SCALE.length)]!);
};
const wrong = (notes: readonly number[], by: number) => {
  const next = random(23);
  return notes.map((note) => note + (next() * 2 - 1) * by);
};

describe('M09 listening to the singer [F-M09-08]', () => {
  it.each([90, 130, 220, 440, 880])('hears the height of %i Hz', (hz) => {
    const frames = listen(sing([noteOf(hz)], 1));
    const inside = frames.slice(10, 40);
    for (const frame of inside) expect(Math.abs(frame.note! - noteOf(hz))).toBeLessThan(0.4);
  });

  it('the size of the pieces the browser hands over makes no difference', () => {
    const sound = sing(tune(4));
    expect(listen(sound, 1_000)).toEqual(listen(sound, 128));
  });

  it('finds the sung notes also while the music plays', () => {
    const notes = tune(12);
    const sound = sing(notes);
    const found = findNotes(listen(together(sound, band(sound.length, 0.015))));
    expect(found.length).toBeGreaterThanOrEqual(8);
    for (const note of found) expect(Math.min(...notes.map((wanted) => Math.abs(wanted - note.note)))).toBeLessThan(0.4);
  });
});

describe('M09 singing score [F-M09-09]', () => {
  it('nobody sings: there is no score, whether the music is soft or loud', () => {
    expect(scoreSinging([]).score).toBeNull();
    expect(scoreSinging(listen(new Float32Array(RATE * 20))).score).toBeNull();
    for (const loud of [0.01, 0.1]) expect(scoreSinging(listen(band(RATE * 60, loud))).score).toBeNull();
  });

  it('a few words are not a song', () => {
    const sound = new Float32Array(RATE * 30);
    sound.set(sing(tune(8)), RATE * 5);
    expect(scoreSinging(listen(sound)).score).toBeNull();
  });

  it('the further the notes are off, the lower the score', () => {
    const notes = tune(70);
    const totals = [0, 0.25, 0.5].map((by) => scoreSinging(listen(sing(wrong(notes, by)))).score!.total);
    expect(totals[0]).toBeGreaterThan(85);
    expect(totals[0]! - totals[1]!).toBeGreaterThan(10);
    expect(totals[1]! - totals[2]!).toBeGreaterThan(10);
  });

  it('singing in another key or a little above the piano is not a mistake', () => {
    const notes = tune(70);
    const plain = scoreSinging(listen(sing(notes))).score!;
    for (const by of [3, 0.4]) expect(Math.abs(scoreSinging(listen(sing(notes.map((note) => note + by)))).score!.pitch - plain.pitch)).toBeLessThanOrEqual(8);
  });

  it('half a song sung gets less for the amount', () => {
    const notes = tune(50);
    const half = sing(notes);
    const sound = new Float32Array(half.length * 6);
    sound.set(half);
    expect(scoreSinging(listen(sound)).score!.amount).toBeLessThan(scoreSinging(listen(half)).score!.amount);
  });
});
