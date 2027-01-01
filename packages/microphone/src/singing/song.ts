import { createBandListener } from './band';
import { createListener, type HeardFrame } from './listen';
import { findNotes, scoreSinging, tuningOf, type SingingScore, type SungNote } from './score';

/** D-254 — one song, from the first sound of the microphone to what the screen shows about it. */

/** [second, length in seconds, height as a MIDI note number] */
export type PathNote = [number, number, number];

export interface SungSong {
  /** Null when too little singing was heard. */
  score: SingingScore | null;
  /** Seconds the phone listened. */
  heardSec: number;
  /** The singing, thinned out to what a screen can draw. */
  path: PathNote[];
  /** From and to, in seconds: where the notes were the surest. */
  best: [number, number] | null;
}

export const PATH_MAX = 140;
/** The live picture shows this much of the past. */
export const LIVE_SEC = 6;
const LIVE_MAX = 40;
/** Loudness of the room is judged over some seconds on both sides of a note. */
const LIVE_LOOK_SEC = 12;
const BEST = { sec: 8, sungSec: 2.5, notes: 5 } as const;

const round = (value: number, digits = 2): number => Number(value.toFixed(digits));
const pathOf = ({ at, seconds, note }: SungNote): PathNote => [round(at), round(seconds), round(note, 1)];

/** The stretch whose notes stand closest to the singer's own tuning and are held best. */
export function bestPart(notes: readonly SungNote[]): [number, number] | null {
  let best: { from: number; to: number; off: number } | null = null;
  notes.forEach((first, n) => {
    const some: SungNote[] = [];
    for (let k = n; k < notes.length && notes[k]!.at + notes[k]!.seconds <= first.at + BEST.sec; k += 1) some.push(notes[k]!);
    const sung = some.reduce((sum, note) => sum + note.seconds, 0);
    if (some.length < BEST.notes || sung < BEST.sungSec) return;
    const { offStep, inScale } = tuningOf(some);
    const off = offStep + (1 - inScale) * 0.5 + some.reduce((sum, note) => sum + note.drift * note.seconds, 0) / sung / 2;
    const last = some.at(-1)!;
    if (!best || off < best.off) best = { from: first.at, to: last.at + last.seconds, off };
  });
  const found = best as { from: number; to: number } | null;
  return found && [round(found.from), round(found.to)];
}

export interface SongListener {
  hear(samples: Float32Array): void;
  /** Seconds heard so far. */
  heardSec(): number;
  /** The notes of the last seconds; the first number says how long ago each began. */
  live(): PathNote[];
  /** @param playedSec how much of the song was played: a microphone switched on late sang less of it. */
  finish(playedSec?: number): SungSong;
}

export function createSongListener(sampleRate: number): SongListener {
  const frames: HeardFrame[] = [];
  const voice = createListener(sampleRate, (frame) => frames.push(frame));
  const band = createBandListener(sampleRate);
  let heard = 0;
  return {
    hear(samples) {
      heard += samples.length;
      voice.hear(samples);
      band.hear(samples);
    },
    heardSec: () => heard / sampleRate,
    live() {
      const some = frames.slice(-Math.round(LIVE_LOOK_SEC / 0.02));
      const end = some.length * 0.02;
      return findNotes(some)
        .filter((note) => note.at + note.seconds > end - LIVE_SEC)
        .slice(-LIVE_MAX)
        .map((note) => pathOf({ ...note, at: end - note.at }));
    },
    finish(playedSec = 0) {
      const { score } = scoreSinging(frames, band.sound(), playedSec);
      const notes = score ? findNotes(frames) : [];
      const every = Math.max(1, notes.length / PATH_MAX);
      const path = Array.from({ length: Math.floor(notes.length / every) }, (_, n) => pathOf(notes[Math.floor(n * every)]!));
      return { score, heardSec: round(heard / sampleRate), path, best: bestPart(notes) };
    },
  };
}

// ---- What phone and screen tell each other, read defensively ---------------------------------------

const parse = (data: string): unknown => {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
};
const within = (value: unknown, from: number, to: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= from && value <= to;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function readPath(raw: unknown, most: number): PathNote[] | null {
  if (!Array.isArray(raw) || raw.length > most) return null;
  const good = raw.every((note: unknown) => Array.isArray(note) && note.length === 3 && within(note[0], 0, 86_400) && within(note[1], 0, 600) && within(note[2], 0, 127));
  return good ? (raw as PathNote[]) : null;
}

export const readLiveNotes = (data: string): PathNote[] | null => readPath(parse(data), LIVE_MAX);

function readScore(raw: unknown): SingingScore | null {
  if (!isRecord(raw)) return null;
  const points = ['total', 'measured', 'pitch', 'steady', 'amount'] as const;
  if (!points.every((name) => within(raw[name], 0, 100))) return null;
  if (raw.withMusic !== null && !within(raw.withMusic, 0, 100)) return null;
  if (!within(raw.vibratos, 0, 10_000) || !within(raw.longestSec, 0, 600) || !within(raw.sungSec, 0, 86_400)) return null;
  const range = raw.range;
  if (!Array.isArray(range) || range.length !== 2 || !range.every((note) => within(note, 0, 127))) return null;
  const { total, measured, withMusic, pitch, steady, amount, vibratos, longestSec, sungSec } = raw as unknown as SingingScore;
  return { total: Math.round(total), measured, withMusic, pitch, steady, amount, vibratos, longestSec, sungSec, range: range as [number, number] };
}

/** A finished song of one reservation, as a phone sends it. */
export const writeSungSong = (entryId: string, song: SungSong): string => JSON.stringify({ entryId, ...song });

export function readSungSong(data: string): { entryId: string; song: SungSong } | null {
  const raw = parse(data);
  if (!isRecord(raw) || typeof raw.entryId !== 'string' || !within(raw.heardSec, 0, 86_400)) return null;
  const path = readPath(raw.path, PATH_MAX);
  const score = raw.score === null ? null : readScore(raw.score);
  if (!path || (raw.score !== null && !score)) return null;
  const best = Array.isArray(raw.best) && raw.best.length === 2 && raw.best.every((at) => within(at, 0, 86_400)) ? (raw.best as [number, number]) : null;
  return { entryId: raw.entryId, song: { score, heardSec: raw.heardSec, path, best } };
}
