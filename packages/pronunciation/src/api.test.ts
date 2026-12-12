import { describe, expect, it } from 'vitest';
import { readLyricsPronunciation, readPairSupport } from './api';

const SUPPORT = { source: 'ja', target: 'hangul', level: 'supported', method: 'dictionary', adapter: 'ja-hangul', limits: ['ja-kanji-readings', 'ja-hangul-sounds'] };

describe('reading what a script can offer', () => {
  it('keeps a well-formed entry', () => {
    expect(readPairSupport(SUPPORT)).toEqual(SUPPORT);
    expect(readPairSupport({ source: 'ko', target: 'hangul', level: 'same', method: 'none', adapter: null, limits: [] })).toEqual({
      source: 'ko',
      target: 'hangul',
      level: 'same',
      method: 'none',
      adapter: null,
      limits: [],
    });
  });

  it('an entry with an unknown script or level is not offered at all [F-M06-07]', () => {
    for (const entry of [null, 'hangul', [], {}, { ...SUPPORT, target: 'pinyin' }, { ...SUPPORT, target: undefined }, { ...SUPPORT, level: 'perfect' }, { ...SUPPORT, level: undefined }]) {
      expect(readPairSupport(entry), JSON.stringify(entry)).toBeNull();
    }
  });

  it('unknown details are replaced by neutral values', () => {
    expect(readPairSupport({ target: 'latin', level: 'limited', method: 'magic', adapter: 'xx-latin', limits: ['zh-readings', 'made-up', 7], source: 12 })).toEqual({
      source: 'und',
      target: 'latin',
      level: 'limited',
      method: 'none',
      adapter: null,
      limits: ['zh-readings'],
    });
    expect(readPairSupport({ ...SUPPORT, limits: 'ja-kanji-readings' })?.limits).toEqual([]);
    expect(readPairSupport({ ...SUPPORT, source: 'a-very-long-language-tag' })?.source).toBe('a-very-l');
  });
});

describe('reading converted lyrics', () => {
  const expected = { lyricsId: 'builtin:sakura-sakura', target: 'hangul', lineCount: 2 } as const;
  const payload = (change: Record<string, unknown> = {}): unknown => ({
    lyricsId: 'builtin:sakura-sakura',
    target: 'hangul',
    support: SUPPORT,
    lines: [
      { text: '사쿠라 사쿠라', coverage: 'full', guessed: [], corrected: false },
      { text: '야요이노 소라와', coverage: 'full', guessed: [], corrected: true },
    ],
    ...change,
  });

  it('keeps a well-formed answer', () => {
    expect(readLyricsPronunciation(payload(), expected)).toEqual({
      lyricsId: 'builtin:sakura-sakura',
      target: 'hangul',
      support: SUPPORT,
      lines: [
        { text: '사쿠라 사쿠라', coverage: 'full', guessed: [], corrected: false },
        { text: '야요이노 소라와', coverage: 'full', guessed: [], corrected: true },
      ],
    });
  });

  it('an answer for other lyrics, another script or another number of lines is ignored as a whole', () => {
    expect(readLyricsPronunciation(payload({ lyricsId: 'builtin:arirang' }), expected)).toBeNull();
    expect(readLyricsPronunciation(payload({ target: 'latin' }), expected)).toBeNull();
    expect(readLyricsPronunciation(payload({ support: { ...SUPPORT, target: 'latin' } }), expected)).toBeNull();
    expect(readLyricsPronunciation(payload({ support: undefined }), expected)).toBeNull();
    expect(readLyricsPronunciation(payload(), { ...expected, lineCount: 3 })).toBeNull();
    expect(readLyricsPronunciation(payload({ lines: [{ text: '사쿠라 사쿠라' }, { coverage: 'full' }] }), expected)).toBeNull();
    expect(readLyricsPronunciation(payload({ lines: 'text' }), expected)).toBeNull();
    for (const raw of [null, undefined, 'x', 3, []]) expect(readLyricsPronunciation(raw, expected)).toBeNull();
  });

  it('missing details of a line get neutral values', () => {
    const read = readLyricsPronunciation(payload({ lines: [{ text: 'a' }, { text: 'b', coverage: 'great', guessed: ['wind', 5, 'read'], corrected: 'yes' }] }), expected);
    expect(read?.lines).toEqual([
      { text: 'a', coverage: 'none', guessed: [], corrected: false },
      { text: 'b', coverage: 'none', guessed: ['wind', 'read'], corrected: false },
    ]);
  });
});
