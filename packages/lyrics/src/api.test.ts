import { describe, expect, it } from 'vitest';
import { readLyricsResponse } from './api';

/** A well-formed answer of `GET /api/lyrics`; tests change one thing at a time. */
function answer(change: Record<string, unknown> = {}, top: Record<string, unknown> = {}): unknown {
  return {
    lyrics: {
      id: 'lyr_0123456789abcdef',
      title: 'Paper Lantern Road',
      artist: 'Juno Vale',
      language: 'en',
      synced: true,
      lines: [
        { timeMs: 5000, text: 'Lanterns on the river' },
        { timeMs: 9500, text: 'Carry all my wishes home' },
      ],
      source: { kind: 'operator', rights: 'own-work', attribution: 'Words written by the operator' },
      ...change,
    },
    matchedBy: 'video',
    pronunciation: [{ source: 'en', target: 'hangul', level: 'supported', method: 'dictionary', adapter: 'en-hangul', limits: ['en-unknown-words'] }],
    ...top,
  };
}

describe('reading the lyrics answer of the server', () => {
  it('keeps a well-formed answer as it is', () => {
    const read = readLyricsResponse(answer());
    expect(read).toEqual({
      lyrics: {
        id: 'lyr_0123456789abcdef',
        title: 'Paper Lantern Road',
        artist: 'Juno Vale',
        language: 'en',
        synced: true,
        lines: [
          { timeMs: 5000, text: 'Lanterns on the river' },
          { timeMs: 9500, text: 'Carry all my wishes home' },
        ],
        source: { kind: 'operator', rights: 'own-work', attribution: 'Words written by the operator' },
      },
      matchedBy: 'video',
      pronunciation: [{ source: 'en', target: 'hangul', level: 'supported', method: 'dictionary', adapter: 'en-hangul', limits: ['en-unknown-words'] }],
    });
  });

  it('a song without lyrics is an ordinary answer, not an error [F-M05-07]', () => {
    const none = { lyrics: null, matchedBy: null, pronunciation: null };
    expect(readLyricsResponse({ lyrics: null, matchedBy: null, pronunciation: null })).toEqual(none);
    expect(readLyricsResponse({})).toEqual(none);
    // Lyrics that consist of empty lines only have nothing to show.
    expect(readLyricsResponse(answer({ lines: [{ timeMs: null, text: '' }, { timeMs: null, text: '' }] }))).toEqual(none);
  });

  it('an unusable payload is refused as a whole instead of breaking the page [F-M05-07]', () => {
    for (const payload of [null, undefined, 'lyrics', 42, [], { lyrics: 'text' }, { lyrics: [] }]) expect(readLyricsResponse(payload), JSON.stringify(payload)).toBeNull();
    expect(readLyricsResponse(answer({ id: 7 }))).toBeNull();
    expect(readLyricsResponse(answer({ lines: 'Lanterns on the river' }))).toBeNull();
    expect(readLyricsResponse(answer({ lines: [{ timeMs: 0, text: 'fine' }, { timeMs: 1000 }] }))).toBeNull();
    expect(readLyricsResponse(answer({ lines: [{ timeMs: 0, text: 'fine' }, 'not a line'] }))).toBeNull();
  });

  it('lyrics that do not say why they may be shown are not shown [F-M05-06]', () => {
    expect(readLyricsResponse(answer({ source: undefined }))).toBeNull();
    expect(readLyricsResponse(answer({ source: { kind: 'operator', rights: 'found-online', attribution: 'somewhere' } }))).toBeNull();
    expect(readLyricsResponse(answer({ source: { kind: 'operator', rights: 'licensed' } }))).toBeNull();
    expect(readLyricsResponse(answer({ source: { kind: 'operator', rights: 'licensed', attribution: '   ' } }))).toBeNull();
    for (const rights of ['public-domain', 'licensed', 'own-work', 'open-license']) {
      expect(readLyricsResponse(answer({ source: { kind: 'builtin', rights, attribution: 'Traditional' } }))?.lyrics?.source, rights).toEqual({ kind: 'builtin', rights, attribution: 'Traditional' });
    }
    // An unknown kind of source is treated as the operator's own entry.
    expect(readLyricsResponse(answer({ source: { kind: 'scraper', rights: 'licensed', attribution: 'Label X' } }))?.lyrics?.source.kind).toBe('operator');
  });

  it('lines are followed only when every line has a time [F-M05-03][F-M05-04]', () => {
    expect(readLyricsResponse(answer())?.lyrics?.synced).toBe(true);
    // One line without a time: nothing can be followed, and no line keeps a time.
    const partly = readLyricsResponse(answer({ lines: [{ timeMs: 5000, text: 'first' }, { timeMs: null, text: 'second' }] }));
    expect(partly?.lyrics).toMatchObject({ synced: false, lines: [{ timeMs: null, text: 'first' }, { timeMs: null, text: 'second' }] });
    // Times that are not usable numbers count as missing.
    for (const timeMs of [-1, Number.NaN, Number.POSITIVE_INFINITY, '5000']) {
      expect(readLyricsResponse(answer({ lines: [{ timeMs, text: 'first' }] }))?.lyrics?.synced, String(timeMs)).toBe(false);
    }
    // The payload saying "not synced" wins over times that happen to be there.
    const unsynced = readLyricsResponse(answer({ synced: false }));
    expect(unsynced?.lyrics?.synced).toBe(false);
    expect(unsynced?.lyrics?.lines.every((line) => line.timeMs === null)).toBe(true);
  });

  it('readings are kept only where they can be drawn above the words', () => {
    const text = '弥生の空は';
    const read = (readings: unknown) => readLyricsResponse(answer({ language: 'ja', lines: [{ timeMs: 0, text, readings }] }))?.lyrics?.lines[0];
    expect(read([{ start: 0, end: 2, reading: 'やよい' }, { start: 3, end: 4, reading: 'そら' }])).toEqual({
      timeMs: 0,
      text,
      readings: [{ start: 0, end: 2, reading: 'やよい' }, { start: 3, end: 4, reading: 'そら' }],
    });
    // Out of order, overlapping, outside the text, empty or malformed spans are dropped one by one.
    expect(read([{ start: 3, end: 4, reading: 'そら' }, { start: 0, end: 2, reading: 'やよい' }])?.readings).toEqual([{ start: 3, end: 4, reading: 'そら' }]);
    expect(read([{ start: 0, end: 2, reading: 'やよい' }, { start: 1, end: 3, reading: 'x' }])?.readings).toEqual([{ start: 0, end: 2, reading: 'やよい' }]);
    expect(read([{ start: 4, end: 9, reading: 'x' }, { start: 2, end: 2, reading: 'x' }, { start: 0.5, end: 2, reading: 'x' }, { start: 0, end: 1, reading: '' }, 'x', null])).toEqual({ timeMs: 0, text });
    expect(read('やよい')).toEqual({ timeMs: 0, text });
    // A very long reading cannot push the line apart.
    expect(read([{ start: 0, end: 2, reading: 'あ'.repeat(200) }])?.readings?.[0]?.reading).toHaveLength(60);
  });

  it('missing details get neutral values and unknown scripts are not offered', () => {
    const read = readLyricsResponse(
      answer(
        { title: undefined, artist: 5, language: undefined },
        {
          matchedBy: 'guess',
          pronunciation: [
            { source: 'en', target: 'hangul', level: 'supported', method: 'dictionary', adapter: 'en-hangul', limits: [] },
            { source: 'en', target: 'cyrillic', level: 'supported' },
            { source: 'en', target: 'latin', level: 'excellent' },
            'katakana',
          ],
        },
      ),
    );
    expect(read?.lyrics).toMatchObject({ title: '', artist: '', language: 'und' });
    expect(read?.matchedBy).toBeNull();
    expect(read?.pronunciation?.map((pair) => pair.target)).toEqual(['hangul']);
    // Pronunciation lyrics switched off by the operator: nothing is offered.
    expect(readLyricsResponse(answer({}, { pronunciation: null }))?.pronunciation).toBeNull();
    expect(readLyricsResponse(answer({}, { matchedBy: 'title' }))?.matchedBy).toBe('title');
    expect(readLyricsResponse(answer({}, { matchedBy: 'provider' }))?.matchedBy).toBe('provider');
  });
});
