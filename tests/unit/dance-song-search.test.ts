import { describe, expect, it } from 'vitest';
import { DanceInboxService, fromKaraokeChannel, songCheck, songWords, surestSong } from '../../apps/server/src/services/dance-inbox';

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

describe('D-225 what is taken without a person looking', () => {
  it('[F-M12-108] a karaoke channel, known or by its name, or a catalogue number; not a fan, an album picture or an instrumental upload', () => {
    const taken = (channelTitle: string, title = '[KARAOKE] La Vie en Rose - IZ*ONE', trusted = false) => fromKaraokeChannel({ channelTitle, title, trusted });
    // The channels of the fourteen wrong ones that were linked, and of two doubtful ones.
    for (const channel of ['원장', 'Music Truck', 'twenarch', 'PatSolUKISS', 'KPOP Special Archive', 'West Sound', '•Lirose•™', 'TOTHEMOON&BACK :D', 'Việt Cải', 'cRazy JO', 'By Music', 'Kay Design', 'Yeong']) expect([channel, taken(channel)]).toEqual([channel, false]);
    for (const channel of ['금영노래방 공식 유튜브 채널', 'KY KARAOKE', 'TJ노래방 공식 유튜브채널', 'TJ KARAOKE', 'JWPlay 노래방', 'ZZang KARAOKE', '싱잇 Singit', '여기MR', '은성 반주기', 'ASSA KARAOKE MAGICSING', 'カラオケ歌っちゃ王']) expect([channel, taken(channel)]).toEqual([channel, true]);
    expect(taken('Somebody', undefined, true)).toBe(true);
    expect(taken('Somebody', '체포하겠어 - 아일릿(ILLIT) (KY.51949)')).toBe(true);
  });
});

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

describe('D-133 the lists and the search weighed together, and a second look at each match', () => {
  const known = (songTitle: string, artist: string, score: number, videoId: string) => ({ songTitle, artist, score, artistFound: true, videos: [{ videoId, title: `[TJ노래방] ${songTitle} - ${artist} / TJ Karaoke`, channelTitle: 'TJ KARAOKE' }] });
  const rank = (title: string, results: unknown[], listed: unknown[]) =>
    (service([]) as unknown as { rankSongs: (t: string, a: [], r: unknown[], l: number, k: unknown[]) => { matches: never[] } }).rankSongs(title, [], results, 3, listed).matches;

  it('[F-M12-44] two songs of the singer equally good: the one whose song and singer are both in the dance title leads', () => {
    const matches = rank('제니(JENNIE) - SOLO(솔로) dance cover', [], [known('You & Me', '제니', 14, 'youme000001'), known('SOLO', '제니', 14, 'solo0000001')]);
    expect(surestSong(matches)).toBe('solo0000001');
    // A third as good: still not told apart.
    expect(surestSong(rank('제니(JENNIE) - SOLO(솔로) dance cover', [], [known('You & Me', '제니', 14, 'youme000001'), known('SOLO', '제니', 14, 'solo0000001'), known('Mantra', '제니', 14, 'mant0000001')]))).toBeNull();
  });

  it('[F-M12-44] a song the lists and the search both name is one song; the lists\' video is offered first', () => {
    const matches = rank('제니(JENNIE) - SOLO(솔로) dance cover', RESULTS, [known('SOLO', '제니(JENNIE)', 14, 'listsolo001')]);
    expect(matches.filter((match: { artistFound: boolean }) => match.artistFound)).toHaveLength(1);
    expect(surestSong(matches)).toBe('listsolo001');
  });

  it('[F-M12-44] the second look: song and singer word for word in the dance title, either way round', () => {
    expect(songCheck('제니(JENNIE) - SOLO(솔로) dance cover', '[TJ노래방] SOLO - 제니(JENNIE) / TJ Karaoke')).toBe('sure');
    expect(songCheck('제니(JENNIE) - SOLO(솔로) dance cover', '[KY 금영노래방] 제니 (JENNIE) - SOLO (KY.89283) / KY Karaoke')).toBe('sure');
    expect(songCheck('제니(JENNIE) - SOLO(솔로) dance cover', '[TJ노래방] Mantra - JENNIE / TJ Karaoke')).toBe('check');
    // A part of a song's name is not the song ("좋은 날" is not "날").
    expect(songCheck('청하(CHUNG HA) - Stay Tonight dance cover', '[TJ노래방] Stay - 청하 / TJ Karaoke')).toBe('check');
    expect(songCheck('아이유(IU) - 좋은 날 dance cover', '[TJ노래방] 날 - 아이유 / TJ Karaoke')).toBe('check');
    expect(songCheck('아이유(IU) - 좋은 날 dance cover', '[TJ노래방] 좋은 날 - 아이유(IU) / TJ Karaoke')).toBe('sure');
  });
});
