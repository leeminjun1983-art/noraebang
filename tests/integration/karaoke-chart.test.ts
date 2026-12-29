import { createFixtureProvider, type FixtureVideo } from '@gk/search/server';
import type { ChartSong, KaraokeChartView } from '@gk/search';
import { afterEach, describe, expect, it } from 'vitest';
import { fetchTjChart, parseTjChart } from '../../apps/server/src/providers/tj-chart';
import { CHART_EVERY_MS } from '../../apps/server/src/services/karaoke-chart';
import { createTestServer, type TestServer } from '../support/server';

let server: TestServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

const CHANNEL = 'UCcharttest01';
const HOUR = 3_600_000;
const video = (videoId: string, title: string, extra: Partial<FixtureVideo> = {}): FixtureVideo => ({
  videoId, title, channelId: CHANNEL, channelTitle: '시험 노래방', durationSec: 200, embeddable: true, blockedIn: null, allowedIn: null,
  viewCount: 10, live: false, searchText: '', country: 'KR', variant: 'special', ...extra,
});
const CATALOG = (): FixtureVideo[] => [
  video('chnewsong01', '새로 올린 노래 - 아무개 (KY.90001) / 시험 노래방'),
  video('chfirst0mel', '[멜로디제거] 푸른 언덕 - 가온별 (KY.90002) / 시험 노래방'),
  video('chsecond001', '느린 편지 - LUMO (KY.90003) / 시험 노래방'),
  video('chfirst0001', '푸른 언덕 - 가온별 (KY.90002) / 시험 노래방'),
  video('chother0001', '푸른 언덕 - 다른가수 (KY.90004) / 시험 노래방'),
  // Of channels that are not registered; the first is somebody singing.
  video('chsomeone01', '한솔비 - 먼 바다 [일반인 노래방 라이브]', { channelId: 'UCelsewhere02', channelTitle: '노래하는 사람' }),
  video('chsomeone02', '먼 바다 - 한솔비 일반인 노래방', { channelId: 'UCelsewhere03', channelTitle: '노래하는 사람들' }),
  video('chsomeone03', '먼 바다 - 한솔비 노래방', { channelId: 'UCelsewhere04', channelTitle: '시험라이브' }),
  video('chelsewhere', '먼 바다 - 한솔비 (MR) 노래방', { channelId: 'UCelsewhere01', channelTitle: '다른 반주' }),
];
const SONGS: ChartSong[] = [
  { rank: 1, title: '푸른 언덕(드라마OST)', artist: '가온별' },
  { rank: 2, title: '느린 편지', artist: 'LUMO(루모)' },
  { rank: 3, title: '먼 바다', artist: '한솔비' },
  { rank: 4, title: '어디에도 없는 곡', artist: '아무도' },
];

async function start(read: () => Promise<ChartSong[]>, clock = { now: Date.parse('2026-12-26T10:00:00Z') }, older: FixtureVideo[] = []) {
  const calls: string[] = [];
  const videos = CATALOG();
  const provider = createFixtureProvider({ videos, onUsage: (endpoint) => calls.push(endpoint) });
  server = await createTestServer({ app: { searchProvider: provider, now: () => clock.now, chartSources: { KR: { id: 'TJ', fetch: read } } } });
  const s = server;
  const admin = async (request: Parameters<Awaited<ReturnType<TestServer['admin']>>>[0]) => (await s.admin())(request);
  await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });
  // Behind what the review has listed of the channel.
  videos.push(...older);
  calls.length = 0;
  const queue = async () => (await admin({ method: 'GET', url: '/api/admin/review/queue?country=KR' })).json() as { videos: Array<{ videoId: string; chartRank: number | null }>; chart: { failed: boolean; songs: Array<{ rank: number; state: string }> } | null };
  const home = async (country = 'KR') => (await s.app.inject({ method: 'GET', url: `/api/search/home?country=${country}` })).json() as { chart: KaraokeChartView | null; popular: unknown[] };
  return { s, admin, queue, home, calls, clock };
}

