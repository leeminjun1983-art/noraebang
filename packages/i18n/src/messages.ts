import en from '../locales/en.json';
import ko from '../locales/ko.json';
import type { Messages } from './translate';

/**
 * Message catalogs by locale. Import this module only on the server / at build time
 * (the web app passes just the active locale's catalog to the browser).
 *
 * Locales listed in `locales.ts` but missing here render with the English fallback;
 * `locale-completeness.test.ts` reports them so they are never silently shipped.
 */
export const MESSAGE_CATALOGS: Readonly<Record<string, Messages>> = {
  en,
  ko,
};

export const EN_MESSAGES: Messages = en;

/** The complete catalog for a locale (English underneath, so no key is ever missing). */
export function getMessages(locale: string): Messages {
  const catalog = MESSAGE_CATALOGS[locale];
  return catalog && catalog !== en ? { ...en, ...catalog } : en;
}

export function hasCatalog(locale: string): boolean {
  return Object.prototype.hasOwnProperty.call(MESSAGE_CATALOGS, locale);
}
