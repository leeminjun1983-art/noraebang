import { sectionBeats, songBeats, type Choreography } from './choreography';
import { buildTrack, measureComplexity, parseMoveRef, performPose, trackPose, type Complexity, type Move, type MoveLevel, type PlacedMove, type Track } from './motion';
import { IDLE_MOVE, MOVES } from './moves';
import type { Pose } from './rig';
import { PRACTICE_PARTS, type Difficulty } from './routines';

/**
 * M12 — what the coach dances for one song at one difficulty: the moves on the beats of the song,
 * grouped in parts ("sections") that can be repeated and started from (work order §14.3).
 */

/**
 *  practice      a part of the practice routine
 *  choreography  a part of the choreography registered for the song
 *  gap           a stretch of the song without choreography (the coach waits in place)
 */
export type SectionKind = 'practice' | 'choreography' | 'gap';

export interface TimelineSection {
  index: number;
  kind: SectionKind;
  /** Stable id of a practice part ("a" – "d"); the name of a choreography part otherwise. */
  id: string;
  /** Name given by the operator; null for practice parts and gaps (the screen names those). */
  name: string | null;
  startBeat: number;
  beats: number;
}

export interface TimelineMove {
  /** The reference as written ("step-touch", "diagonal-point@m"). */
  ref: string;
  id: string;
  mirrored: boolean;
  level: MoveLevel;
  /** True for a move written for this song by the operator (it has no built-in name or guidance). */
  custom: boolean;
  startBeat: number;
  beats: number;
  sectionIndex: number;
}

export interface DanceTimeline {
  source: 'practice' | 'choreography';
  difficulty: Difficulty;
  track: Track;
  sections: readonly TimelineSection[];
  moves: readonly TimelineMove[];
  /** Length in beats (one pass of a looping timeline). */
  beats: number;
  /** A practice timeline starts again after its last beat. */
  loop: boolean;
  /** How demanding the moves are — measured on the parts with moves, never on the tempo. */
  complexity: Complexity;
}

export const BEATS_PER_BAR = 4;

interface Draft {
  sections: TimelineSection[];
  moves: TimelineMove[];
  placed: PlacedMove[];
}

function place(draft: Draft, refs: readonly string[], startBeat: number, sectionIndex: number, lookup: (id: string) => Move | undefined, customIds: ReadonlySet<string>): number {
  let beat = startBeat;
  for (const ref of refs) {
    const { id, mirrored } = parseMoveRef(ref);
    const move = lookup(id);
    if (!move) continue; // validated documents have none; a damaged one simply loses the move
    draft.moves.push({ ref, id, mirrored, level: move.level, custom: customIds.has(id), startBeat: beat, beats: move.beats, sectionIndex });
    draft.placed.push({ move, mirrored, startBeat: beat });
    beat += move.beats;
  }
  return beat;
}

function fillWithIdle(draft: Draft, startBeat: number, endBeat: number, sectionIndex: number): void {
  for (let beat = startBeat; beat < endBeat; beat += IDLE_MOVE.beats) {
    const beats = Math.min(IDLE_MOVE.beats, endBeat - beat);
    draft.moves.push({ ref: IDLE_MOVE.id, id: IDLE_MOVE.id, mirrored: false, level: 0, custom: false, startBeat: beat, beats, sectionIndex });
    draft.placed.push({ move: IDLE_MOVE, mirrored: false, startBeat: beat });
  }
}

function finish(draft: Draft, source: DanceTimeline['source'], difficulty: Difficulty, beats: number, loop: boolean): DanceTimeline {
  const track = buildTrack(draft.placed, { beats, loop });
  // The measure looks at real moves only: waiting in a gap is not part of the difficulty.
  const danced = draft.placed.filter((item) => item.move.level > 0);
  const dancedBeats = danced.reduce((sum, item) => sum + item.move.beats, 0);
  const complexity = measureComplexity({ points: buildTrack(danced, { beats, loop }).points, beats: Math.max(1, dancedBeats) });
  return { source, difficulty, track, sections: draft.sections, moves: draft.moves, beats, loop, complexity };
}

const practiceCache = new Map<Difficulty, DanceTimeline>();

