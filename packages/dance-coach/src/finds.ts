import { CHECK_KEYS, CHECK_LIMITS, checkLevels, mostlyBack, type CheckKey, type ScanChecks } from './checks';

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

/** D-187: the look saw one person, only cut off at the feet, or small or large in the picture. */
export const doubtfulLook = (look: FindLook | null): boolean => look === 'body_hidden' || look === 'dancer_size';
/** Counted the earlier way: a second person in at most this share of the pictures, and one in at least this. */
const SEVERAL_AT_MOST = 0.17;
const ONE_AT_LEAST = 0.75;
/** Counted the earlier way, from this many it is a group; two or three may be one person with a doll, a poster or a mirror. */
const GROUP_FROM = 4;

export type WhoDances = 'one' | 'several' | 'nobody' | 'unknown';
/**
 * D-240 — how many people dance in a video, told once, by the look before the scan, from who moves in
 * the picture. The only place that says so: the choice of the video, the way it is scanned and its
 * score all ask here. 'unknown': nobody looked, or it was looked at before dolls and mirrors were
 * told apart, and that count says little: it is looked at again.
 */
export function whoDances({ look, checks }: { look: FindLook | null; checks: ScanChecks | null }): WhoDances {
  if (look === null || look === 'unread') return 'unknown';
  if (look === 'no_dancer') return 'nobody';
  // Looked at, and nothing was measured: it is not looked at for ever.
  if (!checks || checks.pictures === 0) return look === 'not_solo' ? 'several' : 'nobody';
  if (checks.moving) return look === 'not_solo' ? 'several' : 'one';
  if ((checks.dancers ?? 0) >= GROUP_FROM) return 'several';
  return checks.dancers === 1 && look !== 'not_solo' && checks.one >= ONE_AT_LEAST && checks.many <= SEVERAL_AT_MOST ? 'one' : 'unknown';
}

/** D-225 — how many people dance in the video, for the screen; null: not known. */
export function headcount(find: { look: FindLook | null; checks: ScanChecks | null }): number | null {
  const who = whoDances(find);
  return who === 'one' ? 1 : who === 'several' ? Math.max(2, find.checks?.dancers ?? 2) : null;
}

export type PictureFault = 'unclear' | 'dark' | 'small' | 'cuts' | 'back';
/** A stage: practice rooms are at 75 to 165, stages with coloured lights at 28 to 54 (55 videos measured on 29 December). */
const LIGHT_MIN = CHECK_LIMITS.light.okMin;

/** D-225 — why the dancer of this video cannot be read from beginning to end; null: nothing speaks against it. Asked before the video is timed or scanned. */
export function pictureFault(checks: ScanChecks): PictureFault | null {
  if (checks.none > CHECK_LIMITS.people.empty) return 'unclear';
  if (checks.light !== null && checks.light < LIGHT_MIN) return 'dark';
  if (checks.height !== null && checks.height < CHECK_LIMITS.size.warnMin) return 'small';
  // One cut in the few seconds of the look may be a flash of light; two are a film.
  if (checks.cutsPerMin > CHECK_LIMITS.cuts.warn && (checks.cutsPerMin * checks.seconds) / 60 >= 1.5) return 'cuts';
  // D-240: a dancer who shows the back most of the time (a room filmed towards its mirror): the arms are hidden by the body.
  return mostlyBack(checks) ? 'back' : null;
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
