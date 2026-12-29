import { CHECK_KEYS, CHECK_LIMITS, checkLevels, type CheckKey, type ScanChecks } from './checks';
import { CROWD_MAX } from './crowd';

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

/** D-190: what the operator's "next video" writes with the video that was passed over. */
export const PASSED_NOTE = '보다가 다음 영상으로 넘김';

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
  return checks !== null && oneSeen(checks);
}
const oneSeen = (checks: ScanChecks): boolean => checks.pictures > 0 && checks.one >= ONE_AT_LEAST && checks.many <= SEVERAL_AT_MOST;

/**
 * D-235 — one person dances in it, by everything that is known: the pose reader, the count and the
 * title. A title that says a duo or a group is believed unless exactly one was counted: of two people
 * the pose reader often finds only one, and reading "one person" then jumped between the two
 * (158 times a minute, 29 December). The only place that tells one from several.
 */
export function seenAlone(find: { look: FindLook | null; checks: ScanChecks | null; group: boolean }): boolean {
  return worthScan(find.look, find.checks) && !(find.group && (find.checks?.dancers ?? 2) > 1);
}

/** D-225: from this many counted close up it is a group, whatever the pose reader saw. Two may be one person and a mirror. */
export const GROUP_FROM = 3;

/** D-225 — how many people dance in the video, for the screen; null: several, never counted, or nothing seen yet. */
export function headcount(checks: ScanChecks | null | undefined): number | null {
  if (!checks || checks.pictures === 0) return null;
  const { dancers } = checks;
  if (dancers !== undefined && dancers >= GROUP_FROM) return dancers;
  if (oneSeen(checks)) return 1;
  if (dancers === undefined) return null;
  return checks.many > SEVERAL_AT_MOST ? 2 : dancers;
}

export type CrowdFault = 'many' | 'dark' | 'small' | 'cuts';
/** A stage: practice rooms are at 75 to 165, stages with coloured lights at 28 to 54 (55 videos measured on 29 December). */
const LIGHT_MIN = CHECK_LIMITS.light.okMin;

/**
 * D-225 — why nobody of this group can be followed from beginning to end; null: nothing speaks
 * against it. Asked before the video is timed or scanned, so that neither is done in vain.
 */
export function crowdFault(checks: ScanChecks): CrowdFault | null {
  if ((headcount(checks) ?? 0) > CROWD_MAX) return 'many';
  if (checks.light !== null && checks.light < LIGHT_MIN) return 'dark';
  if (checks.height !== null && checks.height < CHECK_LIMITS.size.warnMin) return 'small';
  // One cut in the few seconds of the look may be a flash of light; two are a film.
  if (checks.cutsPerMin > CHECK_LIMITS.cuts.warn && (checks.cutsPerMin * checks.seconds) / 60 >= 1.5) return 'cuts';
  return null;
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
