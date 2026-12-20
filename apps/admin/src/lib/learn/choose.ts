import { LEARNED_FPS, LEARNED_QUALITY_LIMITS, learnedCoverage, learnedQualityOk } from '@gk/dance-coach';
import { cameraRank } from '@gk/search';
import type { AttemptReason, LearnOutcome } from './types';

/** Automatic learning keeps what saw the dancer at least this much of the time; the rest waits for the operator. */
export const AUTO_KEEP_COVERAGE = 0.8;
/** Speeds the official player offers that learning may use, fastest first. */
const LEARN_RATES = [1, 0.75, 0.5, 0.25] as const;

/**
 * The fastest speed at which every tenth of a second of the video can still be read, given how
 * long one reading takes (with a tenth to spare).
 */
export function learnRate(readMs: number): number {
  const allowed = 1000 / LEARNED_FPS / (readMs * 1.1);
  return LEARN_RATES.find((rate) => rate <= allowed) ?? LEARN_RATES[LEARN_RATES.length - 1]!;
}

/**
 * D-107, D-109: which dance video to learn. A camera that cuts between angles (a music video, a
 * stage) only when nothing else plays; then the fewest dancers; then a fixed camera (a practice
 * video); then one person dancing.
 */
export function better(a: { title: string; solo: boolean }, aCount: number, b: { title: string; solo: boolean }, bCount: number): boolean {
  const moving = (option: { title: string }) => cameraRank(option.title) === 2;
  if (moving(a) !== moving(b)) return !moving(a);
  if (aCount !== bCount) return aCount < bCount;
  const rank = cameraRank(a.title) - cameraRank(b.title);
  if (rank !== 0) return rank < 0;
  return a.solo && !b.solo;
}

/** People seen clearly enough to count (the estimator also returns faint guesses). */
export const clearPeople = (people: ReadonlyArray<ReadonlyArray<{ visibility: number }>>): number =>
  people.filter((points) => {
    const body = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].map((index) => points[index]?.visibility ?? 0);
    return body.reduce((sum, value) => sum + value, 0) / body.length >= 0.5;
  }).length;

/** Share of the frames in which the dancer was seen (0 when nothing was learned). */
export const outcomeCoverage = (outcome: LearnOutcome): number => (outcome.kind === 'done' && outcome.dance ? learnedCoverage(outcome.dance) : 0);

/** D-105: the automatic learning keeps a video only when the dancer was seen enough and the motion was steady. */
export const autoKeeps = (outcome: LearnOutcome): boolean =>
  outcome.kind === 'done' && outcome.dance !== null && outcomeCoverage(outcome) >= AUTO_KEEP_COVERAGE && learnedQualityOk(outcome.dance.quality);

/** Why the automatic learning did not keep a video (for the operator's review box). */
export function reviewReason(outcome: LearnOutcome): AttemptReason {
  if (outcome.kind === 'unplayable') return 'unplayable';
  if (outcome.kind === 'too_long') return 'too_long';
  if (outcome.kind === 'done' && outcome.dance) {
    if ((outcome.dance.quality?.cutsPerMin ?? 0) > LEARNED_QUALITY_LIMITS.cutsPerMin) return 'camera_cuts';
    return outcomeCoverage(outcome) >= AUTO_KEEP_COVERAGE ? 'unsteady' : 'low_coverage';
  }
  return 'no_dancer';
}
