import { z } from 'zod';

/** ISO 3166-1 alpha-2, upper case (e.g. KR, JP, US). */
export const CountryCodeSchema = z.string().regex(/^[A-Z]{2}$/, 'invalid country code');
export type CountryCode = string;

/** BCP 47 language tag (loosely validated). */
export const LanguageTagSchema = z.string().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, 'invalid language tag');

/**
 * Writing systems the pronunciation module can render into (work order §8).
 * A "target script" is how the user wants to READ the pronunciation,
 * not a translation target.
 */
export const TARGET_SCRIPTS = ['hangul', 'latin', 'katakana', 'pinyin'] as const;
export type TargetScript = (typeof TARGET_SCRIPTS)[number];

/** Languages lyrics can be written in (source of pronunciation conversion). */
export const LYRIC_LANGUAGES = ['ko', 'ja', 'en', 'zh', 'other'] as const;
export type LyricLanguage = (typeof LYRIC_LANGUAGES)[number];
