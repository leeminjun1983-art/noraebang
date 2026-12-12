import { describe, expect, it } from 'vitest';
import { CHARACTER_IDS } from '@gk/dance-characters';
import { DIFFICULTIES, MOVES } from '@gk/dance-coach';
import en from '../../packages/i18n/locales/en.json';
import ko from '../../packages/i18n/locales/ko.json';

/**
 * The dance coach builds some message keys from data (move ids, character ids, difficulty).
 * Those are not checked by the compiler, so every one of them must exist in every catalog.
 */
describe('dance coach messages', () => {
  const catalogs: Record<string, Record<string, string>> = { en, ko };

  it('every move has a name and guidance in words in every language [F-M12-04]', () => {
    expect(MOVES.size).toBeGreaterThanOrEqual(19);
    for (const [locale, catalog] of Object.entries(catalogs)) {
      for (const id of MOVES.keys()) {
        expect(catalog[`dance.move.${id}`], `${locale}: dance.move.${id}`).toBeTruthy();
        expect(catalog[`dance.guide.${id}`]?.length ?? 0, `${locale}: dance.guide.${id}`).toBeGreaterThan(10);
      }
    }
  });

  it('every character, difficulty and support status has its label [F-M13-01][F-M12-08]', () => {
    for (const [locale, catalog] of Object.entries(catalogs)) {
      for (const id of CHARACTER_IDS) expect(catalog[`dance.character.${id}`], `${locale}: ${id}`).toBeTruthy();
      for (const level of DIFFICULTIES) {
        expect(catalog[`dance.difficulty.${level}`], `${locale}: ${level}`).toBeTruthy();
        expect(catalog[`dance.difficulty.${level}Desc`], `${locale}: ${level}Desc`).toBeTruthy();
      }
      for (const support of ['full', 'partial', 'basic', 'none']) expect(catalog[`dance.support.${support}`], `${locale}: ${support}`).toBeTruthy();
    }
  });
});
