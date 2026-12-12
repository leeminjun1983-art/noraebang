import { EASES, parseMoveRef, type Ease, type Keyframe, type Move, type MoveLevel } from './motion';
import { MOVES } from './moves';
import { DOF_LIMITS, isDof, type Dof } from './rig';
import { DIFFICULTIES, type Difficulty } from './routines';

/**
 * M12 — choreography of one song, registered by the operator (work order §14.4, §17 "안무 데이터
 * 관리"). It says where the beats of the song are and which moves belong to which part of it, for
 * each difficulty. Moves come from the library; moves of the song itself can be written in the
 * same format (`customMoves`).
 *
 * Plain validation without a library: the same code checks the operator's input on the server
 * and reads the document in the browser.
 */

export interface ChoreographySection {
  /** Name shown to the dancer, e.g. "Chorus". */
  name: string;
  /** Beat of the song this part starts on (beat 0 is at `firstBeatSec`). */
  startBeat: number;
  /** Move references per difficulty; every difficulty fills the same number of beats. */
  moves: Record<Difficulty, string[]>;
}

export interface Choreography {
  /** Tempo of the song. */
  bpm: number;
  /** Position in the video of beat 0, in seconds. */
  firstBeatSec: number;
  /** Length of the song the choreography was made for, in seconds. */
  durationSec: number;
  sections: ChoreographySection[];
  customMoves: Move[];
}

/** How much of a song the registered choreography covers. */
export type ChoreographyCoverage = 'full' | 'partial';

export const CHOREOGRAPHY_LIMITS = {
  bpmMin: 40,
  bpmMax: 240,
  firstBeatMaxSec: 600,
  durationMinSec: 10,
  durationMaxSec: 1800,
  sections: 200,
  movesPerSection: 64,
  customMoves: 60,
  keyframes: 64,
  moveBeats: 16,
  nameLength: 40,
  /** From this share of the song on, the choreography counts as covering all of it. */
  fullCoverage: 0.9,
} as const;

export interface ChoreographyIssue {
  path: string;
  message: string;
}

export type ChoreographyResult = { ok: true; value: Choreography } | { ok: false; issues: ChoreographyIssue[] };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const MOVE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

function readCustomMove(raw: unknown, path: string, issues: ChoreographyIssue[]): Move | null {
  const issue = (at: string, message: string) => issues.push({ path: at ? `${path}.${at}` : path, message });
  if (!isRecord(raw)) {
    issue('', 'expected an object');
    return null;
  }
  const before = issues.length;
  const id = raw.id;
  if (typeof id !== 'string' || !MOVE_ID.test(id)) issue('id', 'expected lower-case letters, digits and "-" (at most 40)');
  else if (MOVES.has(id)) issue('id', `"${id}" is a move of the library — choose another id`);
  const beats = raw.beats;
  if (!isNumber(beats) || !Number.isInteger(beats) || beats < 1 || beats > CHOREOGRAPHY_LIMITS.moveBeats) issue('beats', `expected a whole number from 1 to ${CHOREOGRAPHY_LIMITS.moveBeats}`);
  const level = raw.level ?? 3;
  if (level !== 1 && level !== 2 && level !== 3) issue('level', 'expected 1, 2 or 3');
  const netTurn = raw.netTurn ?? 0;
  if (!isNumber(netTurn) || netTurn % 360 !== 0 || Math.abs(netTurn) > 720) issue('netTurn', 'expected 0, ±360 or ±720');
  const groove = raw.groove ?? 0.4;
  if (!isNumber(groove) || groove < 0 || groove > 1) issue('groove', 'expected a number from 0 to 1');

  const keyframes: Keyframe[] = [];
  if (!Array.isArray(raw.keyframes) || raw.keyframes.length === 0) issue('keyframes', 'expected at least one pose');
  else if (raw.keyframes.length > CHOREOGRAPHY_LIMITS.keyframes) issue('keyframes', `at most ${CHOREOGRAPHY_LIMITS.keyframes} poses per move`);
  else {
    let previous = -1;
    raw.keyframes.forEach((frame: unknown, index: number) => {
      const at = `keyframes.${index}`;
      if (!isRecord(frame)) {
        issue(at, 'expected an object');
        return;
      }
      const time = frame.at;
      if (!isNumber(time) || time < 0 || (isNumber(beats) && time >= beats)) issue(`${at}.at`, 'expected a beat inside the move (0 ≤ at < beats)');
      else if (time <= previous) issue(`${at}.at`, 'poses must be in order of time');
      else previous = time;
      const ease = frame.ease ?? 'hit';
      if (!(EASES as readonly unknown[]).includes(ease)) issue(`${at}.ease`, `expected one of ${EASES.join(', ')}`);
      const pose: Partial<Record<Dof, number>> = {};
      if (!isRecord(frame.pose)) issue(`${at}.pose`, 'expected an object of joint values');
      else {
        for (const [name, value] of Object.entries(frame.pose)) {
          if (!isDof(name)) issue(`${at}.pose.${name}`, 'unknown joint value');
          else if (!isNumber(value) || value < DOF_LIMITS[name][0] || value > DOF_LIMITS[name][1]) issue(`${at}.pose.${name}`, `expected a number from ${DOF_LIMITS[name][0]} to ${DOF_LIMITS[name][1]}`);
          else pose[name] = value;
        }
      }
      keyframes.push({ at: isNumber(time) ? time : 0, ease: ease as Ease, pose });
    });
  }
  if (issues.length > before) return null;
  return { id: id as string, beats: beats as number, level: level as MoveLevel, family: 'custom', keyframes, netTurn: netTurn as number, groove: groove as number };
}