/** The practice routine at a difficulty: four parts, repeated for as long as the song plays. */
export function practiceTimeline(difficulty: Difficulty): DanceTimeline {
  const cached = practiceCache.get(difficulty);
  if (cached) return cached;
  const draft: Draft = { sections: [], moves: [], placed: [] };
  let beat = 0;
  PRACTICE_PARTS.forEach((part, index) => {
    const end = place(draft, part.moves[difficulty], beat, index, (id) => MOVES.get(id), new Set());
    draft.sections.push({ index, kind: 'practice', id: part.id, name: null, startBeat: beat, beats: end - beat });
    beat = end;
  });
  const timeline = finish(draft, 'practice', difficulty, beat, true);
  practiceCache.set(difficulty, timeline);
  return timeline;
}

/**
 * The choreography of a song at a difficulty. Stretches of the song without moves become "gap"
 * parts in which the coach waits (work order §14.4 "일부 구간 지원").
 */
export function choreographyTimeline(choreography: Choreography, difficulty: Difficulty): DanceTimeline {
  const custom = new Map(choreography.customMoves.map((move) => [move.id, move]));
  const customIds = new Set(custom.keys());
  const lookup = (id: string) => MOVES.get(id) ?? custom.get(id);
  const draft: Draft = { sections: [], moves: [], placed: [] };
  const total = Math.max(1, Math.ceil(songBeats(choreography)));
  let beat = 0;
  const gap = (until: number) => {
    if (until <= beat) return;
    const index = draft.sections.length;
    draft.sections.push({ index, kind: 'gap', id: `gap-${index}`, name: null, startBeat: beat, beats: until - beat });
    fillWithIdle(draft, beat, until, index);
    beat = until;
  };
  for (const section of [...choreography.sections].sort((a, b) => a.startBeat - b.startBeat)) {
    if (section.startBeat < beat) continue; // overlapping parts cannot come out of a validated document
    gap(section.startBeat);
    const index = draft.sections.length;
    const beats = sectionBeats(choreography, section);
    place(draft, section.moves[difficulty], beat, index, lookup, customIds);
    draft.sections.push({ index, kind: 'choreography', id: section.name, name: section.name, startBeat: beat, beats });
    beat += beats;
  }
  gap(total);
  return finish(draft, 'choreography', difficulty, Math.max(beat, total), false);
}

export interface TimelinePosition {
  /** How many times a looping timeline has started again. */
  lap: number;
  /** Beat inside the timeline (0 ≤ beat < beats; the last beat is held on a timeline that does not loop). */
  beat: number;
  section: TimelineSection;
  move: TimelineMove;
  /** Beat inside the move. */
  moveBeat: number;
  /** 0 – 3: the count of the bar. */
  count: number;
}

function lastAtOrBefore<T extends { startBeat: number }>(items: readonly T[], beat: number): T {
  let low = 0;
  let high = items.length - 1;
  let found = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (items[mid]!.startBeat <= beat) {
      found = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  return items[found]!;
}

/** Where a beat of the song falls: which part, which move, which count. */
export function locate(timeline: DanceTimeline, songBeat: number): TimelinePosition {
  let lap = 0;
  let beat = songBeat;
  if (timeline.loop) {
    lap = Math.floor(songBeat / timeline.beats);
    beat = songBeat - lap * timeline.beats;
  } else {
    beat = Math.min(Math.max(songBeat, 0), Math.max(0, timeline.beats - 1e-6));
  }
  const section = lastAtOrBefore(timeline.sections, beat);
  const move = lastAtOrBefore(timeline.moves, beat);
  const whole = Math.floor(songBeat);
  return { lap, beat, section, move, moveBeat: beat - move.startBeat, count: ((whole % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR };
}

/** The pose of the coach at a beat of the song. */
export function timelinePose(timeline: DanceTimeline, songBeat: number): Pose {
  return trackPose(timeline.track, songBeat);
}

/** The pose the coach shows at a beat of the song: the same pose, performed naturally (`performPose`). */
export function timelinePerformPose(timeline: DanceTimeline, songBeat: number): Pose {
  return performPose(timeline.track, songBeat);
}

/** The move that follows the one at this position (the first one again at the end of a looping timeline). */
export function nextMove(timeline: DanceTimeline, position: TimelinePosition): TimelineMove | null {
  const index = timeline.moves.indexOf(position.move);
  const next = timeline.moves[index + 1];
  if (next) return next;
  return timeline.loop ? (timeline.moves[0] ?? null) : null;
}

/** The first beat of a part in the song, for the lap the song is in (work order §14.3 "시작 위치 선택"). */
export function sectionStartBeat(timeline: DanceTimeline, sectionIndex: number, lap = 0): number | null {
  const section = timeline.sections[sectionIndex];
  if (!section) return null;
  return (timeline.loop ? Math.max(0, lap) * timeline.beats : 0) + section.startBeat;
}
