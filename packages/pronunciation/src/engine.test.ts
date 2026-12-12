import { describe, expect, it, vi } from 'vitest';
import { createPronunciationEngine, type PronunciationResources } from './engine';
import { createNodeResources } from './server';
import { convertibleTargets, defaultTargetFor, describePair } from './support';
import type { TargetScript } from './types';

/**
 * These tests use the real dictionaries (kuromoji + IPADIC, CMU Pronouncing Dictionary, pinyin-pro),
 * loaded once for the whole file.
 */
const resources = createNodeResources();
const engine = createPronunciationEngine(resources);
const convert = async (language: string, target: TargetScript, ...lines: string[]) => (await engine.convert({ language, target, lines })).lines.map((line) => line.text);

describe('the six converters on real lyrics lines', () => {
  it('Japanese → Hangul [F-M06-01]', async () => {
    expect(await convert('ja', 'hangul', 'さくら さくら', '弥生の空は 見渡す限り', '愛してる', '東京へ行きました。')).toEqual([
      '사쿠라 사쿠라',
      '야요이노 소라와 미와타스 카기리',
      '아이시테루',
      '토오쿄오에 이키마시타.',
    ]);
  }, 30_000);

  it('Japanese → Latin letters [F-M06-02]', async () => {
    expect(await convert('ja', 'latin', 'さくら さくら', '弥生の空は 見渡す限り', '君が好きだと叫びたい', '歌を歌いながら歩いている')).toEqual([
      'sakura sakura',
      'yayoi no sora wa miwatasu kagiri',
      'kimi ga suki da to sakebitai',
      'uta o utainagara aruite iru',
    ]);
  }, 30_000);

  it('Korean → Latin letters [F-M06-03]', async () => {
    expect(await convert('ko', 'latin', '아리랑 아리랑 아라리요', '십리도 못가서 발병난다')).toEqual(['arirang arirang arariyo', 'simnido motgaseo balbyeongnanda']);
  });

  it('Korean → katakana [F-M06-04]', async () => {
    expect(await convert('ko', 'katakana', '아리랑 아리랑 아라리요', '나를 버리고 가시는 님은')).toEqual(['アリラン アリラン アラリヨ', 'ナルル ポリゴ カシヌン ニムン']);
  });

  it('English → Hangul through the pronouncing dictionary [F-M06-05]', async () => {
    expect(await convert('en', 'hangul', 'Amazing grace, how sweet the sound', 'That saved a wretch like me!', "I once was lost, but now I'm found")).toEqual([
      '어메이징 그레이스, 하우 스위트 더 사운드',
      '댓 세이브드 어 레치 라이크 미!',
      '아이 원스 워즈 로스트, 벗 나우 아임 파운드',
    ]);
  });

  it('Chinese → pinyin with tone marks [F-M06-06]', async () => {
    expect(await convert('zh', 'latin', '满园花草香也香不过它', '我爱你，不要走！')).toEqual(['mǎn yuán huā cǎo xiāng yě xiāng bú guò tā', 'wǒ ài nǐ, bú yào zǒu!']);
  });
});

describe('lines that mix scripts', () => {
  it('converts each part with the converter of its own language', async () => {
    const [japanese] = await convert('ja', 'hangul', '君のLove Songを歌おう、ずっと！');
    expect(japanese).toBe('키미노 러브 송 오 우타오우, 즛토!');
    const [korean] = await convert('ko', 'latin', '넌 나의 STAR, 영원히 Love you!');
    expect(korean).toBe('neon naui STAR, yeongwonhi Love you!');
    const [chinese] = await convert('zh', 'latin', '我爱你 Baby');
    expect(chinese).toBe('wǒ ài nǐ Baby');
  }, 30_000);

  it('reports how much of a line was converted and which words were guessed', async () => {
    const result = await engine.convert({ language: 'en', target: 'hangul', lines: ["Singin' la la — mmm, Blackpink (yeah)", 'la la la', '♪ 2026 ♪'] });
    expect(result.lines[0]).toEqual({ text: '싱인 라 라 — mmm, 블랙핑크 (예)', coverage: 'partial', guessed: ['blackpink'] });
    expect(result.lines[1]).toEqual({ text: '라 라 라', coverage: 'full', guessed: [] });
    expect(result.lines[2]).toEqual({ text: '♪ 2026 ♪', coverage: 'same', guessed: [] });
  });

  it('Korean words in Korean lyrics shown in Hangul need no conversion', async () => {
    const result = await engine.convert({ language: 'ko', target: 'hangul', lines: ['아리랑 Love'] });
    expect(result.support.level).toBe('same');
    expect(result.lines[0]).toEqual({ text: '아리랑 Love', coverage: 'same', guessed: [] });
  });
});

