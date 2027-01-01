import { findKey, inKey, type BandSound } from './band';
import { FRAME_SEC, type HeardFrame } from './listen';

/**
 * D-253 — a singing score without the melody of the song.
 *
 * YouTube gives a page neither the sound of a video nor its melody, so nobody can say here whether
 * the sung notes are the song's notes. What the singing itself shows is measured instead: do its
 * notes stand on one tuning and in one scale, do they belong to the key the room's music is played in,
 * are long notes held, how much was sung. When too
 * little was heard there is no score at all, never an invented one.
 */

/** Where singing was told apart from the room: clear enough, and this much louder than the music around it. */
export const VOICE = { clarity: 0.8, aboveRoomDb: 5, roomWindowSec: 5, roomShare: 0.1, quietestDb: -55 } as const;
/** A note: one height held at least this long. Long notes are also looked at for steadiness. */
export const NOTE = { minSec: 0.14, longSec: 0.35, maxGapFrames: 2, leaveSemitones: 0.7 } as const;
/** No voice holds a height as flat as an instrument: notes that tremble less than this (semitones per reading) are the music's. */
export const LEAST_TREMBLE = 0.03;
/** Less than this was not a song sung. */
export const ENOUGH = { sungSec: 12, notes: 25 } as const;

export interface SungNote {
  at: number;
  seconds: number;
  /** Middle height as a MIDI note number, with its fraction. */
  note: number;
  /** How far the height wandered off between the first and the last third, in semitones. */
  drift: number;
  /** A regular swing of the height while the note is held. */
  vibrato: boolean;
}

const middle = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1] ?? 0;
};

/**
 * Loudness of the room around each moment: what is still there when the singer breathes. Looked for
 * before and after the moment, and the louder one counts: a singer pauses on both sides, while
 * music that only grows louder is loud on one of them.
 */
function roomLevels(frames: readonly HeardFrame[]): number[] {
  const reach = Math.round(VOICE.roomWindowSec / FRAME_SEC);
  const block = 10;
  const quiet = (from: number, to: number): number => {
    const levels = frames.slice(Math.max(0, from), to).map((frame) => frame.db).sort((a, b) => a - b);
    return levels.length < reach / 4 ? -Infinity : levels[Math.floor(levels.length * VOICE.roomShare)]!;
  };
  const perBlock: number[] = [];
  for (let at = 0; at < frames.length; at += block) perBlock.push(Math.max(quiet(at - reach, at), quiet(at, at + reach)));
  return frames.map((_, n) => perBlock[Math.floor(n / block)]!);
}

/** What counts as vibrato: this many swings a second, this wide (semitones to either side), on a note this long. */
const VIBRATO = { minSec: 0.5, slowest: 4, fastest: 8, narrowest: 0.2, widest: 1.5, even: 0.45 } as const;

/** Whether a held note swings evenly. Wandering and a voice break are not even. */
export function hasVibrato(heights: readonly number[]): boolean {
  if (heights.length * FRAME_SEC < VIBRATO.minSec) return false;
  const around = Math.round(0.1 / FRAME_SEC);
  // The height without its slow movement.
  const swing = heights.map((height, n) => {
    const near = heights.slice(Math.max(0, n - around), n + around + 1);
    return height - near.reduce((sum, value) => sum + value, 0) / near.length;
  });
  const turns: number[] = [];
  for (let n = 1; n < swing.length; n += 1) if (swing[n - 1]! < 0 && swing[n]! >= 0) turns.push(n - 1 + swing[n - 1]! / (swing[n - 1]! - swing[n]!));
  if (turns.length < 3) return false;
  const lengths = turns.slice(1).map((turn, n) => (turn - turns[n]!) * FRAME_SEC);
  const mean = lengths.reduce((sum, value) => sum + value, 0) / lengths.length;
  const spread = Math.sqrt(lengths.reduce((sum, value) => sum + (value - mean) ** 2, 0) / lengths.length) / mean;
  const width = Math.sqrt((2 * swing.reduce((sum, value) => sum + value * value, 0)) / swing.length);
  return 1 / mean >= VIBRATO.slowest && 1 / mean <= VIBRATO.fastest && spread <= VIBRATO.even && width >= VIBRATO.narrowest && width <= VIBRATO.widest;
}

