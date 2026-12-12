import { getMessages } from './messages';
import { describe, expect, it } from 'vitest';
import {
  countryDisplayName,
  countryFromTimeZone,
  createTranslator,
  guessCountry,
  isSelectableCountry,
  matchLocale,
  parseAcceptLanguage,
  parseLanguageTag,
} from './index';

// The matching rules are tested against a fixed language set so the tests do not depend on
// which catalogs are currently shipped.
const SUPPORTED = ['en', 'ko', 'ja', 'zh-CN', 'zh-TW', 'es', 'pt', 'fr', 'de', 'ar', 'id'];
const match = (preferred: readonly string[] | null) => matchLocale(preferred, SUPPORTED);

describe('M01 locale matching [F-M01-01]', () => {
  it('picks the first supported browser language', () => {
    expect(match(['ko-KR', 'ko', 'en-US', 'en'])).toBe('ko');
    expect(match(['ja'])).toBe('ja');
    expect(match(['en-GB'])).toBe('en');
    expect(match(['pt-BR', 'en'])).toBe('pt');
    expect(match(['xx-YY', 'de-AT'])).toBe('de');
    // default supported set = shipped catalogs
    expect(matchLocale(['ko-KR', 'en'])).toBe('ko');
    expect(matchLocale(['en-AU'])).toBe('en');
  });

  it('distinguishes Simplified and Traditional Chinese', () => {
    expect(match(['zh-TW'])).toBe('zh-TW');
    expect(match(['zh-HK'])).toBe('zh-TW');
    expect(match(['zh-Hant'])).toBe('zh-TW');
    expect(match(['zh-Hant-CN'])).toBe('zh-TW');
    expect(match(['zh'])).toBe('zh-CN');
    expect(match(['zh-CN'])).toBe('zh-CN');
    expect(match(['zh-Hans-TW'])).toBe('zh-CN');
    expect(match(['zh-SG'])).toBe('zh-CN');
  });

  it('falls back to English for unsupported or missing input', () => {
    expect(match([])).toBe('en');
    expect(match(null)).toBe('en');
    expect(match(['sw-KE', 'xx'])).toBe('en');
    expect(match(['', '!!', 'ko'])).toBe('ko');
  });

  it('normalizes legacy and underscore tags', () => {
    expect(parseLanguageTag('in_ID')).toEqual({ lang: 'id', region: 'ID' });
    expect(match(['in-ID'])).toBe('id');
    expect(parseLanguageTag('zh_Hant_TW')).toEqual({ lang: 'zh', script: 'Hant', region: 'TW' });
  });

  it('parses Accept-Language by quality', () => {
    expect(parseAcceptLanguage('en-US,en;q=0.8,ko;q=0.9,*;q=0.1')).toEqual(['en-US', 'ko', 'en']);
    expect(parseAcceptLanguage('fr;q=0, de')).toEqual(['de']);
    expect(parseAcceptLanguage(undefined)).toEqual([]);
    expect(match(parseAcceptLanguage('ja,en-US;q=0.9,en;q=0.8'))).toBe('ja');
  });
});

describe('M01 country estimate [F-M01-02]', () => {
  it('prefers the server geo hint, then time zone, then language region', () => {
    expect(guessCountry({ serverHint: 'jp', timeZone: 'Asia/Seoul', languages: ['en-US'] })).toEqual({ country: 'JP', source: 'server' });
    expect(guessCountry({ timeZone: 'Asia/Seoul', languages: ['en-US'] })).toEqual({ country: 'KR', source: 'timezone' });
    expect(guessCountry({ timeZone: 'Mars/Olympus', languages: ['en-US'] })).toEqual({ country: 'US', source: 'language' });
    expect(guessCountry({ languages: ['ko'], locale: 'ko' })).toEqual({ country: 'KR', source: 'locale-default' });
    expect(guessCountry({ languages: ['es'], locale: 'es' })).toEqual({ country: null, source: 'none' });
  });

  it('ignores unknown-country markers from CDNs', () => {
    expect(guessCountry({ serverHint: 'XX', timeZone: 'Europe/Paris' }).country).toBe('FR');
    expect(guessCountry({ serverHint: 'T1', timeZone: 'Europe/Paris' }).country).toBe('FR');
    expect(guessCountry({ serverHint: 'not-a-country' }).country).toBeNull();
  });

  it('maps time zone families', () => {
    expect(countryFromTimeZone('America/Argentina/Cordoba')).toBe('AR');
    expect(countryFromTimeZone('Australia/Hobart')).toBe('AU');
    expect(countryFromTimeZone('America/Indiana/Indianapolis')).toBe('US');
    expect(countryFromTimeZone(null)).toBeNull();
  });

  it('lists selectable countries and localizes their names', () => {
    expect(isSelectableCountry('KR')).toBe(true);
    expect(isSelectableCountry('CN')).toBe(true);
    expect(isSelectableCountry('ZZ')).toBe(false);
    expect(countryDisplayName('KR', 'en')).toBe('South Korea');
    expect(countryDisplayName('JP', 'ko')).toBe('일본');
  });
});

describe('M01 translator [F-M01-03]', () => {
  // The app always passes a complete catalog (getMessages merges English underneath).
  const t = createTranslator('ko', { ...getMessages('en'), 'search.resultsFor': '“{query}” 검색 결과', 'queue.count': '{count}곡' });

  it('interpolates parameters', () => {
    expect(t('search.resultsFor', { query: '아리랑' })).toBe('“아리랑” 검색 결과');
    expect(t('queue.count', { count: 3 })).toBe('3곡');
  });

  it('falls back to English, then to the key', () => {
    expect(t('common.play')).toBe('Play');
    expect(t.raw('does.not.exist')).toBe('does.not.exist');
    expect(t.raw('does.not.exist', undefined, 'fallback')).toBe('fallback');
    expect(t.has('common.play')).toBe(true);
    expect(t.has('does.not.exist')).toBe(false);
    expect(t.locale).toBe('ko');
  });

  it('leaves unknown placeholders untouched', () => {
    expect(t('search.resultsFor')).toBe('“{query}” 검색 결과');
  });
});
