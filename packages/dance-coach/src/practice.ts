import type { ChoreographyCoverage } from './choreography';
import { beatAt, secondsAt, type Tempo } from './clock';
import { locate, sectionStartBeat, type DanceTimeline } from './timeline';

/**
 * M12 — practice helpers (work order §14.3): what a song supports, repeating a part, starting
 * from a part, and how much of the dance was practised.
 */

/**
 * What a song offers the dancer (work order §14.4):
 *   full     choreography for the whole song
 *   partial  choreography for some parts of the song
 *   basic    no choreography — the practice routine only
 *   none     nothing (the operator switched practice moves off, or dance for this song)
 */
export const DANCE_SUPPORT = ['full', 'partial', 'basic', 'none'] as const;
export type DanceSupport = (typeof DANCE_SUPPORT)[number];

export const isDanceSupport = (value: unknown): value is DanceSupport => typeof value === 'string' && (DANCE_SUPPORT as readonly string[]).includes(value);

export function resolveSupport(input: { coverage: ChoreographyCoverage | null; basicPractice: boolean; blocked?: boolean }): DanceSupport {
  if (input.blocked) return 'none';
  if (input.coverage) return input.coverage;
  return input.basicPractice ? 'basic' : 'none';
}

// ---- Repeating a part and starting from a part ---------------------------------------------------

export interface RepeatRange {
  sectionIndex: number;
  startSec: number;
  endSec: number;
}

/**
 * The stretch of the video a part occupies. The practice routine comes round again and again:
 * the stretch is the one the song is in now (or the next one, when the song is past it).
 */
export function sectionRange(timeline: DanceTimeline, tempo: Tempo, sectionIndex: number, positionSec: number): RepeatRange | null {
  const section = timeline.sections[sectionIndex];
  if (!section) return null;
  let lap = 0;
  if (timeline.loop) {
    const beat = Math.max(0, beatAt(positionSec, tempo));
    lap = Math.floor(beat / timeline.beats);
    // Already past this part in the current round: take it in the next one.
    if (beat - lap * timeline.beats >= section.startBeat + section.beats) lap += 1;
  }
  const startBeat = sectionStartBeat(timeline, sectionIndex, lap);
  if (startBeat === null) return null;
  return { sectionIndex, startSec: Math.max(0, secondsAt(startBeat, tempo)), endSec: secondsAt(startBeat + section.beats, tempo) };
}

/**
 * While a part is repeated: where to send the video, or null to let it play. The video goes back
 * to the start of the part when it reaches the end — or when it is anywhere else.
 */
export function repeatSeek(range: RepeatRange, positionSec: number, durationSec: number | null): number | null {
  // A part that reaches past the end of the video ends with the video.
  const end = durationSec && durationSec > 0 ? Math.min(range.endSec, durationSec - 0.25) : range.endSec;
  if (end - range.startSec < 1) return null; // nothing worth repeating
  if (positionSec >= end || positionSec < range.startSec - 0.75) return range.startSec;
  return null;
}

// ---- How much was practised ----------------------------------------------------------------------

/** Beats that were danced through, per part: `done[sectionIndex][beat]`. */
export interface PracticeProgress {
  done: boolean[][];
}

/** A part counts as practised from this share of its beats on. */
export const SECTION_DONE_SHARE = 0.9;

export function emptyProgress(timeline: DanceTimeline): PracticeProgress {
  return { done: timeline.sections.map((section) => new Array<boolean>(Math.max(1, Math.round(section.beats))).fill(false)) };
}

/** Note that the song played through this beat. Returns the same object when nothing changed. */
export function markBeat(progress: PracticeProgress, timeline: DanceTimeline, songBeat: number): PracticeProgress {
  if (songBeat < 0) return progress;
  const position = locate(timeline, songBeat);
  if (position.section.kind === 'gap') return progress;
  const row = progress.done[position.section.index];
  const index = Math.floor(position.beat - position.section.startBeat);
  if (!row || index < 0 || index >= row.length || row[index]) return progress;
  const done = progress.done.map((item) => (item === row ? [...item] : item));
  done[position.section.index]![index] = true;
  return { done };
}

export interface ProgressSummary {
  /** Share of each part that was practised (0 – 1); gaps are always 0. */
  sections: number[];
  /** Parts with moves, and how many of them were practised. */
  total: number;
  completed: number;
  /** Share of all beats with moves that were practised (0 – 1). */
  overall: number;
}

export function summarizeProgress(progress: PracticeProgress, timeline: DanceTimeline): ProgressSummary {
  let beats = 0;
  let danced = 0;
  let total = 0;
  let completed = 0;
  const sections = timeline.sections.map((section, index) => {
    const row = progress.done[index] ?? [];
    if (section.kind === 'gap' || row.length === 0) return 0;
    const count = row.filter(Boolean).length;
    const share = count / row.length;
    beats += row.length;
    danced += count;
    total += 1;
    if (share >= SECTION_DONE_SHARE) completed += 1;
    return share;
  });
  return { sections, total, completed, overall: beats > 0 ? danced / beats : 0 };
}