/**
 * Check a choreography document. Returns the clean document, or every problem found with the
 * place it is in (so the operator can fix all of them at once).
 */
export function parseChoreography(raw: unknown): ChoreographyResult {
  const issues: ChoreographyIssue[] = [];
  const issue = (path: string, message: string) => issues.push({ path, message });
  if (!isRecord(raw)) return { ok: false, issues: [{ path: '', message: 'expected an object' }] };
  const L = CHOREOGRAPHY_LIMITS;

  const bpm = raw.bpm;
  if (!isNumber(bpm) || bpm < L.bpmMin || bpm > L.bpmMax) issue('bpm', `expected a tempo from ${L.bpmMin} to ${L.bpmMax}`);
  const firstBeatSec = raw.firstBeatSec ?? 0;
  if (!isNumber(firstBeatSec) || firstBeatSec < 0 || firstBeatSec > L.firstBeatMaxSec) issue('firstBeatSec', `expected seconds from 0 to ${L.firstBeatMaxSec}`);
  const durationSec = raw.durationSec;
  if (!isNumber(durationSec) || durationSec < L.durationMinSec || durationSec > L.durationMaxSec) issue('durationSec', `expected the length of the song in seconds (${L.durationMinSec} – ${L.durationMaxSec})`);

  const customMoves: Move[] = [];
  const customById = new Map<string, Move>();
  const rawCustom = raw.customMoves ?? [];
  if (!Array.isArray(rawCustom)) issue('customMoves', 'expected a list');
  else if (rawCustom.length > L.customMoves) issue('customMoves', `at most ${L.customMoves} moves`);
  else {
    rawCustom.forEach((item: unknown, index: number) => {
      const move = readCustomMove(item, `customMoves.${index}`, issues);
      if (!move) return;
      if (customById.has(move.id)) issue(`customMoves.${index}.id`, `"${move.id}" is used twice`);
      else {
        customById.set(move.id, move);
        customMoves.push(move);
      }
    });
  }
  const beatsOf = (ref: string): number | null => {
    const { id } = parseMoveRef(ref);
    return (MOVES.get(id) ?? customById.get(id))?.beats ?? null;
  };

  const sections: ChoreographySection[] = [];
  if (!Array.isArray(raw.sections) || raw.sections.length === 0) issue('sections', 'expected at least one part');
  else if (raw.sections.length > L.sections) issue('sections', `at most ${L.sections} parts`);
  else {
    let previousEnd = 0;
    raw.sections.forEach((item: unknown, index: number) => {
      const path = `sections.${index}`;
      if (!isRecord(item)) {
        issue(path, 'expected an object');
        return;
      }
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (!name || name.length > L.nameLength) issue(`${path}.name`, `expected a name of at most ${L.nameLength} characters`);
      const startBeat = item.startBeat;
      const startOk = isNumber(startBeat) && Number.isInteger(startBeat) && startBeat >= 0;
      if (!startOk) issue(`${path}.startBeat`, 'expected a whole beat number (0 or more)');
      else if (startBeat < previousEnd) issue(`${path}.startBeat`, `this part starts before the previous one ends (beat ${previousEnd})`);

      const moves = {} as Record<Difficulty, string[]>;
      const lengths: Partial<Record<Difficulty, number>> = {};
      const rawMoves = isRecord(item.moves) ? item.moves : null;
      if (!rawMoves) issue(`${path}.moves`, 'expected the moves for easy, medium and hard');
      for (const difficulty of DIFFICULTIES) {
        const list = rawMoves?.[difficulty];
        const at = `${path}.moves.${difficulty}`;
        if (!Array.isArray(list) || list.length === 0) {
          if (rawMoves) issue(at, 'expected at least one move');
          continue;
        }
        if (list.length > L.movesPerSection) {
          issue(at, `at most ${L.movesPerSection} moves per part`);
          continue;
        }
        let total = 0;
        let valid = true;
        list.forEach((ref: unknown, moveIndex: number) => {
          const beats = typeof ref === 'string' ? beatsOf(ref) : null;
          if (beats === null) {
            issue(`${at}.${moveIndex}`, `unknown move ${typeof ref === 'string' ? `"${ref}"` : ''}`.trim());
            valid = false;
          } else total += beats;
        });
        if (valid) {
          moves[difficulty] = list as string[];
          lengths[difficulty] = total;
        }
      }
      const beatCounts = DIFFICULTIES.map((difficulty) => lengths[difficulty]);
      if (beatCounts.every((count) => count !== undefined)) {
        if (new Set(beatCounts).size > 1) issue(`${path}.moves`, `easy, medium and hard must fill the same number of beats (now ${beatCounts.join(' / ')})`);
        else {
          if (startOk) previousEnd = (startBeat as number) + beatCounts[0]!;
          sections.push({ name, startBeat: startOk ? (startBeat as number) : 0, moves });
        }
      }
    });
  }

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: { bpm: bpm as number, firstBeatSec: firstBeatSec as number, durationSec: durationSec as number, sections, customMoves } };
}