describe('support levels [F-M06-07]', () => {
  it('describes every pair: supported, limited, same script or unsupported', () => {
    expect(describePair('ja', 'hangul')).toMatchObject({ level: 'supported', method: 'dictionary', adapter: 'ja-hangul' });
    expect(describePair('ja-JP', 'latin')).toMatchObject({ level: 'supported', adapter: 'ja-latin' });
    expect(describePair('ko', 'latin')).toMatchObject({ level: 'supported', method: 'rules' });
    expect(describePair('ko', 'katakana')).toMatchObject({ level: 'limited', adapter: 'ko-katakana' });
    expect(describePair('en', 'hangul')).toMatchObject({ level: 'supported', method: 'dictionary' });
    expect(describePair('zh-Hant-TW', 'latin')).toMatchObject({ level: 'supported', adapter: 'zh-latin' });
    expect(describePair('ko', 'hangul').level).toBe('same');
    expect(describePair('en', 'latin').level).toBe('same');
    expect(describePair('es', 'latin').level).toBe('same');
    expect(describePair('en', 'katakana').level).toBe('unsupported');
    expect(describePair('zh', 'hangul').level).toBe('unsupported');
    expect(describePair('ru', 'latin').level).toBe('unsupported');
    expect(describePair('not a language', 'latin').level).toBe('unsupported');
  });

  it('every converter names its known limits', () => {
    for (const [language, target] of [['ja', 'hangul'], ['ja', 'latin'], ['ko', 'latin'], ['ko', 'katakana'], ['en', 'hangul'], ['zh', 'latin']] as const) {
      expect(describePair(language, target).limits.length).toBeGreaterThan(0);
    }
  });

  it('an unsupported pair returns the original lines and loads no dictionary', async () => {
    const spy: PronunciationResources = { japanese: vi.fn(resources.japanese), english: vi.fn(resources.english), chinese: vi.fn(resources.chinese) };
    const result = await createPronunciationEngine(spy).convert({ language: 'zh', target: 'hangul', lines: ['好一朵茉莉花'] });
    expect(result.support.level).toBe('unsupported');
    expect(result.lines).toEqual([{ text: '好一朵茉莉花', coverage: 'none', guessed: [] }]);
    expect(spy.chinese).not.toHaveBeenCalled();
    expect(spy.japanese).not.toHaveBeenCalled();
  });

  it('lists the scripts a language can be converted into', () => {
    expect(convertibleTargets('ja')).toEqual(['hangul', 'latin']);
    expect(convertibleTargets('ko')).toEqual(['latin', 'katakana']);
    expect(convertibleTargets('en')).toEqual(['hangul']);
    expect(convertibleTargets('zh')).toEqual(['latin']);
    expect(convertibleTargets('fr')).toEqual([]);
  });

  it('a converter the operator switched off behaves like an unsupported pair', async () => {
    const off = createPronunciationEngine(resources, { disabledAdapters: () => ['ko-katakana', 'en-hangul'] });
    expect((await off.convert({ language: 'ko', target: 'katakana', lines: ['아리랑'] })).support.level).toBe('unsupported');
    // English words inside Japanese lyrics then stay as written.
    const mixed = await off.convert({ language: 'ja', target: 'hangul', lines: ['さくら Love'] });
    expect(mixed.lines[0]).toEqual({ text: '사쿠라 Love', coverage: 'partial', guessed: [] });
    expect(describePair('ko', 'katakana', ['ko-katakana']).level).toBe('unsupported');
  }, 30_000);
});

