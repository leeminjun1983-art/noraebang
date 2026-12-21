import { LEARNED_FPS, LEARNED_QUALITY_LIMITS, PUBLISH_SCORE, learnedCoverage, learnedScore } from '@gk/dance-coach';
import type { AttemptReason, LearnAttempt, LearnOutcome } from './types';

/** Automatic learning keeps what saw the dancer at least this much of the time; the rest waits for the operator. */
export const AUTO_KEEP_COVERAGE = 0.8;
/** Speeds the official player offers that learning may use, fastest first. */
const LEARN_RATES = [1, 0.75, 0.5, 0.25] as const;

/**
 * The fastest speed at which every frame of the video (D-123: 1/30 s, with the hands and the face)
 * can still be read, given how long one reading takes (with a tenth to spare).
 */
export function learnRate(readMs: number): number {
  const allowed = 1000 / LEARNED_FPS / (readMs * 1.1);
  return LEARN_RATES.find((rate) => rate <= allowed) ?? LEARN_RATES[LEARN_RATES.length - 1]!;
}

/** A person seen clearly enough to count (the estimator also returns faint guesses). */
export const isClear = (points: ReadonlyArray<{ visibility: number }>): boolean => {
  const body = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].map((index) => points[index]?.visibility ?? 0);
  return body.reduce((sum, value) => sum + value, 0) / body.length >= 0.5;
};

/** People seen clearly enough to count. */
export const clearPeople = (people: ReadonlyArray<ReadonlyArray<{ visibility: number }>>): number => people.filter((points) => isClear(points)).length;

/** Share of the frames in which the dancer was seen (0 when nothing was learned). */
export const outcomeCoverage = (outcome: LearnOutcome): number => (outcome.kind === 'done' && outcome.dance ? learnedCoverage(outcome.dance) : 0);

/** D-115: the score of what was learned (null when nothing was). */
export const outcomeScore = (outcome: LearnOutcome): number | null => (outcome.kind === 'done' && outcome.dance ? (learnedScore(outcome.dance)?.score ?? null) : null);

/** D-115: the automatic learning keeps a video only when its scan scores enough to be published (PUBLISH_SCORE, D-118: 90). */
export const autoKeeps = (outcome: LearnOutcome): boolean => (outcomeScore(outcome) ?? 0) >= PUBLISH_SCORE;

/** Why the automatic learning did not keep a video (for the operator's review box). */
export function reviewReason(outcome: LearnOutcome): AttemptReason {
  if (outcome.kind === 'unplayable') return 'unplayable';
  if (outcome.kind === 'too_long') return 'too_long';
  if (outcome.kind === 'done' && outcome.dance) {
    if ((outcome.dance.quality?.cutsPerMin ?? 0) > LEARNED_QUALITY_LIMITS.cutsPerMin) return 'camera_cuts';
    if (outcomeCoverage(outcome) < AUTO_KEEP_COVERAGE) return 'low_coverage';
    return 'low_score';
  }
  return 'no_dancer';
}

/** D-117 — the videos of one song waiting for the operator, newest first. */
export interface SongGroup {
  key: string;
  first: LearnAttempt;
  others: LearnAttempt[];
}

/** One row per song: the same song is not listed once per dance video (D-117). */
export function groupBySong(items: readonly LearnAttempt[]): SongGroup[] {
  const groups = new Map<string, SongGroup>();
  for (const item of items) {
    const key = item.songVideoId || `video:${item.danceVideoId}`;
    const group = groups.get(key);
    if (group) group.others.push(item);
    else groups.set(key, { key, first: item, others: [] });
  }
  return [...groups.values()];
}