describe('noraebang chart in the review [F-M14-14]', () => {
  it('offers the songs of the chart first, by rank; versions without the melody and the like are never offered [F-M14-15]', async () => {
    const { s, queue, admin } = await start(async () => SONGS);
    expect((await queue()).videos[0]!.videoId).toBe('chnewsong01');
    await s.ctx.karaokeChart.run();
    const { videos, chart } = await queue();
    expect(videos.slice(0, 2).map((entry) => [entry.videoId, entry.chartRank])).toEqual([['chfirst0001', 1], ['chsecond001', 2]]);
    expect(videos.map((entry) => entry.videoId)).not.toContain('chfirst0mel');
    expect(videos.find((entry) => entry.videoId === 'chother0001')!.chartRank).toBeNull();
    expect(chart!.songs.map((song) => song.state)).toEqual(['unverified', 'unverified', 'elsewhere', 'missing']);

    await admin({ method: 'POST', url: '/api/admin/review/results', payload: { country: 'KR', results: [{ videoId: 'chfirst0001', verdict: 'verified' }, { videoId: 'chsecond001', verdict: 'refused' }] } });
    expect((await queue()).chart!.songs.map((song) => song.state)).toEqual(['verified', 'refused', 'elsewhere', 'missing']);
  });

  it('a country without a noraebang chart follows the music chart of the country', async () => {
    const { s, admin } = await start(async () => SONGS, undefined, [video('jpofficial1', 'Singer A - Song A', { channelId: 'UCofficial01', channelTitle: 'Singer A', country: 'JP', variant: 'official' })]);
    await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: 'UCelsewhere01', country: 'JP' } });
    await s.ctx.karaokeChart.run();
    const queue = (await admin({ method: 'GET', url: '/api/admin/review/queue?country=JP' })).json() as { chart: { source: string } | null };
    expect(queue.chart).toMatchObject({ source: 'YouTube', songs: [{ rank: 1, title: 'Song A', artist: 'Singer A' }] });
  });
});

describe('noraebang chart in the app [F-M02-21]', () => {
  it('lists the chart with the videos that play here; missing songs are looked for once, not over and over', async () => {
    const { s, home, calls, clock } = await start(async () => SONGS);
    expect((await home()).chart).toBeNull();
    clock.now += 61_000;
    await s.ctx.karaokeChart.run();
    const { chart } = await home();
    expect(chart!.source).toBe('TJ');
    expect(chart!.songs.map((song) => [song.rank, song.title, song.video?.videoId ?? null])).toEqual([
      [1, '푸른 언덕(드라마OST)', 'chfirst0001'], [2, '느린 편지', 'chsecond001'], [3, '먼 바다', 'chelsewhere'], [4, '어디에도 없는 곡', null],
    ]);
    expect(calls.filter((endpoint) => endpoint === 'search.list')).toHaveLength(2);
    clock.now += 2 * HOUR;
    await s.ctx.karaokeChart.run();
    expect(calls.filter((endpoint) => endpoint === 'search.list')).toHaveLength(2);
    // Other countries keep their popular music.
    expect((await home('US')).chart).toBeNull();
  });

  it('a video kept from before that would not be taken today is not offered, and the song is looked for again', async () => {
    const { s, home, clock } = await start(async () => SONGS);
    await s.ctx.karaokeChart.run();
    await s.ctx.db.query("UPDATE karaoke_chart_finds SET video = jsonb_set(video, '{title}', to_jsonb($1::text)) WHERE video->>'videoId' = 'chelsewhere'", ['한솔비 - 먼 바다 [일반인 노래방 라이브]']);
    await s.ctx.karaokeChart.load();
    clock.now += 61_000;
    expect((await home()).chart!.songs[2]!.video).toBeNull();
    await s.ctx.karaokeChart.run();
    expect((await home()).chart!.songs[2]!.video?.videoId).toBe('chelsewhere');
  });

  it('a video that is refused here is not offered, nor one without the melody in its place: the ordinary one is looked for elsewhere [F-M14-15]', async () => {
    const { s, home, admin, clock, calls } = await start(async () => SONGS);
    await s.ctx.karaokeChart.run();
    await admin({ method: 'POST', url: '/api/admin/review/results', payload: { country: 'KR', results: [{ videoId: 'chfirst0001', verdict: 'refused' }] } });
    clock.now += 61_000;
    expect((await home()).chart!.songs[0]!.video).toBeNull();
    const searches = () => calls.filter((endpoint) => endpoint === 'search.list').length;
    const before = searches();
    clock.now += 3 * 86_400_000;
    await s.ctx.karaokeChart.run();
    expect(searches()).toBe(before + 1);
    expect((await home()).chart!.songs[0]!.video).toBeNull();
  });

  it('is read again every hour; a failed reading keeps the last chart, also after a restart; the operator can hide it', async () => {
    let reads = 0;
    let broken = false;
    const { s, home, queue, admin, clock } = await start(async () => {
      reads += 1;
      if (broken) throw new Error('down');
      return SONGS;
    });
    await s.ctx.karaokeChart.run();
    await s.ctx.karaokeChart.run();
    expect(reads).toBe(1);
    clock.now += CHART_EVERY_MS;
    broken = true;
    await s.ctx.karaokeChart.run();
    expect(reads).toBe(2);
    expect((await home()).chart!.songs).toHaveLength(4);
    expect((await queue()).chart!.failed).toBe(true);
    await s.ctx.karaokeChart.load();
    expect(s.ctx.karaokeChart.songs('KR')).toEqual(SONGS);

    await admin({ method: 'PUT', url: '/api/admin/settings/features', payload: { value: { karaokeChart: false } } });
    expect((await home()).chart).toBeNull();
    expect((await queue()).chart).not.toBeNull();
  });
});

