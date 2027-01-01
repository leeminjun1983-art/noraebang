import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sameSong } from './same-song';
import { bookSong, SongBook, type BookEntry } from './songbook';

const KY = 'UCDqaUIUSJP5EVMEI178Zfag';
const ZZANG = 'UCzv4mCu3YS_9WjAWSt9Xg9Q';
const CHANNELS: Record<string, string> = {
  '금영 노래방 공식 유튜브 채널': KY, 'ZZang KARAOKE': ZZANG, 'ASSA KARAOKE MAGICSING': 'UCFumn6op29lOyzUU85bpQ2Q', '라라노래방LaLa Karaoke': 'UCz9GBSHaCF4omH_7LdP5_CA',
  '원곡노래방': 'UCSFcaZ88ay5as6BdAVar4Yg', 'JWPlay 노래방': 'jw', '여기MR 노래방 Karaoke music': 'yeogi', '싱잇 Singit': 'singit', '은성 반주기 공식 유튜브 채널': 'eunsung',
};

/** In pages of two, as the server reads them. */
const makeOf = (entries: readonly BookEntry[], makers: readonly string[]): Promise<SongBook> =>
  SongBook.make(function* () {
    for (let i = 0; i < entries.length; i += 2) yield entries.slice(i, i + 2);
  }, makers);

function bookOf(titles: ReadonlyArray<[string, string]>): Promise<SongBook> {
  const entries: BookEntry[] = titles.map(([channelId, title], i) => ({ videoId: `v${i}`, channelId, title }));
  return makeOf(entries, [KY, ZZANG]);
}
const names = (songs: ReadonlyArray<{ title: string; artist: string }> | undefined) => songs?.map((song) => `${song.title} / ${song.artist}`);

const BOOK = await bookOf([
  [KY, '길 - god (KY.9246) / KY KARAOKE'],
  [KY, '거짓말 - god(지오디) (KY.5990) / KY KARAOKE'],
  ['jw', '[JW노래방] 거짓말 / GOD / JW Karaoke'],
  [KY, '갓 노우즈 "스즈미야하루히의 우울" - 히라노아야 (God knows... ("涼宮ハルヒの憂鬱"OST) - 平野綾) (KY.40798) / KY KARAOKE'],
  [KY, '거짓말 - 빅뱅 (KY.46279) / KY KARAOKE'],
  [KY, '좋은 날 - 아이유 (KY.47376) / KY KARAOKE'],
  ['jw', '[JW노래방] 좋은날(Good Day) / 아이유(IU) / JW Karaoke'],
  [KY, '[코러스] 좋은 날 - 아이유 (KY.76754) / KY Karaoke'],
  [KY, '좋은 날 - 다른가수 (KY.1000) / KY KARAOKE'],
  [ZZANG, 'IU (아이유) - Blueming (블루밍) (Melody) (Karaoke Version)'],
  [ZZANG, 'TWICE (트와이스) - Feel Special (Melody) (Karaoke Version)'],
  [ZZANG, 'TWICE (트와이스) - ONE SPARK (Melody) (Karaoke Version)'],
  [KY, 'POP! - 나연(TWICE) (KY.28813) / KY Karaoke'],
  [KY, '[이벤트] 금영노래방 구독 이벤트 당첨자 발표'],
]);

