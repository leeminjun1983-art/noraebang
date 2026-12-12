import { describe, expect, it } from 'vitest';
import {
  BUILTIN_SONGS,
  LYRICS_LIMITS,
  builtinLyrics,
  clampOffset,
  findActiveLine,
  findBuiltinLyrics,
  listBuiltinLyrics,
  parseLrc,
  parseRuby,
  providerDocument,
  rubyReadings,
  serializeLrc,
  stripRuby,
  type LyricLine,
} from './index';

const parse = (text: string) => {
  const result = parseLrc(text);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('reading LRC lyrics [F-M05-08]', () => {
  it('reads time tags, metadata and the words', () => {
    const lrc = parse('[ti:Arirang]\n[ar:Traditional]\n[la:ko]\n[00:12.50]아리랑 아리랑 아라리요\n[00:18.2]아리랑 고개로 넘어간다\n[01:02]나를 버리고');
    expect(lrc.meta).toEqual({ title: 'Arirang', artist: 'Traditional', language: 'ko' });
    expect(lrc.synced).toBe(true);
    expect(lrc.lines).toEqual([
      { timeMs: 12_500, text: '아리랑 아리랑 아라리요' },
      { timeMs: 18_200, text: '아리랑 고개로 넘어간다' },
      { timeMs: 62_000, text: '나를 버리고' },
    ]);
    expect(lrc.warnings).toEqual([]);
  });

  it('a line with several time tags is sung several times, and lines are put in time order', () => {
    const lrc = parse('[00:30.00]second\n[00:10.00][00:50.00]chorus\n[00:20.000]first');
    expect(lrc.lines.map((line) => [line.timeMs, line.text])).toEqual([[10_000, 'chorus'], [20_000, 'first'], [30_000, 'second'], [50_000, 'chorus']]);
  });

  it('applies the offset tag and drops word-level tags', () => {
    const lrc = parse('[offset:+500]\n[00:10.00]<00:10.00>la <00:10.50>la\n[00:00.20]early');
    expect(lrc.lines).toEqual([{ timeMs: 0, text: 'early' }, { timeMs: 9_500, text: 'la la' }]);
  });

  it('keeps empty timed lines: they clear the highlight between verses', () => {
    const lrc = parse('[00:10.00]one\n[00:15.00]\n[00:20.00]two');
    expect(lrc.lines).toEqual([{ timeMs: 10_000, text: 'one' }, { timeMs: 15_000, text: '' }, { timeMs: 20_000, text: 'two' }]);
  });

  it('text without time tags is lyrics without timing; blank rows separate verses', () => {
    const lrc = parse('\n\nfirst verse\nsecond line\n\n\nsecond verse\n\n');
    expect(lrc.synced).toBe(false);
    expect(lrc.lines).toEqual([
      { timeMs: null, text: 'first verse' },
      { timeMs: null, text: 'second line' },
      { timeMs: null, text: '' },
      { timeMs: null, text: 'second verse' },
    ]);
  });

  it('warns about what it had to leave out instead of failing', () => {
    const lrc = parse('[00:10.00]timed\nno time here\n[00:99.00]bad seconds\n[offset:soon]');
    expect(lrc.lines).toEqual([{ timeMs: 10_000, text: 'timed' }]);
    expect(lrc.warnings).toHaveLength(3);
  });

  it('refuses text without lyrics and text beyond the limits', () => {
    expect(parseLrc('')).toEqual({ ok: false, error: 'There are no lyrics in this text' });
    expect(parseLrc('[ti:Only a title]\n[00:10.00]').ok).toBe(false);
    expect(parseLrc(`[00:01.00]${'가'.repeat(LYRICS_LIMITS.maxLineLength + 1)}`).ok).toBe(false);
    expect(parseLrc(Array.from({ length: LYRICS_LIMITS.maxLines + 1 }, (_, n) => `line ${n}`).join('\n')).ok).toBe(false);
    expect(parseLrc('x'.repeat(LYRICS_LIMITS.maxTextLength + 1)).ok).toBe(false);
  });

  it('writes lyrics back as LRC that reads the same', () => {
    const lines: LyricLine[] = [{ timeMs: 0, text: 'start' }, { timeMs: 61_230, text: '한 줄' }, { timeMs: 3_599_990, text: 'end' }];
    const text = serializeLrc({ title: 'T', artist: 'A', language: 'ko', lines });
    expect(text).toBe('[ti:T]\n[ar:A]\n[la:ko]\n[00:00.00]start\n[01:01.23]한 줄\n[59:59.99]end');
    expect(parse(text).lines).toEqual(lines);
    expect(serializeLrc({ lines: [{ timeMs: null, text: 'plain' }] })).toBe('plain');
  });
});

describe('finding the line being sung [F-M05-03]', () => {
  const lines: LyricLine[] = [10_000, 15_000, 15_000, 30_000].map((timeMs, index) => ({ timeMs, text: `line ${index}` }));

  it('is the last line that has started', () => {
    expect(findActiveLine(lines, 0)).toBe(-1);
    expect(findActiveLine(lines, 9_999)).toBe(-1);
    expect(findActiveLine(lines, 10_000)).toBe(0);
    expect(findActiveLine(lines, 14_999)).toBe(0);
    expect(findActiveLine(lines, 15_000)).toBe(2);
    expect(findActiveLine(lines, 29_999)).toBe(2);
    expect(findActiveLine(lines, 3_600_000)).toBe(3);
  });

  it('a positive correction shows the lyrics later, a negative one earlier [F-M05-05]', () => {
    expect(findActiveLine(lines, 10_500, 1_000)).toBe(-1);
    expect(findActiveLine(lines, 11_000, 1_000)).toBe(0);
    expect(findActiveLine(lines, 9_000, -1_000)).toBe(0);
  });

  it('lyrics without timing have no current line [F-M05-04]', () => {
    expect(findActiveLine([{ timeMs: null, text: 'a' }, { timeMs: null, text: 'b' }], 50_000)).toBe(-1);
    expect(findActiveLine([], 50_000)).toBe(-1);
  });

  it('keeps a stored correction inside the allowed range', () => {
    expect(clampOffset(250.4)).toBe(250);
    expect(clampOffset(-999_999)).toBe(-LYRICS_LIMITS.maxOffsetMs);
    expect(clampOffset(999_999)).toBe(LYRICS_LIMITS.maxOffsetMs);
    expect(clampOffset('500')).toBe(0);
    expect(clampOffset(Number.NaN)).toBe(0);
  });
});

describe('readings written into the lyrics', () => {
  it('a reading belongs to the ideographs before it, or to the marked word', () => {
    expect(parseRuby('忘《わす》れがたき 故郷《ふるさと》')).toEqual([
      { text: '忘', reading: 'わす' },
      { text: 'れがたき ' },
      { text: '故郷', reading: 'ふるさと' },
    ]);
    expect(parseRuby('匂《にお》いぞ｜出ずる《いずる》')).toEqual([{ text: '匂', reading: 'にお' }, { text: 'いぞ' }, { text: '出ずる', reading: 'いずる' }]);
  });

  it('gives the plain words and where each reading applies', () => {
    expect(stripRuby('兎《うさぎ》｜追いし《おいし》 かの山《やま》')).toBe('兎追いし かの山');
    expect(rubyReadings('兎《うさぎ》｜追いし《おいし》 かの山《やま》')).toEqual({
      plain: '兎追いし かの山',
      readings: [{ start: 0, end: 1, reading: 'うさぎ' }, { start: 1, end: 4, reading: 'おいし' }, { start: 7, end: 8, reading: 'やま' }],
    });
  });

  it('leaves text without the notation alone', () => {
    expect(parseRuby('Love | Peace')).toEqual([{ text: 'Love | Peace' }]);
    expect(stripRuby('《》 a 《 b')).toBe('《》 a 《 b');
    expect(stripRuby('plain')).toBe('plain');
    expect(rubyReadings('아리랑')).toEqual({ plain: '아리랑', readings: [] });
  });
});

describe('built-in songs [F-M05-06]', () => {
  it('every built-in song is in the public domain and says why', () => {
    expect(BUILTIN_SONGS.length).toBeGreaterThanOrEqual(7);
    for (const document of listBuiltinLyrics()) {
      expect(document.source.kind).toBe('builtin');
      expect(document.source.rights).toBe('public-domain');
      expect(document.source.attribution).toMatch(/public domain/);
      expect(document.synced).toBe(false);
      expect(document.lines.some((line) => line.text !== '')).toBe(true);
      expect(document.lines.every((line) => line.timeMs === null && line.text.length <= LYRICS_LIMITS.maxLineLength)).toBe(true);
      expect(builtinLyrics(document.id)).toBe(document);
    }
    expect(builtinLyrics('builtin:unknown')).toBeNull();
  });

  it('covers Korean, Japanese, English and Chinese', () => {
    expect(new Set(BUILTIN_SONGS.map((song) => song.language))).toEqual(new Set(['ko', 'ja', 'en', 'zh']));
  });

  it('recognises a song by its title, whatever the recording is called', () => {
    expect(findBuiltinLyrics({ title: '아리랑' })?.id).toBe('builtin:arirang');
    expect(findBuiltinLyrics({ title: '아리랑 (Arirang) [노래방]', artist: '민요' })?.id).toBe('builtin:arirang');
    expect(findBuiltinLyrics({ title: 'ARIRANG - Korean Folk Song Karaoke' })?.id).toBe('builtin:arirang');
    expect(findBuiltinLyrics({ title: 'Amazing Grace', artist: 'Traditional' })?.id).toBe('builtin:amazing-grace');
    expect(findBuiltinLyrics({ title: 'さくらさくら', artist: '日本古謡' })?.id).toBe('builtin:sakura-sakura');
    expect(findBuiltinLyrics({ title: '故郷 カラオケ', artist: '唱歌' })?.id).toBe('builtin:furusato');
    expect(findBuiltinLyrics({ title: '茉莉花', artist: '民歌' })?.id).toBe('builtin:molihua');
    expect(findBuiltinLyrics({ title: 'Twinkle, Twinkle, Little Star (Kids Song)' })?.id).toBe('builtin:twinkle-twinkle');
  });

  it('recognises the song when a video title names it first and the two parts arrive swapped', () => {
    // "さくらさくら - 日本古謡 (オフボーカル)" is read as performer "さくらさくら", song "日本古謡".
    expect(findBuiltinLyrics({ title: '日本古謡', artist: 'さくらさくら' })?.id).toBe('builtin:sakura-sakura');
    expect(findBuiltinLyrics({ title: 'Traditional', artist: 'Amazing Grace' })?.id).toBe('builtin:amazing-grace');
    expect(findBuiltinLyrics({ title: '唱歌', artist: 'ふるさと' })?.id).toBe('builtin:furusato');
    // Still strict: the other part must be generic words only, and the name must be exact.
    expect(findBuiltinLyrics({ title: 'acoustic cover', artist: 'Amazing Grace' })).toBeNull();
    expect(findBuiltinLyrics({ title: 'Traditional', artist: 'Amazing Grace Band' })).toBeNull();
    expect(findBuiltinLyrics({ title: 'Karaoke', artist: 'Traditional' })).toBeNull();
  });

  it('never gives a folk song\'s words to another song with a similar title', () => {
    expect(findBuiltinLyrics({ title: '밀양 아리랑', artist: '민요' })).toBeNull();
    expect(findBuiltinLyrics({ title: '진도 아리랑' })).toBeNull();
    expect(findBuiltinLyrics({ title: 'Sakura', artist: 'Some Band' })).toBeNull();
    expect(findBuiltinLyrics({ title: 'さくらさくら', artist: '星空バンド' })).toBeNull();
    expect(findBuiltinLyrics({ title: 'Amazing Grace My Chains Are Gone' })).toBeNull();
    expect(findBuiltinLyrics({ title: '별빛 정류장', artist: '하늘소리' })).toBeNull();
    expect(findBuiltinLyrics({ title: '' })).toBeNull();
    expect(findBuiltinLyrics({ title: 'karaoke' })).toBeNull();
  });
});

describe('answers of a licensed lyrics provider [F-M05-06]', () => {
  const answer = (overrides: Record<string, unknown> = {}) => ({
    ref: 'song-481516',
    title: ' Paper Lantern Road ',
    artist: 'Juno Vale',
    language: 'EN',
    lines: [
      { timeMs: 9500, text: 'Carry all my wishes home' },
      { timeMs: 5000.4, text: ' Lanterns on the river ' },
    ],
    rights: 'licensed',
    attribution: ' Lyrics licensed from Example Lyrics Ltd. ',
    ...overrides,
  });

  it('becomes a document that carries the right and the credit line', () => {
    const result = providerDocument('prov_0123456789abcdef', answer());
    expect(result).toEqual({
      ok: true,
      document: {
        id: 'prov_0123456789abcdef',
        title: 'Paper Lantern Road',
        artist: 'Juno Vale',
        language: 'en',
        synced: true,
        lines: [
          { timeMs: 5000, text: 'Lanterns on the river' },
          { timeMs: 9500, text: 'Carry all my wishes home' },
        ],
        source: { kind: 'provider', rights: 'licensed', attribution: 'Lyrics licensed from Example Lyrics Ltd.' },
      },
    });
  });

  it('half-timed lyrics are shown without sync, in the order they were given', () => {
    const result = providerDocument('prov_0123456789abcdef', answer({ lines: [{ timeMs: 9500, text: 'second' }, { timeMs: null, text: 'first' }] }));
    expect(result.ok && result.document.synced).toBe(false);
    expect(result.ok && result.document.lines).toEqual([
      { timeMs: null, text: 'second' },
      { timeMs: null, text: 'first' },
    ]);
  });

  it('is refused without a stated right, without a credit line, or when it is broken', () => {
    const refused = (overrides: Record<string, unknown>) => {
      const result = providerDocument('prov_0123456789abcdef', answer(overrides));
      return result.ok ? null : result.reason;
    };
    expect(refused({ rights: undefined })).toBe('no right to show the words is stated');
    expect(refused({ rights: 'found-on-the-internet' })).toBe('no right to show the words is stated');
    expect(refused({ attribution: '' })).toBe('the credit line is missing or too long');
    expect(refused({ attribution: '  ' })).toBe('the credit line is missing or too long');
    expect(refused({ title: '' })).toBe('the title is missing or too long');
    expect(refused({ language: 'english language' })).toBe('the language is not a language code');
    expect(refused({ lines: [] })).toBe('the lines are missing or too many');
    expect(refused({ lines: 'la la la' })).toBe('the lines are missing or too many');
    expect(refused({ lines: [{ timeMs: null, text: '' }, { timeMs: null, text: '  ' }] })).toBe('the lyrics have no words');
    expect(refused({ lines: [{ timeMs: -1, text: 'la' }] })).toBe('a line has an invalid time');
    expect(refused({ lines: [{ timeMs: null, text: 'x'.repeat(401) }] })).toBe('a line has no text or is too long');
    expect(refused({ lines: [{ timeMs: null }] })).toBe('a line has no text or is too long');
    for (const broken of [null, 'lyrics', 7, []]) {
      const result = providerDocument('prov_0123456789abcdef', broken);
      expect(result.ok).toBe(false);
    }
  });

  it('control characters never reach the screen', () => {
    const result = providerDocument('prov_0123456789abcdef', answer({ lines: [{ timeMs: null, text: 'one\ntwo\u0000three' }] }));
    expect(result.ok && result.document.lines).toEqual([{ timeMs: null, text: 'one two three' }]);
  });
});