/** Beats a part fills (the same for every difficulty of a valid document). */
export function sectionBeats(choreography: Choreography, section: ChoreographySection): number {
  const custom = new Map(choreography.customMoves.map((move) => [move.id, move]));
  let total = 0;
  for (const ref of section.moves.easy) {
    const { id } = parseMoveRef(ref);
    total += (MOVES.get(id) ?? custom.get(id))?.beats ?? 0;
  }
  return total;
}

/** Beats of the song from beat 0 to its end. */
export function songBeats(choreography: Pick<Choreography, 'bpm' | 'firstBeatSec' | 'durationSec'>): number {
  return Math.max(0, ((choreography.durationSec - choreography.firstBeatSec) * choreography.bpm) / 60);
}

/** The share of the song (0 – 1) that has moves. */
export function coveredShare(choreography: Choreography): number {
  const total = songBeats(choreography);
  if (total <= 0) return 0;
  let covered = 0;
  for (const section of choreography.sections) {
    const end = Math.min(total, section.startBeat + sectionBeats(choreography, section));
    covered += Math.max(0, end - Math.min(total, section.startBeat));
  }
  return Math.min(1, covered / total);
}

export function coverageOf(choreography: Choreography): ChoreographyCoverage {
  return coveredShare(choreography) >= CHOREOGRAPHY_LIMITS.fullCoverage ? 'full' : 'partial';
}
