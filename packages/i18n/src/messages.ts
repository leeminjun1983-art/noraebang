import en from '../locales/en.json';
import ko from '../locales/ko.json';
import ja from '../locales/ja.json';
import zhCN from '../locales/zh-CN.json';
import zhTW from '../locales/zh-TW.json';
import es from '../locales/es.json';
import pt from '../locales/pt.json';
import fr from '../locales/fr.json';
import de from '../locales/de.json';
import ru from '../locales/ru.json';
import tr from '../locales/tr.json';
import ar from '../locales/ar.json';
import he from '../locales/he.json';
import hi from '../locales/hi.json';
import id from '../locales/id.json';
import vi from '../locales/vi.json';
import th from '../locales/th.json';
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
  ja,
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  es,
  pt,
  fr,
  de,
  ru,
  tr,
  ar,
  he,
  hi,
  id,
  vi,
  th,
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