describe('the songbook (D-251) [F-M02-29]', () => {
  it('a singer, in either spelling, lists their songs, each once', () => {
    for (const query of ['god', 'GOD', '지오디', '지오디 노래방']) {
      const answer = BOOK.search(query);
      expect(names(answer?.singer?.songs), query).toEqual(['거짓말 / god(지오디)', '길 / god']);
    }
    expect(names(BOOK.search('아이유')?.singer?.songs)).toEqual(['좋은 날 / 아이유', 'Blueming (블루밍) / IU (아이유)']);
  });

  it('songs stand by popularity: the chart first, then what is watched most', async () => {
    const songs: Array<[string, number]> = [['촛불하나', 50], ['길', 900], ['거짓말', 300], ['어머님께', 5]];
    const entries = [...songs.map(([title, views], i) => ({ videoId: `p${i}`, channelId: KY, title: `${title} - god (KY.${i + 100}) / KY KARAOKE`, views })), { videoId: 'p9', channelId: 'jw', title: '[JW노래방] 거짓말 / god(지오디) / JW Karaoke', views: 700 }, { videoId: 'p8', channelId: KY, title: '거짓말 - 빅뱅 (KY.1001) / KY KARAOKE', views: 9000 }];
    const book = await makeOf(entries, [KY]);
    const order = () => book.search('god')?.singer?.songs.map((song) => song.title);
    // The views of a song's videos count together.
    expect(order()).toEqual(['거짓말', '길', '촛불하나', '어머님께']);
    await book.rank([{ rank: 3, title: '거짓말', artist: '빅뱅' }, { rank: 7, title: '촛불 하나', artist: '지오디' }, { rank: 9, title: '어머님께', artist: 'god(지오디)' }]);
    expect(order()).toEqual(['촛불하나', '어머님께', '거짓말', '길']);
  });

  it('a member’s songs are in the group’s list, not the group’s in the member’s', () => {
    expect(BOOK.search('트와이스')?.singer?.count).toBe(3);
    expect(names(BOOK.search('나연')?.singer?.songs)).toEqual(['POP! / 나연(TWICE)']);
  });

  it('a singer’s own songs come before those of a member alone or as a guest', async () => {
    const book = await bookOf([
      [KY, '가시 - 손호영(god) (KY.1001) / KY KARAOKE'],
      ['jw', '[JW노래방] 가시 / 손호영 / JW Karaoke'],
      ['eunsung', '[은성 반주기] 사랑했어요 - 에스지워너비(SG워너비).데니안(지오디)(GOD)'],
      ['jw', '[JW노래방] 사랑했어요 / Sg워너비(Feat.데니안) / JW Karaoke'],
      [KY, '하늘색 풍선 - god (KY.1002) / KY KARAOKE'],
      [KY, '길 - 지오디(god) (KY.1003) / KY KARAOKE'],
    ]);
    expect(book.search('지오디')?.singer).toMatchObject({ count: 4, own: 2 });
    const songs = book.search('지오디')?.singer?.songs.map((song) => song.title);
    expect(songs?.slice(0, 2).sort()).toEqual(['길', '하늘색 풍선']);
    expect(songs).toHaveLength(4);
    expect(names(book.search('손호영')?.singer?.songs)).toEqual(['가시 / 손호영(god)']);
  });

  it('several singers written where the song belongs do not make its title a singer', async () => {
    const MAGIC = 'UCFumn6op29lOyzUU85bpQ2Q';
    const book = await bookOf([
      ...['Drowning', 'Incomplete', 'I Want It That Way', 'Shape of My Heart', 'Larger Than Life'].map((title): [string, string] => [KY, `${title} - Backstreet Boys (KY.1001) / KY KARAOKE`]),
      [MAGIC, '[MAGICSING Karaoke] GOD, YOUR MAMA AND ME - FLORIDA GEORGIA LINE/BACKSTREET BOYS'],
      [MAGIC, '[MAGICSING Karaoke] GOD - 길'],
      [MAGIC, '[MAGICSING Karaoke] GOD, 거미 - 사랑/이별'],
    ]);
    expect(book.search('god')?.singer?.songs.map((song) => song.title).sort()).toEqual(['길', '사랑/이별']);
    expect(book.search('backstreet boys')?.singer?.songs.map((song) => song.title)).toContain('GOD, YOUR MAMA AND ME');
  });

  it('songs sung in one show, or for one drama, stay apart', async () => {
    const book = await bookOf([
      ['jw', '[JW노래방] 개구쟁이 (나는가수다) / 거미 / JW Karaoke'],
      ['eunsung', '[은성 반주기] 또(나는가수다) - 거미'],
      ['eunsung', '[은성 반주기] 영원한친구(나는가수다) - 거미'],
      ['eunsung', '[은성 반주기] 개구쟁이(나는가수다) - 거미& T.O.P(빅뱅)'],
      [KY, '좋은 날(Good Day) - 거미 (KY.1004) / KY KARAOKE'],
      ['jw', '[JW노래방] Good Day / 거미 / JW Karaoke'],
    ]);
    const { singer } = book.search('거미')!;
    expect(singer?.songs.map((song) => song.title.replace(/\s*\(.*/u, '')).sort()).toEqual(['개구쟁이', '또', '영원한친구', '좋은 날']);
    expect(book.videosOf(singer!.songs.find((song) => song.title.startsWith('개구쟁이'))!)).toEqual(['v0', 'v3']);
  });

  it('a song lists everyone who sings one of that name', () => {
    expect(names(BOOK.search('거짓말')?.songs)).toEqual(['거짓말 / god(지오디)', '거짓말 / 빅뱅']);
    expect(names(BOOK.search('좋은날')?.songs)).toEqual(['좋은 날 / 아이유', '좋은 날 / 다른가수']);
    expect(names(BOOK.search('good day')?.songs)).toEqual(['좋은 날 / 아이유']);
    expect(names(BOOK.search('ㄱㅈㅁ')?.songs)).toEqual(['거짓말 / god(지오디)', '거짓말 / 빅뱅']);
  });

  it('a song has KY’s number, and is found by it', async () => {
    expect(BOOK.search('아이유')?.singer?.songs).toEqual([{ title: '좋은 날', artist: '아이유', ky: 47376 }, { title: 'Blueming (블루밍)', artist: 'IU (아이유)' }]);
    for (const query of ['9246', 'KY.9246', 'ky 9246', '금영 9246', '9246번', '금영9246번']) expect(names(BOOK.search(query)?.songs), query).toEqual(['길 / god']);
    expect(BOOK.search('9247')).toBeNull();
    // KY's changed versions carry the song's number too, the ordinary track's goes first; another maker's is not KY's.
    const versions = await bookOf([[KY, '[멜로디제거] 길 - god (KY.7632) / KY Karaoke'], [KY, '[코러스] 기차 - god (KY.76754) / KY Karaoke'], [KY, '기차 - god (KY.9247) / KY KARAOKE']]);
    expect(versions.search('god')?.singer?.songs.map((song) => song.ky).sort()).toEqual([7632, 9247]);
    const book = await bookOf([['eunsung', '길 - god (TJ.1111)'], [KY, '1994 - 가수 (KY.2000) / KY KARAOKE'], [KY, '다른 노래 - 누구 (KY.1994) / KY KARAOKE']]);
    expect(book.search('길')?.songs[0]).not.toHaveProperty('ky');
    expect(names(book.search('1994')?.songs)).toEqual(['다른 노래 / 누구', '1994 / 가수']);
  });

  it('the singer and the song together are that one song, in any order', () => {
    for (const query of ['아이유 좋은날', '좋은 날 IU', '지오디 길']) expect(BOOK.search(query), query).toMatchObject({ exact: true, songCount: 1 });
    expect(BOOK.search('아무도 모르는 노래')).toBeNull();
  });

  it('a song has the videos of all makers, ordinary tracks first', () => {
    expect(BOOK.videosOf({ title: '좋은 날', artist: '아이유' })).toEqual(['v5', 'v6', 'v7']);
  });

  it('the makers’ real titles are read right: each of the answer sheet’s songs is found by its name', () => {
    const sheet = JSON.parse(readFileSync(new URL('../../../tests/fixtures/song-answers.json', import.meta.url), 'utf8')) as { names: Array<[string, string]>; songs: Array<{ title: string; artist: string; karaoke: Array<{ title: string; channel: string }> }> };
    const spellings = (name: string) => sheet.names.flatMap(([a, b]) => (a.toLowerCase() === name.toLowerCase() ? [b] : b.toLowerCase() === name.toLowerCase() ? [a] : []));
    const wrong: string[] = [];
    let read = 0;
    for (const song of sheet.songs) {
      for (const video of song.karaoke) {
        const channelId = CHANNELS[video.channel];
        const told = channelId && bookSong({ title: video.title, channelId });
        if (!told) continue;
        read += 1;
        const ways = [told, ...(told.translated ? [told.translated] : [])];
        if (!ways.some((way) => sameSong({ title: `${way.artist} - ${way.title}` }, { title: song.title, artist: song.artist }, spellings))) wrong.push(`${video.title} → ${told.title} / ${told.artist}`);
        // Nothing of the maker's own words is left in the names.
        if (/\bKY\b|노래방|karaoke|고퀄리티|원키/i.test(`${told.title} ${told.artist}`)) wrong.push(`left over: ${told.title} / ${told.artist}`);
      }
    }
    expect(read).toBeGreaterThan(250);
    expect(wrong).toEqual([]);
  });
});
