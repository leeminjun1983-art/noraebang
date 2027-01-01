import { createFixtureProvider, type FixtureVideo } from '@gk/search/server';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from '../support/server';

let server: TestServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

const KY = { channelId: 'UCmakertest01', title: '금영 노래방 공식 유튜브 채널' };
const JW = { channelId: 'UCmakertest02', title: 'JWPlay 노래방' };
const TJ = { channelId: 'UCmakertest03', title: 'TJ노래방 공식 유튜브채널' };
const HOUR = 3_600_000;
const video = (videoId: string, title: string, from: { channelId: string; title: string }, extra: Partial<FixtureVideo> = {}): FixtureVideo => ({
  videoId, title, channelId: from.channelId, channelTitle: from.title, durationSec: 200, embeddable: true, blockedIn: null, allowedIn: null,
  viewCount: 10, live: false, searchText: '', country: 'KR', variant: 'special', ...extra,
});

async function start() {
  const videos = [
    video('kygil000001', '길 - god (KY.9246) / KY KARAOKE', KY, { embeddable: false }),
    video('jwgil000001', '[JW노래방] 길 / god(지오디) / JW Karaoke', JW),
    video('kylie000001', '거짓말 - god (KY.5990) / KY KARAOKE', KY, { embeddable: false }),
    video('tjonly00001', '[TJ노래방] 촛불하나 - god / TJ Karaoke', TJ),
  ];
  const calls: string[] = [];
  const clock = { now: Date.now() };
  server = await createTestServer({ app: { searchProvider: createFixtureProvider({ videos, onUsage: (endpoint) => calls.push(endpoint) }), now: () => clock.now, makerChannels: [KY, JW, TJ, { channelId: 'UCzv4mCu3YS_9WjAWSt9Xg9Q', title: 'ZZang KARAOKE' }] } });
  const s = server;
  const read = async () => {
    await s.ctx.videoLists.read();
    await s.ctx.songbook.refresh();
  };
  const get = async (path: string, params: Record<string, string>) => (await s.app.inject({ method: 'GET', url: `${path}?${new URLSearchParams(params).toString()}` })).json() as Record<string, unknown>;
  const songs = async (q: string, country = 'KR') => ((await get('/api/search/book', { q, country })).book as { singer: { songs: Array<{ title: string }> } | null } | null)?.singer?.songs.map((song) => song.title) ?? null;
  const videosOf = async (title: string, artist: string) => ((await get('/api/search/book/song', { title, artist, country: 'KR' })).videos as Array<{ videoId: string; artist: string }>).map((found) => found.videoId);
  return { videos, calls, clock, read, songs, videosOf };
}

describe('the songbook on the server (D-251) [F-M02-29]', () => {
  it('lists a singer’s songs without a search; a song gives the videos that play here', async () => {
    const { calls, read, songs, videosOf } = await start();
    expect(await songs('god')).toBeNull();
    await read();
    // TJ's videos are refused outside YouTube: its list makes no book.
    expect(await songs('지오디')).toEqual(['길', '거짓말']);
    expect(await videosOf('길', 'god')).toEqual(['jwgil000001']);
    expect(await videosOf('거짓말', 'god')).toEqual([]);
    expect(await videosOf('없는 노래', 'god')).toEqual([]);
    expect(calls).not.toContain('search.list');
    // Other countries keep their search, unless Hangul is typed.
    expect(await songs('god', 'US')).toBeNull();
    expect(await songs('지오디', 'US')).toEqual(['길', '거짓말']);
  });

  it('takes KY’s video first, then JW’s, then any other maker’s (D-255)', async () => {
    const { videos, read, videosOf } = await start();
    const ZZANG = { channelId: 'UCzv4mCu3YS_9WjAWSt9Xg9Q', title: 'ZZang KARAOKE' };
    videos.push(video('ajwpopo0001', '[JW노래방] 보통날 / god / JW Karaoke', JW), video('aazzang0001', 'god - 보통날 (Karaoke Version)', ZZANG), video('zzkypopo001', '보통날 - god (KY.9500) / KY KARAOKE', KY), video('aakychor001', '[코러스] 보통날 - god (KY.79500) / KY KARAOKE', KY));
    await read();
    const { videoLists } = server!.ctx;
    const song = { title: '보통날', artist: 'god' };
    const order = async () => ((await videoLists.karaokeOf(song)) as Array<{ videoId: string }>).map((found) => found.videoId);
    expect(await videosOf('보통날', 'god')).toEqual(['zzkypopo001', 'ajwpopo0001', 'aazzang0001']);
    expect(await order()).toEqual(['zzkypopo001', 'ajwpopo0001', 'aazzang0001']);
    videos.find((entry) => entry.videoId === 'zzkypopo001')!.embeddable = false;
    expect(await order()).toEqual(['ajwpopo0001', 'aazzang0001']);
  });

  it('orders a singer’s songs by how often their videos were watched, read without a search and kept for weeks', async () => {
    const { videos, calls, clock, read, songs } = await start();
    videos[2]!.viewCount = 5_000;
    await read();
    expect(await songs('지오디')).toEqual(['길', '거짓말']);
    await server!.ctx.songbook.readViews();
    await server!.ctx.songbook.refresh();
    expect(server!.ctx.songbook.state).toMatchObject({ viewsKnown: 3, videos: 3, byViews: true });
    expect(await songs('지오디')).toEqual(['거짓말', '길']);
    const asked = calls.length;
    await server!.ctx.songbook.readViews();
    expect(calls).toHaveLength(asked);
    clock.now += 26 * 24 * HOUR;
    await server!.ctx.songbook.readViews();
    expect(calls.length).toBeGreaterThan(asked);
    expect(calls).not.toContain('search.list');
  });

  it('leaves the views for later when the day’s look-ups run short', async () => {
    const { read, songs } = await start();
    await read();
    const { settings, songbook } = server!.ctx;
    await settings.set('search.rules', { ...(await settings.get('search.rules')), dailyUnitBudget: 1 }, 'test');
    await songbook.readViews();
    await songbook.refresh();
    expect(songbook.state).toMatchObject({ viewsKnown: 0, videos: 3, byViews: false });
    expect(await songs('지오디')).toEqual(['길', '거짓말']);
  });

  it('a song uploaded later is in the book the same day, also when more came than one page of names holds', async () => {
    const { videos, clock, read, songs } = await start();
    await read();
    videos.unshift(...Array.from({ length: 120 }, (_, i) => video(`kynew${String(i).padStart(6, '0')}`, `새 노래 ${i} - god (KY.9${1000 + i}) / KY KARAOKE`, KY)));
    await read();
    expect(await songs('god')).toHaveLength(2);
    clock.now += 7 * HOUR;
    await read();
    expect(await songs('god')).toHaveLength(122);
  });
});
