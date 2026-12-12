// Type-only import: the English catalog is NOT bundled into the browser with this module.
import type enMessages from '../locales/en.json';

export type Messages = Readonly<Record<string, string>>;
export type MessageKey = keyof typeof enMessages;
export type TranslateParams = Readonly<Record<string, string | number>>;

export interface Translator {
  /** Translate a known key (checked at compile time). */
  (key: MessageKey, params?: TranslateParams): string;
  /** Translate a key built at runtime (e.g. `search.kind.${kind}`); falls back to `fallbackText ?? key`. */
  raw(key: string, params?: TranslateParams, fallbackText?: string): string;
  has(key: string): boolean;
  readonly locale: string;
}

function interpolate(template: string, params?: TranslateParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

/** Names of `{placeholders}` used in a message, sorted — used to verify translations. */
export function placeholdersOf(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
}

/**
 * Create a translator for one locale. `messages` should already be complete — `getMessages()`
 * (server / build time) merges the English catalog underneath, so a missing translation shows
 * English text instead of a blank or a raw key.
 */
export function createTranslator(locale: string, messages: Messages, fallback: Messages = {}): Translator {
  const lookup = (key: string): string | undefined => messages[key] ?? fallback[key];
  const t = ((key: MessageKey, params?: TranslateParams) => interpolate(lookup(key) ?? key, params)) as Translator;
  t.raw = (key, params, fallbackText) => interpolate(lookup(key) ?? fallbackText ?? key, params);
  t.has = (key) => lookup(key) !== undefined;
  Object.defineProperty(t, 'locale', { value: locale, enumerable: true });
  return t;
}