/** The notes of the voice next to the microphone. Music from the room's speakers is left out. */
export function findNotes(frames: readonly HeardFrame[]): SungNote[] {
  const room = roomLevels(frames);
  const notes: SungNote[] = [];
  let heights: number[] = [];
  let start = 0;
  let last = 0;
  const finish = () => {
    const tremble = middle(heights.slice(1).map((height, n) => Math.abs(height - heights[n]!)));
    if (heights.length * FRAME_SEC >= NOTE.minSec && tremble >= LEAST_TREMBLE) {
      const third = Math.max(1, Math.floor(heights.length / 3));
      notes.push({
        at: start * FRAME_SEC,
        seconds: heights.length * FRAME_SEC,
        note: middle(heights),
        drift: Math.abs(middle(heights.slice(-third)) - middle(heights.slice(0, third))),
        vibrato: hasVibrato(heights),
      });
    }
    heights = [];
  };
  frames.forEach((frame, n) => {
    const sung = frame.note !== null && frame.clarity >= VOICE.clarity && frame.db >= Math.max(VOICE.quietestDb, room[n]! + VOICE.aboveRoomDb);
    if (!sung) {
      if (heights.length > 0 && n - last > NOTE.maxGapFrames) finish();
      return;
    }
    if (heights.length > 0 && Math.abs(frame.note! - middle(heights.slice(-9))) > NOTE.leaveSemitones) finish();
    if (heights.length === 0) start = n;
    heights.push(frame.note!);
    last = n;
  });
  finish();
  return notes;
}

/** Notes of one major scale (and of its minor), counted from its first note. */
const SCALE = [0, 2, 4, 5, 7, 9, 11];

/** Mean distance to the nearest step of the singer's own tuning, and the share of the time spent in one scale. */
export function tuningOf(notes: readonly SungNote[]): { offStep: number; inScale: number } {
  let [x, y, total] = [0, 0, 0];
  for (const { note, seconds } of notes) {
    x += seconds * Math.cos(2 * Math.PI * note);
    y += seconds * Math.sin(2 * Math.PI * note);
    total += seconds;
  }
  const tuning = Math.atan2(y, x) / (2 * Math.PI);
  const classes = new Array<number>(12).fill(0);
  let off = 0;
  for (const { note, seconds } of notes) {
    const step = Math.round(note - tuning);
    off += seconds * Math.abs(note - tuning - step);
    classes[((step % 12) + 12) % 12]! += seconds;
  }
  const inScale = Math.max(...classes.map((_, key) => SCALE.reduce((sum, step) => sum + classes[(key + step) % 12]!, 0)));
  return { offStep: off / total, inScale: inScale / total };
}

export interface SingingScore {
  /** What the singer sees, 0–100 (see `friendly`). */
  total: number;
  /** The same before it was made friendly: the weighted parts as measured. */
  measured: number;
  /** The notes belong to the key the music is played in, 0–100; null when the music's key was not heard clearly. */
  withMusic: number | null;
  /** The notes fit each other: one tuning, one scale, 0–100. */
  pitch: number;
  /** Long notes stay where they began, 0–100. */
  steady: number;
  /** How much of the song was sung, 0–100. */
  amount: number;
  /** Held notes that swing evenly; each is worth a little extra. */
  vibratos: number;
  /** The longest note held without wandering off, in seconds. */
  longestSec: number;
  /** Lowest and highest note sung (MIDI), without the odd ones out. */
  range: [number, number];
  /** Seconds of singing heard. */
  sungSec: number;
}
export type SingingResult = { score: SingingScore } | { score: null; sungSec: number };

