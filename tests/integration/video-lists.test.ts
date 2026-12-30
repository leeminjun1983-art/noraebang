import { createFixtureProvider, type FixtureVideo } from '@gk/search/server';
import type { ChartSong } from '@gk/search';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../apps/server/src/db/migrations';
import { createTestServer, type TestServer } from '../support/server';

let server: TestServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

const MAKER = { channelId: 'UCmakertest01', title: '금영 노래방 공식 유튜브 채널' };
const DANCER = { channelId: 'UCdancertest1', title: '나윤 NaYoon' };
const video = (videoId: string, title: string, from: { channelId: string; title: string }, extra: Partial<FixtureVideo> = {}): FixtureVideo => ({
  videoId, title, channelId: from.channelId, channelTitle: from.title, durationSec: 200, embeddable: true, blockedIn: null, allowedIn: null,
  viewCount: 10, live: false, searchText: '', country: 'KR', variant: 'special', ...extra,
});
const CATALOG = (): FixtureVideo[] => [
  ...Array.from({ length: 1100 }, (_, i) => video(`filler${String(i).padStart(5, '0')}`, `채움 노래 ${i} - 채움가수 (KY.1${i}) / KY KARAOKE`, MAKER)),
  video('mkblocked01', 'Dirty Work - aespa (KY.1) / KY KARAOKE', MAKER, { embeddable: false }),
  video('mkenglish01', 'Dirty Work (English Ver.) - aespa (KY.2) / KY KARAOKE', MAKER),
  video('mkmelody001', '[멜로디제거] Dirty Work - aespa(에스파) (KY.3) / KY KARAOKE', MAKER),
  video('mkdirty0001', 'Dirty Work - aespa(에스파) (KY.56568) / KY KARAOKE', MAKER),
  video('mkother0001', 'Dirty Work - 다른가수 (KY.5) / KY KARAOKE', MAKER),
  video('mknell00001', 'Good Night - Nell(넬) (KY.81373) / KY KARAOKE', MAKER),
  video('mknell00002', '기억을 걷는 시간 - Nell(넬) (KY.81374) / KY KARAOKE', MAKER),
  video('mknell00003', 'Lights Out - NELL (KY.52134) / KY KARAOKE', MAKER),
  video('dncdirty001', '[MIRRORED] aespa(에스파) - Dirty Work dance cover | 안무 거울모드', DANCER, { durationSec: 181 }),
  video('dncdirty002', '[MIRRORED] aespa(에스파) - Dirty Work 3인 안무 | 거울모드', DANCER, { durationSec: 181 }),
  video('dncwhip0001', '[MIRRORED] aespa(에스파) - Whiplash dance cover | 안무 거울모드', DANCER, { durationSec: 183 }),
];

async function start(chart: ChartSong[] = []) {
  const calls: string[] = [];
  const clock = { now: Date.now() };
  server = await createTestServer({ app: { searchProvider: createFixtureProvider({ videos: CATALOG(), onUsage: (endpoint) => calls.push(endpoint) }), now: () => clock.now, karaokeChannel: MAKER, chartSources: { KR: { id: 'TJ', fetch: async () => chart } } } });
  const s = server;
  await s.db.query('INSERT INTO dance_channels (channel_id, title, checked_at) VALUES ($1, $2, now())', [DANCER.channelId, DANCER.title]);
  const searches = () => calls.filter((endpoint) => endpoint === 'search.list').length;
  const list = (id: string, title: string, channel: string) => s.db.query('INSERT INTO dance_find_songs (song_video_id, title, channel_title, duration_sec, added_at, read_at) VALUES ($1, $2, $3, 200, now(), now())', [id, title, channel]);
  return { s, searches, list, clock };
}