describe('loading', () => {
  it('loads only the dictionaries the lyrics need', async () => {
    const spy: PronunciationResources = { japanese: vi.fn(resources.japanese), english: vi.fn(resources.english), chinese: vi.fn(resources.chinese) };
    const lazy = createPronunciationEngine(spy);
    await lazy.convert({ language: 'ko', target: 'latin', lines: ['아리랑 Love'] });
    expect(spy.japanese).not.toHaveBeenCalled();
    expect(spy.english).not.toHaveBeenCalled();
    expect(spy.chinese).not.toHaveBeenCalled();
    await lazy.convert({ language: 'en', target: 'hangul', lines: ['love'] });
    expect(spy.english).toHaveBeenCalledTimes(1);
    expect(spy.japanese).not.toHaveBeenCalled();
  });
});

describe('operator word corrections [F-M06-10]', () => {
  it('replace what the converters would have written, in every language', async () => {
    const wordOverrides = {
      ja: new Map([['故郷', 'furusato']]),
      ko: new Map([['우리의', 'urie']]),
      zh: new Map([['茉莉花', 'MÒLÌHUĀ']]),
    };
    expect((await engine.convert({ language: 'ja', target: 'latin', lines: ['忘れがたき故郷'], wordOverrides })).lines[0]!.text).toBe('wasuregataki furusato');
    expect((await engine.convert({ language: 'ko', target: 'latin', lines: ['우리의 소원'], wordOverrides })).lines[0]!.text).toBe('urie sowon');
    expect((await engine.convert({ language: 'zh', target: 'latin', lines: ['好一朵茉莉花'], wordOverrides })).lines[0]!.text).toBe('hǎo yì duǒ MÒLÌHUĀ');
    const english = await engine.convert({ language: 'en', target: 'hangul', lines: ['Good night'], wordOverrides: { en: new Map([['night', '나잇']]) } });
    expect(english.lines[0]!.text).toBe('굿 나잇');
  }, 30_000);
});

describe('readings stated by the lyrics', () => {
  it('replace the dictionary reading of exactly those characters', async () => {
    // 故郷 is "kokyou" in the dictionary; this song sings it as "furusato".
    const plain = await engine.convert({ language: 'ja', target: 'latin', lines: ['忘れがたき 故郷'] });
    expect(plain.lines[0]!.text).toBe('wasuregataki kokyou');
    const lines = [{ text: '忘れがたき 故郷', readings: [{ start: 6, end: 8, reading: 'ふるさと' }] }];
    expect((await engine.convert({ language: 'ja', target: 'latin', lines })).lines[0]!.text).toBe('wasuregataki furusato');
    expect((await engine.convert({ language: 'ja', target: 'hangul', lines })).lines[0]!.text).toBe('와스레가타키 후루사토');
  }, 30_000);

  it('a reading for part of a word keeps the rest of the word, and one over several words joins them', async () => {
    const lines = [
      { text: '見渡す限り', readings: [{ start: 0, end: 2, reading: 'みわた' }, { start: 3, end: 4, reading: 'かぎ' }] },
      { text: '小鮒釣りし かの川', readings: [{ start: 0, end: 2, reading: 'こぶな' }, { start: 2, end: 5, reading: 'つりし' }, { start: 8, end: 9, reading: 'かわ' }] },
    ];
    expect((await engine.convert({ language: 'ja', target: 'latin', lines })).lines.map((line) => line.text)).toEqual(['miwatasu kagiri', 'kobuna tsurishi kano kawa']);
  }, 30_000);
});

describe('default script [F-M06-12]', () => {
  it('follows the language chosen for the app', () => {
    expect(defaultTargetFor('ko')).toBe('hangul');
    expect(defaultTargetFor('ko-KR')).toBe('hangul');
    expect(defaultTargetFor('ja')).toBe('katakana');
    expect(defaultTargetFor('en')).toBe('latin');
    expect(defaultTargetFor('es-MX')).toBe('latin');
    expect(defaultTargetFor('')).toBe('latin');
  });
});
