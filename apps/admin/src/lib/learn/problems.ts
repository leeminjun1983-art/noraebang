import { checkLevels, type DanceReview, type LimbName, type ReviewStretch } from '@gk/dance-coach';
import { songVersion } from '@gk/search';
import { isUnfit, plainFirst, type DanceFind, type FindSong, type LearnedSummary, type MotionItem } from '@gk/dance-board';

/** D-157 — the four panels of 댄스모션검수 and what can be wrong in each (the server keeps the same names). */
export type PanelId = 'song' | 'dance' | 'motion' | 'character';
export const PANEL_PROBLEMS = {
  song: ['song_unplayable', 'song_no_melody', 'song_male_key', 'song_female_key', 'song_chorus', 'song_other'],
  dance: ['dance_unplayable', 'dance_many', 'dance_blurry', 'dance_cropped', 'dance_timing', 'dance_other'],
  motion: ['motion_arm', 'motion_leg', 'motion_head', 'motion_shaky', 'motion_detail'],
  character: ['character_mirrored', 'character_differs'],
} as const satisfies Record<PanelId, readonly string[]>;
export type DanceProblem = (typeof PANEL_PROBLEMS)[PanelId][number];
export const ALL_PROBLEMS: readonly DanceProblem[] = Object.values(PANEL_PROBLEMS).flat();

/** Same shapes as the server's dance problems service (apps/server/src/services/dance-problems.ts). */
export interface ProblemBoard {
  open: Array<{ songVideoId: string; danceVideoId: string; problem: DanceProblem; by: 'program' | 'person'; tries: number }>;
  kinds: Array<{ problem: DanceProblem; open: number; fixed: number }>;
  avoided: Array<{ channelTitle: string; videos: number }>;
}

/** After this many scans for the same problem another dance video is offered instead of one more scan. */
export const TRIES_MAX = 2;
/** The moves are said to be shaky from this many doubtful stretches on, or this share of the dance. */
const STRETCHES = { count: 2, share: 0.1 } as const;
/** Fingers and face read in fewer of the frames than this: as good as not read. */
const DETAIL_SEEN = 0.05;

export interface FoundProblem {
  problem: DanceProblem;
  /** Where in the dance video (doubtful stretches), first to last. */
  at: number[];
  /** The limb, when it is one only. */
  limb: LimbName | null;
}

const VERSIONS = { no_melody: 'song_no_melody', male_key: 'song_male_key', female_key: 'song_female_key', chorus: 'song_chorus' } as const;

/** What the program finds wrong by itself. `refused`: the players that cannot play here, as seen just now. */
export function findProblems(item: MotionItem, review: DanceReview | null, refused: { song?: boolean; dance?: boolean } = {}): FoundProblem[] {
  const out: FoundProblem[] = [];
  const add = (problem: DanceProblem, stretches: readonly ReviewStretch[] = [], limb: LimbName | null = null) => out.push({ problem, at: stretches.map((stretch) => stretch.fromSec), limb });

  const version = songVersion(item.song.title);
  if (item.song.songVideoId !== '' && (refused.song || !item.song.playable)) add('song_unplayable');
  if (version !== 'standard') add(VERSIONS[version]);

  if (refused.dance || item.attempt?.reason === 'unplayable') add('dance_unplayable');
  const failed = item.learned ? null : item.attempt?.reason;
  const checks = item.learned?.quality?.checks ?? item.attempt?.checks ?? item.find.checks;
  const levels = checks ? checkLevels(checks) : null;
  // The look before the scan counts until it is scanned, or a person said otherwise.
  const look = item.learned || item.find.solo === true ? null : item.find.look;
  // D-160: with the one to follow pressed by the operator, the others do no harm.
  if (!item.learned?.quality?.picked && (levels?.people === 'bad' || look === 'not_solo' || failed === 'not_solo')) add('dance_many');
  if (levels?.picture === 'bad') add('dance_blurry');
  if (levels?.body === 'bad' || look === 'body_hidden' || failed === 'body_hidden') add('dance_cropped');
  if (item.find.sound === 'drift' && item.find.verdict !== 'use') add('dance_timing');
  if (item.find.sound === 'none' && item.find.verdict !== 'use') add('dance_other');

  if (review) {
    const often = (stretches: readonly ReviewStretch[]) => stretches.length >= STRETCHES.count || (stretches.length > 0 && stretches.length >= review.stretches.length * STRETCHES.share);
    for (const [problem, limbs] of [
      ['motion_arm', ['armL', 'armR']],
      ['motion_leg', ['legL', 'legR']],
    ] as const) {
      const where = review.stretches.filter((stretch) => stretch.wrong.some((limb) => (limbs as readonly LimbName[]).includes(limb)));
      const named = limbs.filter((limb) => where.some((stretch) => stretch.wrong.includes(limb)));
      // D-214: each of these is a second or more of wrong moves: one is enough.
      if (where.length > 0) add(problem, where, named.length === 1 ? named[0]! : null);
    }
    const shaky = review.stretches.filter((stretch) => stretch.reasons.includes('shaky'));
    if (often(shaky)) add('motion_shaky', shaky);
  }
  const quality = item.learned?.quality;
  if (quality && (quality.hands ?? 0) < DETAIL_SEEN && (quality.face ?? 0) < DETAIL_SEEN) add('motion_detail');
  return out;
}

