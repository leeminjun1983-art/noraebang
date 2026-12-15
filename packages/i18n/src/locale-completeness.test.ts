import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOCALES } from './locales';
import { EN_MESSAGES, MESSAGE_CATALOGS, getMessages, hasCatalog } from './messages';
import { placeholdersOf } from './translate';

/**
 * Translation quality gate: every shipped language must have a catalog with exactly the
 * same keys and placeholders as English. Missing languages or keys fail the build instead of
 * silently falling back to English text.
 */
describe('M01 message catalogs [F-M01-04]', () => {
  const enKeys = Object.keys(EN_MESSAGES).sort();

  it('has a catalog for every listed locale', () => {
    const missing = LOCALES.map((l) => l.code).filter((code) => !hasCatalog(code));
    expect(missing, `locales listed in locales.ts without a catalog: ${missing.join(', ')}`).toEqual([]);
  });

  for (const [locale, messages] of Object.entries(MESSAGE_CATALOGS)) {
    it(`${locale}: same keys as en`, () => {
      const keys = Object.keys(messages).sort();
      const missing = enKeys.filter((k) => !(k in messages));
      const extra = keys.filter((k) => !(k in EN_MESSAGES));
      expect({ missing, extra }).toEqual({ missing: [], extra: [] });
    });

    it(`${locale}: placeholders match en and no value is empty`, () => {
      const problems: string[] = [];
      for (const key of enKeys) {
        const value = messages[key];
        if (value === undefined) continue;
        if (value.trim() === '') problems.push(`${key}: empty`);
        const a = placeholdersOf(EN_MESSAGES[key]!).join(',');
        const b = placeholdersOf(value).join(',');
        if (a !== b) problems.push(`${key}: expected {${a}} got {${b}}`);
      }
      expect(problems).toEqual([]);
    });
  }
});

describe('M01 getMessages [F-M01-04]', () => {
  it('returns a complete catalog for every locale, and English for unknown ones', () => {
    const enKeys = Object.keys(EN_MESSAGES).sort();
    for (const { code } of LOCALES) expect(Object.keys(getMessages(code)).sort()).toEqual(enKeys);
    expect(getMessages('xx')).toBe(EN_MESSAGES);
    expect(getMessages('ko')['common.play']).not.toBe(EN_MESSAGES['common.play']);
  });
});

describe('M01 message files [F-M01-04]', () => {
  // JSON keeps only the last of two equal keys, so a key written twice is lost without a word.
  const dir = new URL('../locales/', import.meta.url);
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    it(`${file}: no key is written twice`, () => {
      const seen = new Set<string>();
      const twice: string[] = [];
      for (const match of readFileSync(new URL(file, dir), 'utf8').matchAll(/^\s*"((?:[^"\\]|\\.)+)"\s*:/gm)) {
        const key = match[1]!;
        if (seen.has(key)) twice.push(key);
        seen.add(key);
      }
      expect(seen.size).toBeGreaterThan(100);
      expect(twice).toEqual([]);
    });
  }
});
