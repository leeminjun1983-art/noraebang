import { CHECK_KEYS, checkLevels, type CheckKey, type ScanChecks } from './checks';

/**
 * D-138 — the dance videos matched to a karaoke song: why one is left out, and whether one shows a
 * single person who can be scanned for the score. The look only advises: the operator decides, and
 * how often the two agree tells when its limits are good enough to decide alone.
 */

/** Why the operator left a dance video out of a song. */
export const FIND_REASONS = ['short', 'not_dance', 'other_song', 'drifts', 'picture'] as const;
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
