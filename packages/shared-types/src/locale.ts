/** ISO 3166-1 alpha-2, upper case (e.g. KR, JP, US). */
export type CountryCode = string;
export const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/;

export function isCountryCode(value: unknown): value is CountryCode {
  return typeof value === 'string' && COUNTRY_CODE_PATTERN.test(value);
}

/** BCP 47 language tag (loosely validated). */
export const LANGUAGE_TAG_PATTERN = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/**
 * Writing systems the pronunciation module can render into (work order §8).
 * A "target script" is how the user wants to READ the pronunciation,
 * not a translation target. Chinese pinyin is written in Latin letters, so it is "latin".
 */
export const TARGET_SCRIPTS = ['hangul', 'latin', 'katakana'] as const;
export type TargetScript = (typeof TARGET_SCRIPTS)[number];

export function isTargetScript(value: unknown): value is TargetScript {
  return typeof value === 'string' && (TARGET_SCRIPTS as readonly string[]).includes(value);
}

/** Languages lyrics can be written in (source of pronunciation conversion). */
export const LYRIC_LANGUAGES = ['ko', 'ja', 'en', 'zh', 'other'] as const;
export type LyricLanguage = (typeof LYRIC_LANGUAGES)[number];
