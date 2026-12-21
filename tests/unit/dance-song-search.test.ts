import { describe, expect, it } from 'vitest';
import { DanceInboxService, songWords, surestSong } from '../../apps/server/src/services/dance-inbox';

/** What the search answers for "제니 SOLO 노래방": many channels write the one song differently (D-132). */
const karaoke = (videoId: string, title: string, songTitle: string, artist: string, channelTitle = 'Some channel', extra: Record<string, unknown> = {}) => ({
  videoId,
  title,
  channelId: `UC${videoId}`,
  channelTitle,
  durationSec: 200,
  kind: 'karaoke',
  trusted: false,
  songTitle,
  artist,
  ...extra,
});

const RESULTS = [
  karaoke('solo0000001', 'TJ반주곡 P2반주기 제니 - SOLO(MR)', 'TJ반주곡 P2반주기 제니', 'SOLO(MR)'),
  karaoke('solo0000002', '[노래방 무료] SOLO - 제니 (JENNIE)', 'SOLO', '제니 (JENNIE)'),
  karaoke('solo0000003', '[매직씽아싸노래방] 제니  - SOLO  노래방(karaoke)', '제니', 'SOLO 노래방'),
  karaoke('solo0000004', 'JENNIE - Solo (Official Instrumental with backing vocals)', 'Solo', 'JENNIE'),
  karaoke('solo0000005', '[TJ노래방] SOLO - 제니(JENNIE) / TJ Karaoke', 'SOLO', '제니(JENNIE)', 'TJ KARAOKE', { trusted: true }),
  karaoke('solo0000006', '[TJ노래방 / 반키내림] SOLO - 제니(JENNIE) / TJ Karaoke', 'SOLO', '제니(JENNIE)', 'TJ KARAOKE', { trusted: true, version: 'key_down' }),
];

const service = (results: unknown[]) => new DanceInboxService({} as never, { karaokeForSong: async () => results } as never, {} as never, async () => []);

describe('D-132 the song search settles a song however channels write it', () => {
  it('[F-M12-43] a song\'s own words leave out brackets, keys and how it was made', () => {
    expect(songWords('SOLO(MR)')).toBe('solo');
    expect(songWords('SOLO 노래방')).toBe('solo');
    expect(songWords('제니 _ SOLO (-1키,-1Key)')).toBe('제니solo');
    expect(songWords('Stay Tonight')).toBe('staytonight');
  });

  it('[F-M12-43] one song written many ways is one match; a trusted ordinary version is offered first', async () => {
    const matches = await service(RESULTS).searchSongs('제니(JENNIE) - SOLO(솔로) dance cover', []);
    expect(matches[0]).toMatchObject({ artistFound: true });
    expect(matches.filter((match) => match.artistFound)).toHaveLength(1);
    expect(surestSong(matches)).toBe('solo0000005');
  });

  it('[F-M12-43] two different songs of the singer still stay apart', async () => {
    const two = [karaoke('stay0000001', '[TJ노래방] Stay Tonight - 청하 / TJ Karaoke', 'Stay Tonight', '청하'), karaoke('roll0000001', '[TJ노래방] Roller Coaster - 청하 / TJ Karaoke', 'Roller Coaster', '청하')];
    const matches = await service(two).searchSongs('청하(CHUNG HA) - Stay Tonight dance cover', []);
    expect(surestSong(matches)).toBe('stay0000001');
    expect(matches.map((match) => match.songTitle)).not.toContain('Roller Coaster');
  });
});

describe('D-133 more search words when the first search does not settle the song', () => {
  it('[F-M12-44] nothing under "노래방": "karaoke" is searched next and settles it; each search is counted', async () => {
    const asked: string[] = [];
    const svc = new DanceInboxService({} as never, {
      karaokeForSong: async (_words: string, suffix: string) => {
        asked.push(suffix);
        return suffix === 'karaoke' ? [karaoke('stay0000001', '[TJ노래방] Stay Tonight - 청하 / TJ Karaoke', 'Stay Tonight', '청하')] : [];
      },
    } as never, {} as never, async () => []);
    const answer = await (svc as unknown as { trySearchSongs: (t: string, a: [], l: number, n: number) => Promise<{ matches: never[]; searches: number }> }).trySearchSongs('청하(CHUNG HA) - Stay Tonight dance cover', [], 3, 3);
    expect(asked).toEqual(['노래방', 'karaoke']);
    expect(answer.searches).toBe(2);
    expect(surestSong(answer.matches)).toBe('stay0000001');
  });
});
