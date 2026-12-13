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
  { code: 'ja', name: '日本語', english: 'Japanese', dir: 'ltr', defaultCountry: 'JP' },
  { code: 'zh-CN', name: '简体中文', english: 'Chinese (Simplified)', dir: 'ltr', defaultCountry: 'CN' },
  { code: 'zh-TW', name: '繁體中文', english: 'Chinese (Traditional)', dir: 'ltr', defaultCountry: 'TW' },
  { code: 'es', name: 'Español', english: 'Spanish', dir: 'ltr', defaultCountry: null },
  { code: 'pt', name: 'Português', english: 'Portuguese (Brazil)', dir: 'ltr', defaultCountry: 'BR' },
  { code: 'fr', name: 'Français', english: 'French', dir: 'ltr', defaultCountry: 'FR' },
  { code: 'de', name: 'Deutsch', english: 'German', dir: 'ltr', defaultCountry: 'DE' },
  { code: 'ru', name: 'Русский', english: 'Russian', dir: 'ltr', defaultCountry: 'RU' },
  { code: 'tr', name: 'Türkçe', english: 'Turkish', dir: 'ltr', defaultCountry: 'TR' },
  { code: 'ar', name: 'العربية', english: 'Arabic', dir: 'rtl', defaultCountry: null },
  { code: 'he', name: 'עברית', english: 'Hebrew', dir: 'rtl', defaultCountry: 'IL' },
  { code: 'hi', name: 'हिन्दी', english: 'Hindi', dir: 'ltr', defaultCountry: 'IN' },
  { code: 'id', name: 'Bahasa Indonesia', english: 'Indonesian', dir: 'ltr', defaultCountry: 'ID' },
  { code: 'vi', name: 'Tiếng Việt', english: 'Vietnamese', dir: 'ltr', defaultCountry: 'VN' },
  { code: 'th', name: 'ไทย', english: 'Thai', dir: 'ltr', defaultCountry: 'TH' },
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
