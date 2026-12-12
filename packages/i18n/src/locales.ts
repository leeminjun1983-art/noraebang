/**
 * UI languages shipped with the app (M01).
 * Only languages with a complete message catalog are listed — a language never appears in the
 * picker with English text behind it.
 * To add a language: add `locales/<code>.json` (same keys as en.json), register it in
 * `messages.ts`, and add an entry here. `locale-completeness.test.ts` fails until the file is complete.
 */
export interface LocaleInfo {
  /** URL segment and BCP 47 tag. */
  code: string;
  /** Name in the language itself (shown in the language picker). */
  name: string;
  /** English name (for admin screens and docs). */
  english: string;
  dir: 'ltr' | 'rtl';
  /** Country assumed when nothing better is known (search profile default). */
  defaultCountry: string | null;
}

export const LOCALES = [
  { code: 'en', name: 'English', english: 'English', dir: 'ltr', defaultCountry: 'US' },
  { code: 'ko', name: '한국어', english: 'Korean', dir: 'ltr', defaultCountry: 'KR' },
] as const satisfies readonly LocaleInfo[];

export type LocaleCode = (typeof LOCALES)[number]['code'];
export const LOCALE_CODES: readonly LocaleCode[] = LOCALES.map((l) => l.code);
export const DEFAULT_LOCALE: LocaleCode = 'en';

export function isLocaleCode(value: unknown): value is LocaleCode {
  return typeof value === 'string' && (LOCALE_CODES as readonly string[]).includes(value);
}

export function getLocaleInfo(code: string): LocaleInfo {
  return LOCALES.find((l) => l.code === code) ?? LOCALES[0];
}