/** Where each part is 0 and where it is full. Notes sung at random measure about `none`, trained voices about `full`. */
const PITCH_STEP = { none: 0.25, full: 0.05 } as const;
const PITCH_SCALE = { none: 0.66, full: 0.99 } as const;
const WITH_MUSIC = { none: 0.55, full: 0.95 } as const;
const DRIFT = { none: 0.5, full: 0.08 } as const;
/** Songs have pauses, and part of every word has no height: a whole song sung measures about this share. */
const AMOUNT = { none: 0, full: 0.2 } as const;
const WEIGHTS = { withMusic: 0.3, pitch: 0.3, steady: 0.2, amount: 0.2 } as const;
const VIBRATO_BONUS = { each: 0.5, most: 3 } as const;
/** The music's key counts only when it is this much clearer than the next best one. */
const KEY_SURE = 0.1;
/** Less than this share of the listening time is the music itself now and then sounding like a voice. */
const LEAST_SHARE = 0.06;
/** Songs change key: the scale is looked for in stretches of this many notes. */
const STRETCH = 60;

const part = (value: number, range: { none: number; full: number }): number => Math.min(1, Math.max(0, (value - range.none) / (range.full - range.none)));

/**
 * Measured points and the points shown. Ordinary singers measure about 55; a karaoke room that says
 * 55 to an ordinary singer is no fun. The order never changes: who sang better still gets more.
 */
const SHOWN = [[0, 40], [30, 60], [55, 80], [85, 95], [100, 100]] as const;
export function friendly(measured: number): number {
  const at = Math.max(1, SHOWN.findIndex(([from]) => measured <= from));
  const [[x0, y0], [x1, y1]] = [SHOWN[at - 1]!, SHOWN[at]!];
  return Math.round(y0 + ((measured - x0) / (x1 - x0)) * (y1 - y0));
}

/** The score of one song, or none when too little singing was heard to say anything. */
export function scoreSinging(frames: readonly HeardFrame[], band?: BandSound, playedSec = 0): SingingResult {
  const notes = findNotes(frames);
  const sungSec = notes.reduce((sum, note) => sum + note.seconds, 0);
  const share = sungSec / Math.max(1, frames.length * FRAME_SEC);
  if (sungSec < ENOUGH.sungSec || notes.length < ENOUGH.notes || share < LEAST_SHARE) return { score: null, sungSec };

  const stretches = Math.max(1, Math.round(notes.length / STRETCH));
  let pitch = 0;
  for (let n = 0; n < stretches; n += 1) {
    const some = notes.slice(Math.floor((n * notes.length) / stretches), Math.floor(((n + 1) * notes.length) / stretches));
    const { offStep, inScale } = tuningOf(some);
    pitch += (0.6 * part(offStep, PITCH_STEP) + 0.4 * part(inScale, PITCH_SCALE)) / stretches;
  }
  const key = band ? findKey(band.steps, notes) : null;
  const withMusic = key && key.sure >= KEY_SURE ? part(inKey(notes, key), WITH_MUSIC) : null;
  const long = notes.filter((note) => note.seconds >= NOTE.longSec);
  // No long notes (rap, very short phrases): nothing to hold, so the pitch speaks for it.
  const steady = long.length < 5 ? pitch : part(long.reduce((sum, note) => sum + note.drift, 0) / long.length, DRIFT);
  const amount = part(sungSec / Math.max(1, playedSec, frames.length * FRAME_SEC), AMOUNT);
  const vibratos = notes.filter((note) => note.vibrato).length;
  const measured =
    100 * (WEIGHTS.withMusic * (withMusic ?? pitch) + WEIGHTS.pitch * pitch + WEIGHTS.steady * steady + WEIGHTS.amount * amount) + Math.min(VIBRATO_BONUS.most, vibratos * VIBRATO_BONUS.each);
  const heights = notes.map((note) => note.note).sort((a, b) => a - b);
  const whole = (value: number) => Math.round(value * 100);
  return {
    score: {
      total: friendly(Math.min(100, measured)),
      measured: Math.round(Math.min(100, measured)),
      withMusic: withMusic === null ? null : whole(withMusic),
      pitch: whole(pitch),
      steady: whole(steady),
      amount: whole(amount),
      vibratos,
      longestSec: Math.max(0, ...long.filter((note) => note.drift < 0.3).map((note) => note.seconds)),
      range: [heights[Math.floor(heights.length * 0.05)]!, heights[Math.floor(heights.length * 0.95)]!],
      sungSec,
    },
  };
}
