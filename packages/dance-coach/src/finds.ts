import { CHECK_KEYS, checkLevels, type CheckKey, type ScanChecks } from './checks';

/**
 * D-138 — the dance videos matched to a karaoke song: why one is left out, and whether one shows a
 * single person who can be scanned for the score. The look only advises: the operator decides, and
 * how often the two agree tells when its limits are good enough to decide alone.
 */

/** Why the operator left a dance video out of a song. */
export const FIND_REASONS = ['same', 'short', 'not_dance', 'other_song', 'drifts', 'picture', 'unplayable', 'other'] as const;
export type FindReason = (typeof FIND_REASONS)[number];

/** How the look before the scan ended ('': every rule kept; 'unread': it did not play or could not be read). */
export const FIND_LOOKS = ['', 'no_dancer', 'not_solo', 'body_hidden', 'dancer_size', 'camera_cuts', 'unread'] as const;
export type FindLook = (typeof FIND_LOOKS)[number];

export type FindVerdict = '' | 'use' | 'drop';
export type FindAdvice = 'good' | 'look' | 'poor';

/**
 * 'poor': more than one person, nobody, or nothing readable. 'good': every rule of the look is kept
 * and no item of the sheet is bad. Everything else is for a person to see, camera cuts included
 * (a scan can follow some of them).
 */
export function findAdvice(look: FindLook, checks: ScanChecks | null): FindAdvice {
  if (look === 'unread' || look === 'no_dancer' || look === 'not_solo') return 'poor';
  if (!checks || checks.pictures === 0) return 'look';
  const levels = checkLevels(checks);
  if (levels.people === 'bad') return 'poor';
  return look === '' && badItems(checks).length === 0 ? 'good' : 'look';
}

/**
 * D-140: one person dances (seen alone in nearly every picture) and can be read: sent to the motion
 * review by the program. Cuts, light or clothes do not hold it back, the reading tells how good it
 * is; a body mostly out of the picture or too small does.
 */
export function oneDancer(look: FindLook | null, checks: ScanChecks | null): boolean {
  if (look !== '' && look !== 'camera_cuts') return false;
  return checks !== null && checks.pictures > 0 && checkLevels(checks).people === 'ok';
}

/** D-187: the look saw one person, only cut off at the feet, or small or large in the picture. */
export const doubtfulLook = (look: FindLook | null): boolean => look === 'body_hidden' || look === 'dancer_size';
/** Several people in at most this share of the pictures of the look (a doubled picture, a mirror for a moment) ... */
const SEVERAL_AT_MOST = 0.17;
/** ... and one person in at least this share. */
const ONE_AT_LEAST = 0.75;

/**
 * D-187 — one person dances, as far as twelve seconds tell. The look puts the videos in order; it is
 * the scan of the whole video that tells whether the moves can be read, by its score. Solo covers
 * that scan at 90 and more were kept back for good by a look that missed a foot in some pictures.
 */
export function worthScan(look: FindLook | null, checks: ScanChecks | null): boolean {
  if (oneDancer(look, checks)) return true;
  if (look !== '' && look !== 'camera_cuts' && !doubtfulLook(look)) return false;
  return checks !== null && checks.pictures > 0 && checks.one >= ONE_AT_LEAST && checks.many <= SEVERAL_AT_MOST;
}

/** The items of the sheet that are bad, in its order. */
export function badItems(checks: ScanChecks): CheckKey[] {
  const levels = checkLevels(checks);
  return CHECK_KEYS.filter((key) => levels[key] === 'bad');
}

/** Of the videos the look was sure about and the operator called solo or not: how many they agree on. */
export function findAgreement(items: ReadonlyArray<{ advice: FindAdvice | null; solo: boolean | null }>): { agree: number; total: number } {
  const both = items.filter((item) => item.solo !== null && (item.advice === 'good' || item.advice === 'poor'));
  return { agree: both.filter((item) => (item.advice === 'good') === item.solo).length, total: both.length };
}
