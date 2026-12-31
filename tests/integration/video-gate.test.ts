import { KARAOKE_CHANNEL, type ChartSong, type KaraokeChartView } from '@gk/search';
import { createFixtureProvider, type FixtureVideo } from '@gk/search/server';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../apps/server/src/db/migrations';
import { createTestServer, type TestServer } from '../support/server';

let server: TestServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

const video = (videoId: string, title: string, channelTitle: string, extra: Partial<FixtureVideo> = {}): FixtureVideo => ({
  videoId, title, channelId: channelTitle === KARAOKE_CHANNEL.title ? KARAOKE_CHANNEL.channelId : `UC${channelTitle.replace(/[^a-z]/gi, '')}`, channelTitle, durationSec: 200, embeddable: true, blockedIn: null, allowedIn: null,
  viewCount: 10, live: false, searchText: '', country: 'KR', variant: 'special', ...extra,
});
// As the wrong ones of 29 December 2026: named like a karaoke video, playing very well, made by a fan.
const FAN = 'fanmade0001';
const FAN2 = 'fanmade0002';
const REAL = 'companysong';
const START = '[KARAOKE] Blue Hill - Garam';
const CHART: ChartSong[] = [{ rank: 1, title: 'Blue Hill', artist: 'Garam' }];
const url = '/api/admin/dance/finds';

/** The gate as it runs on the real site: no channel is taken for a company's because this is a test. */
async function start(withReal: boolean) {
  const videos = [video(FAN, START, 'Fan Music'), video(FAN2, 'Blue Hill - Garam (Karaoke Version) 노래방', 'Pictures and Words'), ...(withReal ? [video(REAL, 'Blue Hill - Garam (KY.90001) / KY KARAOKE 노래방', '금영 노래방 공식 유튜브 채널')] : [])];
  server = await createTestServer({ app: { searchProvider: createFixtureProvider({ videos }), sampleMaker: () => false, chartSources: { KR: { id: 'TJ', fetch: async () => CHART } } } });
  const s = server;
  const admin = await s.admin();
  const listed = (id: string, title: string, channel: string) => s.db.query('INSERT INTO dance_find_songs (song_video_id, title, channel_title, duration_sec, added_at, read_at) VALUES ($1, $2, $3, 200, now(), now())', [id, title, channel]);
  const songs = async () => (await s.ctx.danceFinds.list()).map((song) => [song.songVideoId, song.playable, song.karaoke.state]);
  const post = async (path: string, payload: object = {}) => (await admin({ method: 'POST', url: path, payload })).json() as Record<string, unknown>;
  return { s, admin, listed, songs, post };
}