describe('older chart songs of the registered channels [F-M14-14]', () => {
  const FILLER = Array.from({ length: 1100 }, (_, i) => video(`filler${String(i).padStart(5, '0')}`, `채움 노래 ${i} - 채움가수 (KY.1${i}) / 시험 노래방`));
  const OLDER = [
    ...FILLER,
    video('cholder0001', '먼 바다 - 한솔비 (KY.101) / 시험 노래방'),
    video('cholder0002', '[여자키] 먼 바다 - 한솔비 (KY.101) / 시험 노래방'),
    video('cholderxxx1', '먼 바다 - 다른가수 (KY.102) / 시험 노래방'),
  ];

  it('are found by the names of the channel\'s videos, without a search; nothing else joins the review', async () => {
    const { s, queue, home, calls } = await start(async () => SONGS.slice(0, 3), undefined, OLDER);
    const before = (await queue()).videos.length;
    await s.ctx.karaokeChart.run();
    const { videos, chart } = await queue();
    expect(chart!.songs.map((song) => song.state)).toEqual(['unverified', 'unverified', 'unverified']);
    expect(videos.filter((entry) => entry.chartRank === 3).map((entry) => entry.videoId)).toEqual(['cholder0001']);
    expect(videos).toHaveLength(before + 1);
    expect(calls).not.toContain('search.list');
    expect((await home()).chart!.songs[2]!.video?.videoId).toBe('cholder0001');
    expect(s.ctx.karaokeChart.waiting).toBe(false);
  });

  it('are read once, and again before 30 days are over; names of removed videos go', async () => {
    const { s, calls, clock } = await start(async () => SONGS.slice(0, 3), undefined, OLDER);
    await s.ctx.karaokeChart.run();
    const reads = () => calls.filter((endpoint) => endpoint === 'playlistItems.list(titles)').length;
    expect(reads()).toBe(2);
    clock.now += HOUR;
    await s.ctx.karaokeChart.run();
    expect(reads()).toBe(2);
    await s.ctx.db.query("INSERT INTO channel_titles (video_id, channel_id, title, title_key, read_at) VALUES ('goneoneone1', $1, 'x - y', 'x', $2)", [CHANNEL, new Date(clock.now)]);
    clock.now += 26 * 24 * HOUR;
    await s.ctx.karaokeChart.run();
    expect(reads()).toBe(4);
    expect(await s.ctx.db.query("SELECT 1 FROM channel_titles WHERE video_id = 'goneoneone1'")).toEqual([]);
  });

  it('searches wait until the names are read; a failed reading does not hold them up', async () => {
    const { s, calls, clock } = await start(async () => SONGS, undefined, OLDER);
    const { channelTitles } = s.ctx.search['deps'].provider;
    s.ctx.search['deps'].provider.channelTitles = async () => Promise.reject(new Error('down'));
    await s.ctx.karaokeChart.run();
    expect(calls.filter((endpoint) => endpoint === 'search.list')).toHaveLength(2);
    s.ctx.search['deps'].provider.channelTitles = channelTitles;
    clock.now += 7 * HOUR;
    await s.ctx.karaokeChart.run();
    expect((await s.ctx.karaokeChart.admin('KR'))!.songs.map((song) => song.state)).toEqual(['unverified', 'unverified', 'unverified', 'missing']);
  });

  it('without searches left the songs keep waiting', async () => {
    const { s, admin, calls } = await start(async () => SONGS, undefined, OLDER);
    const rules = await s.ctx.settings.get('search.rules');
    expect((await admin({ method: 'PUT', url: '/api/admin/settings/search.rules', payload: { value: { ...rules, dailyUnitBudget: 101 } } })).statusCode).toBe(200);
    await s.ctx.karaokeChart.run();
    expect(calls).not.toContain('search.list');
    expect(s.ctx.karaokeChart.waiting).toBe(true);
  });
});

describe("reading TJ's published chart [F-M02-21]", () => {
  const items = Array.from({ length: 12 }, (_, index) => ({ rank: String(12 - index), pro: index, indexTitle: `\u200b노래 ${12 - index}\u200b`, indexSong: '가수\u200b' }));

  it('reads rank, song and singer, in order and without the invisible characters', () => {
    const songs = parseTjChart({ resultCode: '99', resultData: { items } });
    expect(songs).toHaveLength(12);
    expect(songs[0]).toEqual({ rank: 1, title: '노래 1', artist: '가수' });
  });

  it('refuses anything that is not a chart', () => {
    for (const body of [null, {}, { resultCode: '98' }, { resultCode: '99', resultData: { items: items.slice(0, 3) } }]) expect(() => parseTjChart(body)).toThrow();
  });

  it('asks for yesterday and today of Korea', async () => {
    let sent = '';
    // 01:00 on 27 December in Seoul.
    await fetchTjChart(Date.parse('2026-12-26T16:00:00Z'), (async (_url: string, init: RequestInit) => {
      sent = String(init.body);
      return new Response(JSON.stringify({ resultCode: '99', resultData: { items } }));
    }) as unknown as typeof fetch);
    expect(sent).toContain('searchStartDate=2026-12-26&searchEndDate=2026-12-27');
  });
});
