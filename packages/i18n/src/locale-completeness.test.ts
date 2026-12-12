import { describe, expect, it } from 'vitest';
import { LOCALES } from './locales';
import { MESSAGE_CATALOGS, hasCatalog } from './messages';
import { EN_MESSAGES, placeholdersOf } from './translate';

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