describe('songs are looked for in the known channels first (D-233) [F-M02-27]', () => {
  it('a wrong karaoke video is changed for the maker’s ordinary one and the dancer’s dance is put on, without a search', async () => {
    const { s, searches, list } = await start();
    await list('tjkaraoke01', '[TJ노래방] Dirty Work - aespa(에스파) / TJ Karaoke', 'TJ노래방');
    await s.ctx.videoLists.read();
    const { danceRepair, danceFinds } = s.ctx;
    // Not the one that does not play, the English one, the one without the melody nor another singer's.
    expect(await danceRepair.step()).toEqual({ songVideoId: 'mkdirty0001', step: 'list', helped: true });
    expect(await danceRepair.step()).toEqual({ songVideoId: 'mkdirty0001', step: 'list', helped: true });
    const songs = await danceFinds.list();
    expect(songs.map((song) => [song.songVideoId, song.finds.filter((find) => find.kind === 'dance').map((find) => [find.danceVideoId, find.single])])).toEqual([['mkdirty0001', [['dncdirty001', true]]]]);
    expect(searches()).toBe(0);
  });

  it('what the lists do not have is searched for after them', async () => {
    const { s, searches, list } = await start();
    await list('tjkaraoke02', '[TJ노래방] No Such Song - No Such Singer / TJ Karaoke', 'TJ노래방');
    await s.ctx.videoLists.read();
    expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: 'tjkaraoke02', step: 'list', helped: false });
    expect(searches()).toBe(0);
    expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: 'tjkaraoke02', step: 'swap', helped: false });
    expect(searches()).toBe(1);
  });

  it('the popularity chart takes the maker’s videos without a search, also where the singer’s name is written in the other script', async () => {
    const { s, searches } = await start([{ rank: 1, title: 'Dirty Work', artist: 'aespa' }, { rank: 2, title: 'Lights Out', artist: '넬' }]);
    await s.ctx.karaokeChart.run();
    const home = (await s.app.inject({ method: 'GET', url: '/api/search/home?country=KR' })).json() as { chart: { songs: Array<{ video?: { videoId: string } | null }> } };
    expect(home.chart.songs.map((song) => song.video?.videoId)).toEqual(['mkdirty0001', 'mknell00003']);
    expect(searches()).toBe(0);
  });

  it('a song is searched for in the karaoke channel only: what another channel has is not taken (D-241)', async () => {
    const { s, searches, list } = await start([{ rank: 1, title: 'Old Hill', artist: 'Garam' }, { rank: 2, title: 'Far Sea', artist: 'Garam' }]);
    const { provider } = s.ctx.search['deps'];
    // The channel's list ends before its older videos; another maker has both songs.
    const old = [video('mkoldhill01', 'Old Hill - Garam (KY.90001) / KY KARAOKE', MAKER)];
    const others = [video('otherhill01', 'Old Hill - Garam / JW Karaoke 노래방', { channelId: 'UCothermaker', title: 'JWPlay 노래방' }), video('othersea001', 'Far Sea - Garam / JW Karaoke 노래방', { channelId: 'UCothermaker', title: 'JWPlay 노래방' })];
    const asked: Array<string | undefined> = [];
    const { search } = provider;
    provider.search = async (params) => {
      asked.push(params.channelId);
      const answer = await search.call(provider, params);
      return { ...answer, videos: [...old, ...others].filter((one) => !params.channelId || one.channelId === params.channelId).filter((one) => params.query.includes(one.title.split(' - ')[0]!)) };
    };
    await list('othersea001', 'Far Sea - Garam / JW Karaoke 노래방', 'JWPlay 노래방');
    await s.ctx.karaokeChart.run();
    const home = (await s.app.inject({ method: 'GET', url: '/api/search/home?country=KR' })).json() as { chart: { songs: Array<{ video?: { videoId: string } | null }> } };
    expect(home.chart.songs.map((song) => song.video?.videoId ?? null)).toEqual(['mkoldhill01', null]);
    expect(searches()).toBe(2);
    expect(await s.ctx.danceFinds.swap('othersea001')).toBeNull();
    expect(asked).toEqual([MAKER.channelId, MAKER.channelId, MAKER.channelId]);
  });

  it('a dance video is put to its song by the lists', async () => {
    const { s } = await start();
    await s.ctx.videoLists.read();
    expect((await s.ctx.videoLists.songsNamedBy('[MIRRORED] aespa(에스파) - Dirty Work dance cover | 안무 거울모드') as Array<{ videoId: string }>)[0]!.videoId).toBe('mkdirty0001');
    expect(await s.ctx.videoLists.songsNamedBy('[MIRRORED] aespa(에스파) - Whiplash dance cover | 안무 거울모드')).toEqual([]);
  });

  it('while the names are still being read nothing is noted as missing: the song is found as soon as they are there', async () => {
    const { s, searches } = await start([{ rank: 1, title: 'Dirty Work', artist: 'aespa' }]);
    const { provider } = s.ctx.search['deps'];
    const { channelTitles } = provider;
    // The first call gives the first 1,000 names, the next ones none for now.
    let calls = 0;
    provider.channelTitles = async (id, pages, from) => ((calls += id === MAKER.channelId ? 1 : 0) > 1 ? Promise.reject(new Error('down')) : channelTitles.call(provider, id, pages, from));
    await s.ctx.karaokeChart.run();
    provider.channelTitles = channelTitles;
    await s.db.query("UPDATE channel_title_scans SET failed_at = NULL, next_page = '1000' WHERE channel_id = $1", [MAKER.channelId]);
    const before = searches();
    expect(await s.ctx.videoLists.songsNamedBy('aespa - Dirty Work dance cover')).toBe('busy');
    await s.ctx.videoLists.read();
    expect((await s.ctx.videoLists.songsNamedBy('aespa - Dirty Work dance cover') as Array<{ videoId: string }>)[0]!.videoId).toBe('mkdirty0001');
    expect(searches()).toBe(before);
  });

  it('a channel is read whole once, then its newest names a day; the report tells how far it is', async () => {
    const { s, clock } = await start();
    await s.ctx.videoLists.read();
    const states = await s.ctx.videoLists.states();
    expect(states.map((state) => [state.title, state.kind, state.names, state.doneAt !== null])).toEqual([[DANCER.title, 'dance', 3, true], [MAKER.title, 'karaoke', 1108, true]]);
    // D-241: a channel that is not used any more leaves nothing behind.
    await s.db.query("INSERT INTO channel_titles (video_id, channel_id, title, flat, read_at) VALUES ('oldmaker001', 'UColdmaker001', 'Dirty Work - aespa', 'dirtyworkaespa', now())");
    await s.ctx.videoLists.read();
    expect(await s.db.query("SELECT 1 FROM channel_titles WHERE channel_id = 'UColdmaker001'")).toEqual([]);
    await s.db.query('DELETE FROM channel_titles');
    await s.ctx.videoLists.read();
    expect((await s.ctx.videoLists.states()).map((state) => state.names)).toEqual([0, 0]);
    clock.now += 21 * 3_600_000;
    await s.ctx.videoLists.read();
    expect((await s.ctx.videoLists.states()).map((state) => state.names)).toEqual([3, 50]);
  });

  it('the six channels the operator chose join a site that has dance channels, once; a new site starts without', async () => {
    const { s } = await start();
    const step = MIGRATIONS.find((one) => one.id === '065_lists_first')!;
    const count = async () => (await s.db.query('SELECT channel_id FROM dance_channels')).length;
    await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, added_at, read_at) VALUES ('songold0001', 'a - b', now(), now())");
    await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, sound, verdict, by_program) VALUES ('songold0001', 'dncold00001', 'link', 'none', '', true), ('songold0001', 'dncold00002', 'link', 'none', 'drop', true)");
    await s.db.exec(step.sql);
    await s.db.exec(step.sql);
    expect(await count()).toBe(7);
    // Heard again only where nothing was decided.
    expect(await s.db.query('SELECT dance_video_id AS id, sound FROM dance_finds ORDER BY 1')).toEqual([{ id: 'dncold00001', sound: '' }, { id: 'dncold00002', sound: 'none' }]);
    await s.db.query('DELETE FROM dance_channels');
    await s.db.exec(step.sql);
    expect(await count()).toBe(0);
  });
});
