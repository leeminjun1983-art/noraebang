import { describe, expect, it } from 'vitest';
import { danceTitleWords, nameVariants, parseAliasLines, scoreSongMatch } from './song-match';

describe('the song of a dance video, from its title (D-110) [F-M12-22]', () => {
  const bang = { songTitle: '뱅뱅뱅 (Bang Bang Bang)', artist: '빅뱅(BIGBANG)' };

  it('reads the names a song and a singer are written with', () => {
    expect(nameVariants('뱅뱅뱅 (Bang Bang Bang)').map((v) => v.join(' '))).toEqual(['뱅뱅뱅', 'bang bang bang']);
    expect(nameVariants('빅뱅(BIGBANG)').map((v) => v.join(' '))).toEqual(['빅뱅', 'bigbang']);
    expect(nameVariants('Lucky (Korean Ver.)').map((v) => v.join(' '))).toEqual(['lucky']);
  });

  it('finds the song in an English or a Korean cover title, with the singer scoring more', () => {
    expect(scoreSongMatch('[KPOP IN PUBLIC] BIGBANG - BANG BANG BANG Dance Cover', bang)).toMatchObject({ artist: true });
    expect(scoreSongMatch('빅뱅 뱅뱅뱅 안무 커버 1인', bang)).toMatchObject({ artist: true });
    const alone = scoreSongMatch('LOVE DIVE dance cover mirrored', { songTitle: 'LOVE DIVE', artist: 'IVE' });
    const both = scoreSongMatch('IVE - LOVE DIVE dance cover', { songTitle: 'LOVE DIVE', artist: 'IVE' });
    expect(alone).toMatchObject({ artist: false });
    expect(both!.score).toBeGreaterThan(alone!.score);
  });

  it('needs the singer for a short or common name, and the whole name', () => {
    expect(scoreSongMatch('OMG dance cover', { songTitle: 'OMG', artist: 'NewJeans' })).toBeNull();
    expect(scoreSongMatch('NewJeans OMG dance cover', { songTitle: 'OMG', artist: 'NewJeans' })).toMatchObject({ artist: true });
    expect(scoreSongMatch('IVE - LOVE DIVE dance cover', { songTitle: 'Dance', artist: 'Someone' })).toBeNull();
    expect(scoreSongMatch('IVE - LOVE DIVE dance cover', { songTitle: 'Love Story', artist: 'Taylor Swift' })).toBeNull();
    expect(scoreSongMatch('aespa Supernova dance cover', bang)).toBeNull();
  });

  it('keeps the words that may name the song for the catalogue search', () => {
    expect(danceTitleWords('[KPOP IN PUBLIC] BIGBANG - BANG BANG BANG Dance Cover | 1인 안무')).toEqual(['bigbang', 'bang']);
  });

  it('finds a Hangul song from an English title, and the other way round, with the names the operator wrote down (review fix)', () => {
    const hangul = { songTitle: '뱅뱅뱅', artist: '빅뱅' };
    const english = '[KPOP IN PUBLIC] BIGBANG - BANG BANG BANG Dance Cover';
    expect(scoreSongMatch(english, hangul)).toBeNull();
    const aliases = parseAliasLines(['빅뱅 = BIGBANG', '뱅뱅뱅 = BANG BANG BANG', 'x', ' = ', '뉴진스 = NewJeans']);
    expect(aliases).toEqual([['빅뱅', 'BIGBANG'], ['뱅뱅뱅', 'BANG BANG BANG'], ['뉴진스', 'NewJeans']]);
    expect(scoreSongMatch(english, hangul, aliases)).toMatchObject({ artist: true });
    expect(scoreSongMatch('빅뱅 뱅뱅뱅 안무 커버', { songTitle: 'Bang Bang Bang', artist: 'BIGBANG' }, aliases)).toMatchObject({ artist: true });
    // A short song name still needs its singer, also through the other spelling.
    expect(scoreSongMatch('OMG dance cover', { songTitle: 'OMG', artist: '뉴진스' }, aliases)).toBeNull();
    expect(scoreSongMatch('NewJeans OMG dance cover', { songTitle: 'OMG', artist: '뉴진스' }, aliases)).toMatchObject({ artist: true });
    // The other spelling is searched for in the catalogue too; a name inside another word is not.
    expect(danceTitleWords(english, aliases)).toEqual(expect.arrayContaining(['빅뱅', '뱅뱅뱅']));
    expect(danceTitleWords('alive dance cover', parseAliasLines(['아이브 = IVE']))).not.toContain('아이브');
  });
});