/** D-160: several people in the video, as far as is known: the operator is offered to press the one to scan. */
export function severalPeople(item: MotionItem): boolean {
  const checks = item.learned?.quality?.checks ?? item.attempt?.checks ?? item.find.checks;
  if (checks && checks.pictures > 0) return checkLevels(checks).people !== 'ok' && checks.many > 0.1;
  return item.find.group || item.find.look === 'not_solo' || item.attempt?.reason === 'not_solo';
}

/** What the program can judge for this dance now: only of these is one not found any more put right. */
export function lookedFor(review: DanceReview | null): DanceProblem[] {
  const always: DanceProblem[] = ['song_no_melody', 'song_male_key', 'song_female_key', 'song_chorus', 'dance_many', 'dance_blurry', 'dance_cropped', 'dance_timing', 'dance_other'];
  // D-214: whether a limb is wrong cannot be told of an earlier scan: what was said of it stays until the next one.
  return review ? [...always, ...(review.measured ? (['motion_arm', 'motion_leg'] as const) : []), 'motion_shaky', 'motion_detail'] : always;
}

export type Fix = 'swapSong' | 'standard' | 'songLink' | 'nextDance' | 'timing' | 'rescan' | 'mirror';
/** What a press does; a scan that did not help twice gives way to another dance video. */
export function fixFor(problem: DanceProblem, tries: number): Fix {
  if (problem === 'song_unplayable') return 'swapSong';
  if (problem === 'song_other') return 'songLink';
  if (problem.startsWith('song_')) return 'standard';
  if (problem === 'dance_timing') return 'timing';
  if (problem.startsWith('dance_')) return 'nextDance';
  if (problem === 'character_mirrored') return 'mirror';
  return tries >= TRIES_MAX ? 'nextDance' : 'rescan';
}

/** What to read slower: where the program doubts, and what the operator was looking at (the whole of it when neither is known). */
export function slowStretches(doubtful: ReadonlyArray<{ fromSec: number; toSec: number }>, lookingAt: number): Array<{ fromSec: number; toSec: number }> {
  if (lookingAt <= 0) return doubtful.length > 0 ? [...doubtful] : [{ fromSec: 0, toSec: 3600 }];
  return [...doubtful, { fromSec: Math.max(0, lookingAt - 5), toSec: lookingAt + 5 }].sort((a, b) => a.fromSec - b.fromSec);
}

/** The next dance video of the song to scan: one sent on already first, then the most promising; null when none is left. */
export function nextDance(song: FindSong, scanned: ReadonlySet<string>): DanceFind | null {
  const open = song.finds.filter((find) => find.kind === 'dance' && find.verdict !== 'drop' && find.solo !== false && find.look !== 'not_solo' && !find.group && !isUnfit(find) && !scanned.has(find.danceVideoId));
  return plainFirst(open.filter((find) => find.solo === true), song.durationSec)[0] ?? plainFirst(open, song.durationSec)[0] ?? null;
}

/** The scanned videos of a song, in the order they were first scanned. */
export function scannedOfSong(items: readonly MotionItem[], songVideoId: string): MotionItem[] {
  const first = (learned: LearnedSummary) => learned.firstLearnedAt ?? learned.learnedAt;
  return items.filter((item) => songVideoId !== '' && item.song.songVideoId === songVideoId && item.learned !== null).sort((a, b) => first(a.learned!).localeCompare(first(b.learned!)) || a.key.localeCompare(b.key));
}