describe('one gate for every karaoke video (D-231) [F-M12-111]', () => {
  it('what is on the list already is judged again: the song stops, and the server puts the company’s video in its place', async () => {
    const { s, listed, songs } = await start(true);
    await listed(FAN, START, 'Fan Music');
    // Settled before the gate: found right by a person’s O on its dance.
    await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, title, duration_sec, fit, offset_sec, sound, verdict, by_program, solo, reasons) VALUES ($1, 'somedance01', 'link', 'Blue Hill dance', 200, 'fits', 0, 'sure', 'use', false, true, '{}')", [FAN]);
    expect(await songs()).toEqual([[FAN, false, 'refused']]);
    expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: REAL, step: 'swap', helped: true });
    expect(await songs()).toEqual([[REAL, true, 'pass']]);
    // The dance stays with the song.
    expect((await s.ctx.danceFinds.list())[0]!.finds.map((find) => find.danceVideoId)).toEqual(['somedance01']);
  });

  it('without a video of the karaoke channel nothing takes its place and nobody is asked (D-241); only a link the operator insists on is used', async () => {
    const { s, listed, songs, post, admin } = await start(false);
    await listed(FAN, START, 'Fan Music');
    for (let step = await s.ctx.danceRepair.step(); step; step = await s.ctx.danceRepair.step()) expect(step.helped).toBe(false);
    expect(await songs()).toEqual([[FAN, false, 'refused']]);
    const stuck = (await admin({ method: 'GET', url: '/api/admin/dance/stuck' })).json() as { songs: unknown[]; looking: number };
    expect([stuck.songs, stuck.looking]).toEqual([[], 0]);
    expect(await s.ctx.danceRepair.states()).toEqual({ [FAN]: 'given_up' });
    // A link of the same kind: told why, and taken only when said once more.
    expect(await post(`/api/admin/dance/stuck/${FAN}/link`, { text: `https://youtu.be/${FAN2}` })).toMatchObject({ result: 'unsure' });
    expect(await post(`${url}/songs/${FAN}/swap`, { link: `https://youtu.be/${FAN2}` })).toMatchObject({ swapped: null, unsure: true });
    expect(await songs()).toEqual([[FAN, false, 'refused']]);
    expect((await s.app.inject({ method: 'POST', url: `/api/admin/dance/stuck/${FAN}/keep` })).statusCode).toBe(401);
    await post(`/api/admin/dance/stuck/${FAN}/keep`);
    expect(await songs()).toEqual([[FAN, true, 'pass']]);
    expect(await post(`${url}/songs/${FAN}/swap`, { link: `https://youtu.be/${FAN2}`, sure: true })).toMatchObject({ swapped: FAN2 });
    expect(await songs()).toEqual([[FAN2, true, 'pass']]);
    // The last word stands, and a refused one never comes back by itself.
    await post(`${url}/songs/${FAN2}/not-karaoke`);
    // Its place goes to the one the operator vouched for before.
    expect(await songs()).toEqual([[FAN, true, 'pass']]);
    await post(`${url}/songs/${FAN}/not-karaoke`);
    expect(await songs()).toEqual([[FAN, false, 'refused']]);
  });

  it('a scanned dance of such a song is not given to visitors, nor is one given before the gate still listed', async () => {
    const { s, listed } = await start(false);
    await listed(FAN, START, 'Fan Music');
    await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, title, duration_sec, fit, offset_sec, sound, verdict, by_program, solo, reasons) VALUES ($1, 'somedance01', 'link', 'Blue Hill dance', 200, 'fits', 0, 'sure', 'use', true, true, '{}')", [FAN]);
    await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage) VALUES ('somedance01', '', '{}', 0, 0)");
    await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, offset_sec, timing_confirmed) VALUES ('somedance01', $1, 0, false)", [FAN]);
    expect(await s.ctx.learned.finishByItself('somedance01', FAN)).toBe('karaoke');
    await s.db.query('UPDATE learned_song_links SET timing_confirmed = true');
    const shown = async () => JSON.stringify(await s.ctx.learned.learnedSongs()).includes(FAN);
    expect(await shown()).toBe(false);
    await s.ctx.karaokeGate.approve(FAN);
    expect(await shown()).toBe(true);
  });

  it('the chart offers visitors only what passes', async () => {
    for (const real of [false, true]) {
      const { s } = await start(real);
      await s.ctx.karaokeChart.run();
      const { chart } = (await s.app.inject({ method: 'GET', url: '/api/search/home?country=KR' })).json() as { chart: KaraokeChartView | null };
      expect(chart?.songs[0]?.video?.videoId ?? null).toBe(real ? REAL : null);
      await s.close();
      server = null;
    }
  });

  it('a visitor cannot say of a video that it is none', async () => {
    const { s } = await start(true);
    for (const reporter of ['a', 'b', 'c']) await s.ctx.playback.report({ videoId: REAL, channelId: 'UCkykaraoke', country: 'KR', outcome: 'blocked', code: 'NOT_KARAOKE', reporter, trusted: false });
    expect(s.ctx.playback.isNotKaraoke(REAL)).toBe(false);
    expect((await s.ctx.karaokeGate.judge())({ videoId: REAL, title: 'Blue Hill', channelTitle: '금영 노래방 공식 유튜브 채널' }).state).toBe('pass');
  });

  it('a dance video refused once is not offered to visitors by its title either', async () => {
    const { s, listed } = await start(true);
    await listed(REAL, 'Blue Hill - Garam', '금영 노래방 공식 유튜브 채널');
    await listed(FAN, START, 'Fan Music');
    const put = (song: string, id: string, more: string, values: string) => s.db.query(`INSERT INTO dance_finds (song_video_id, dance_video_id, source, title, duration_sec, fit, reasons, ${more}) VALUES ($1, $2, 'search', 'x', 200, 'fits', '{}', ${values})`, [song, id]);
    await put(REAL, 'droppedhere', 'verdict', "'drop'");
    await put(FAN, 'droppedelse', 'verdict', "'drop'");
    await put(FAN, 'nobodythere', 'look', "'no_dancer'");
    expect([...(await s.ctx.danceFinds.leftOut(REAL, ['droppedhere', 'droppedelse', 'nobodythere', 'neverseen00']))].sort()).toEqual(['droppedhere', 'nobodythere']);
  });

  it('Liar Liar goes back from "Oh My" with its dance, and waits for its own video', async () => {
    const { s, listed } = await start(true);
    await listed('u4L6RtcdXAw', 'OH MY GIRL (오마이걸) - Liar Liar', 'TOTHEMOON');
    await listed('owLidXNEJbU', 'Oh My - 오마이걸 (KY.56269)', '금영 노래방 공식 유튜브 채널');
    await s.db.query("UPDATE dance_find_songs SET hidden = true WHERE song_video_id = 'u4L6RtcdXAw'");
    await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, title, duration_sec, fit, reasons) VALUES ('owLidXNEJbU', 'RgFO6O2p9hQ', 'link', 'Liar Liar', 200, 'fits', '{}')");
    const sql = MIGRATIONS.find((one) => one.id.startsWith('064'))!.sql;
    const back = sql.slice(sql.indexOf('UPDATE dance_finds f SET song_video_id'));
    for (let twice = 0; twice < 2; twice += 1) {
      await s.db.exec(back);
      expect((await s.ctx.danceFinds.list()).map((song) => [song.songVideoId, song.finds.map((find) => find.danceVideoId)])).toEqual([['u4L6RtcdXAw', ['RgFO6O2p9hQ']]]);
    }
  });

  it('two songs of OH MY GIRL go back from "Oh My", each with its own dances (070)', async () => {
    const { s, listed } = await start(true);
    await listed('Q50HufjFI4Q', '[은성 반주기] Liar Liar - 오마이걸(OH MY GIRL)', '은성 반주기');
    await listed('erELiKC549w', '[은성 반주기] 한발짝두발짝 - 오마이걸(OH MY GIRL)', '은성 반주기');
    await listed('owLidXNEJbU', 'Oh My - 오마이걸 (KY.56269)', '금영 노래방 공식 유튜브 채널');
    await s.db.query("UPDATE dance_find_songs SET hidden = true WHERE song_video_id <> 'owLidXNEJbU'");
    for (const [id, title] of [['liarliar001', '오마이걸(OH MY GIRL) _ LIAR LIAR'], ['onestep0001', '오마이걸 - 한 발짝 두 발짝 안무'], ['dolphin0001', '오마이걸 - Dolphin(돌핀)']])
      await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, title, duration_sec, fit, reasons) VALUES ('owLidXNEJbU', $1, 'link', $2, 200, 'fits', '{}')", [id, title]);
    const { sql } = MIGRATIONS.find((one) => one.id.startsWith('070'))!;
    for (let twice = 0; twice < 2; twice += 1) {
      await s.db.tx(async (tx) => void (await tx.exec(sql)));
      expect(new Map((await s.ctx.danceFinds.list()).map((song) => [song.songVideoId, song.finds.map((find) => find.danceVideoId)]))).toEqual(new Map([['Q50HufjFI4Q', ['liarliar001']], ['erELiKC549w', ['onestep0001']]]));
    }
  });
});
