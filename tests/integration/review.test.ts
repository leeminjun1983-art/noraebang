import { createFixtureProvider, type FixtureVideo } from '@gk/search/server';
import type { Video } from '@gk/shared-types';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReviewDashboard } from '../../apps/server/src/services/review';
import type { InjectOptions } from '../../apps/server/src/app';
import { createTestServer, type TestServer } from '../support/server';

/**
 * Review engine: registered channels, daily reading of new uploads, what YouTube says per
 * country, what playback showed per country, removed videos. Runs on a sample catalog the test
 * can change ("upload" / "delete"). Real playback can only be seen in a real player.
 */
let server: TestServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

const DAY = 86_400_000;
const CHANNEL = 'UCreviewtest01';
const song = (videoId: string, title: string, extra: Partial<FixtureVideo> = {}): FixtureVideo => ({
  videoId,
  title,
  channelId: CHANNEL,
  channelTitle: 'Review Karaoke [sample]',
  durationSec: 200,
  embeddable: true,
  blockedIn: null,
  allowedIn: null,
  viewCount: 1000,
  live: false,
  searchText: 'review engine song',
  country: 'KR',
  variant: 'special',
  ...extra,
});

function catalog(): FixtureVideo[] {
  return [
    song('rvsong00001', 'Review Engine Song One (Karaoke)'),
    song('rvsong00002', 'Review Engine Song Two (Karaoke)'),
    song('rvsong00003', 'Review Engine Song Three (Karaoke)', { embeddable: false }),
    song('rvsong00004', 'Review Engine Song Four (Karaoke)', { blockedIn: ['KR'] }),
    song('rvsong00005', 'Review Engine Song Five (Karaoke)', { allowedIn: ['JP'] }),
  ];
}

async function start(videos: FixtureVideo[], clock: { now: number }) {
  const calls: string[] = [];
  const provider = createFixtureProvider({ videos, onUsage: (endpoint) => calls.push(endpoint) });
  server = await createTestServer({ app: { searchProvider: provider, now: () => clock.now } });
  const s = server;
  // The tests move the clock by days: the admin session is renewed when it has expired.
  const admin = async (request: InjectOptions) => {
    const answer = await (await s.admin())(request);
    return answer.statusCode === 401 ? (await s.admin({ fresh: true }))(request) : answer;
  };
  const dashboard = async () => (await admin({ method: 'GET', url: '/api/admin/review' })).json() as ReviewDashboard;
  const queue = async (country: string) => ((await admin({ method: 'GET', url: `/api/admin/review/queue?country=${country}` })).json() as { total: number; videos: Array<{ videoId: string; isNew: boolean; version: string }> });
  return { server, admin, dashboard, queue, calls };
}

describe('review engine [F-M14-12]', () => {
  it('needs the admin login', async () => {
    server = await createTestServer();
    for (const url of ['/api/admin/review', '/api/admin/review/queue?country=KR']) expect((await server.app.inject({ method: 'GET', url })).statusCode).toBe(401);
    expect((await server.app.inject({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } })).statusCode).toBe(401);
  });

  it('registers a channel for a country, lists its videos and applies what YouTube says for that country', async () => {
    const clock = { now: Date.parse('2026-12-14T00:00:00Z') };
    const { admin, dashboard, queue } = await start(catalog(), clock);
    const added = await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'kr' } });
    expect(added.statusCode, added.body).toBe(200);
    expect(added.json()).toMatchObject({ channel: { channelId: CHANNEL, title: 'Review Karaoke [sample]', country: 'KR' } });

    const view = await dashboard();
    // Not embeddable, blocked in Korea, only allowed in Japan: refused for Korea without playing anything.
    expect(view.countries).toEqual([{ country: 'KR', channels: 1, total: 5, verified: 0, unverified: 2, refused: 3, newToday: 0, songs: 5, noStandard: 0, standardUnverified: 2 }]);
    expect(view.channels[0]).toMatchObject({ channelId: CHANNEL, country: 'KR', total: 5, unverified: 2, refused: 3, gone: 0, notSongs: 0, warning: true, lastError: '' });
    expect(view.totals).toMatchObject({ total: 5, unverified: 2 });
    expect((await queue('KR')).videos.map((video) => video.videoId)).toEqual(['rvsong00001', 'rvsong00002']);
    expect((await queue('JP')).total).toBe(0); // the channel is registered for Korea

    // A channel can be named by one of its videos; unknown channels and bad input are refused.
    expect((await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { video: 'rvsong00001', country: 'KR' } })).statusCode).toBe(200);
    expect((await dashboard()).channels).toHaveLength(1);
    expect((await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: 'UCdoesnotexist', country: 'KR' } })).statusCode).toBe(404);
    expect((await dashboard()).channels).toHaveLength(1);
    expect((await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL } })).statusCode).toBe(400);
    expect((await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, video: 'rvsong00001', country: 'KR' } })).statusCode).toBe(400);
  });

  it('finds new uploads at the daily run, not before, and counts them as new for a day', async () => {
    const clock = { now: Date.parse('2026-12-14T00:00:00Z') };
    const videos = catalog();
    const { admin, dashboard, queue, calls, server: s } = await start(videos, clock);
    await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });
    await s.ctx.review.run(); // the back catalog is read by the first run after registering

    videos.unshift(song('rvsong00006', 'Review Engine Song Six (Karaoke)'));
    calls.length = 0;
    clock.now += 2 * 3_600_000;
    expect(await s.ctx.review.run()).toEqual({ channels: 0, newVideos: 0 }); // read two hours ago: not due
    expect(calls).toEqual([]);

    clock.now += DAY;
    expect(await s.ctx.review.run()).toEqual({ channels: 1, newVideos: 1 });
    expect(calls.filter((endpoint) => endpoint === 'playlistItems.list')).toHaveLength(1);
    expect((await dashboard()).countries[0]).toMatchObject({ total: 6, unverified: 3, newToday: 1 });
    // New uploads come first in the queue.
    expect((await queue('KR')).videos[0]).toEqual(expect.objectContaining({ videoId: 'rvsong00006', isNew: true }));

    clock.now += DAY + 3_600_000;
    await s.ctx.review.run();
    expect((await dashboard()).countries[0]).toMatchObject({ total: 6, newToday: 0 });

    // The operator can start a run at once.
    videos.unshift(song('rvsong00007', 'Review Engine Song Seven (Karaoke)'));
    const forced = await admin({ method: 'POST', url: '/api/admin/review/run' });
    expect(forced.json()).toMatchObject({ channels: 1, newVideos: 1 });
  });

  it('visitors whose players played the video verify it for that country only; one word is not a fact, two visitors are', async () => {
    const clock = { now: Date.parse('2026-12-14T00:00:00Z') };
    const { admin, dashboard, server: s } = await start(catalog(), clock);
    await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });
    const report = (payload: Record<string, unknown>, from: string) => s.app.inject({ method: 'POST', url: '/api/playback', payload, remoteAddress: from });

    await report({ videoId: 'rvsong00001', country: 'JP', outcome: 'ok' }, '10.0.0.1');
    expect((await dashboard()).countries[0]).toMatchObject({ verified: 0, unverified: 2 }); // played in Japan: says nothing about Korea
    // One "played" can be sent by anyone, even without a browser (D-089): it ranks the video but verifies nothing.
    await report({ videoId: 'rvsong00001', country: 'KR', outcome: 'ok' }, '10.0.0.1');
    await report({ videoId: 'rvsong00001', country: 'KR', outcome: 'ok' }, '10.0.0.1');
    expect((await dashboard()).countries[0]).toMatchObject({ verified: 0, unverified: 2, refused: 3 });
    await report({ videoId: 'rvsong00001', country: 'KR', outcome: 'ok' }, '10.0.0.2');
    expect((await dashboard()).countries[0]).toMatchObject({ verified: 1, unverified: 1, refused: 3 });

    await report({ videoId: 'rvsong00002', country: 'KR', outcome: 'blocked', code: 'PLAYER_EMBED_BLOCKED' }, '10.0.0.1');
    expect((await dashboard()).countries[0]).toMatchObject({ verified: 1, unverified: 1, refused: 3 });
    await report({ videoId: 'rvsong00002', country: 'KR', outcome: 'blocked', code: 'PLAYER_EMBED_BLOCKED' }, '10.0.0.2');
    expect((await dashboard()).countries[0]).toMatchObject({ verified: 1, unverified: 0, refused: 4 });

    // A report about a video of no registered channel changes nothing here.
    await report({ videoId: 'zzzzzzzzzzz', country: 'KR', outcome: 'ok' }, '10.0.0.1');
    expect((await dashboard()).totals.total).toBe(5);
  });

  it('the operator\'s own device verifies or refuses at once, and the search lists verified videos first', async () => {
    const clock = { now: Date.parse('2026-12-14T00:00:00Z') };
    const { admin, dashboard, queue, server: s } = await start(catalog(), clock);
    await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });
    const titles = async () => {
      const response = await s.app.inject({ method: 'GET', url: `/api/search?q=${encodeURIComponent('review engine song')}&country=KR` });
      return (response.json() as { results: Video[] }).results.map((video) => [video.videoId, video.playback ?? null]);
    };
    expect(await titles()).toEqual([['rvsong00001', null], ['rvsong00002', null]]);

    const stored = await admin({ method: 'POST', url: '/api/admin/review/results', payload: { country: 'KR', results: [{ videoId: 'rvsong00002', verdict: 'verified' }, { videoId: 'rvsong00001', verdict: 'refused', code: 'PLAYER_EMBED_BLOCKED' }, { videoId: 'zzzzzzzzzzz', verdict: 'verified' }] } });
    expect(stored.json()).toMatchObject({ ok: true, stored: 2, pace: { dailyMax: 5000, gapSeconds: 2, doneToday: 2, remaining: 4998 } });
    expect((await dashboard()).countries[0]).toMatchObject({ verified: 1, unverified: 0, refused: 4 });
    expect((await queue('KR')).total).toBe(0);
    expect(await titles()).toEqual([['rvsong00002', 'ok'], ['rvsong00001', 'blocked']]);

    // Playback reports are forgotten after 30 days; the review result of a registered channel stays.
    clock.now += 40 * DAY;
    await s.ctx.playback.prune();
    expect(await titles()).toEqual([['rvsong00002', 'ok'], ['rvsong00001', 'blocked']]);

    expect((await admin({ method: 'POST', url: '/api/admin/review/results', payload: { country: 'KR', results: [] } })).statusCode).toBe(400);
    expect((await admin({ method: 'POST', url: '/api/admin/review/results', payload: { country: 'KR', results: [{ videoId: 'rvsong00001', verdict: 'maybe' }] } })).statusCode).toBe(400);
  });

  it('drops videos that were removed, keeps everything across a restart, and removes a channel with its videos', async () => {
    const clock = { now: Date.parse('2026-12-14T00:00:00Z') };
    const videos = catalog();
    const first = await start(videos, clock);
    await first.admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });
    await first.admin({ method: 'POST', url: '/api/admin/review/results', payload: { country: 'KR', results: [{ videoId: 'rvsong00001', verdict: 'verified' }] } });

    // The owner deletes a video: the next daily run no longer finds it.
    videos.splice(videos.findIndex((video) => video.videoId === 'rvsong00002'), 1);
    clock.now += DAY + 3_600_000;
    await first.server.ctx.review.run();
    expect((await first.dashboard()).channels[0]).toMatchObject({ total: 4, verified: 1, unverified: 0, refused: 3, gone: 1 });

    // Restart on the same database.
    const db = first.server.db;
    await first.server.app.close();
    server = await createTestServer({ db, app: { searchProvider: createFixtureProvider({ videos }), now: () => clock.now } });
    const admin = await server.admin({ fresh: true });
    const view = (await admin({ method: 'GET', url: '/api/admin/review' })).json() as ReviewDashboard;
    expect(view.channels[0]).toMatchObject({ channelId: CHANNEL, total: 4, verified: 1, gone: 1 });

    expect((await admin({ method: 'DELETE', url: `/api/admin/review/channels/${CHANNEL}` })).statusCode).toBe(200);
    expect((await admin({ method: 'DELETE', url: `/api/admin/review/channels/${CHANNEL}` })).statusCode).toBe(404);
    const empty = (await admin({ method: 'GET', url: '/api/admin/review' })).json() as ReviewDashboard;
    expect(empty).toMatchObject({ channels: [], countries: [], totals: { total: 0 } });
    expect(await db.query('SELECT count(*)::int AS n FROM review_videos')).toEqual([{ n: 0 }]);
    expect(await db.query('SELECT count(*)::int AS n FROM review_results')).toEqual([{ n: 0 }]);
  });

  it('stops reading when the daily budget is used up and says so on the channel', async () => {
    const clock = { now: Date.parse('2026-12-14T00:00:00Z') };
    const { admin, dashboard, server: s } = await start(catalog(), clock);
    await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });
    const rules = (await admin({ method: 'GET', url: '/api/admin/settings/search.rules' })).json() as { value: Record<string, unknown> };
    expect((await admin({ method: 'PUT', url: '/api/admin/settings/search.rules', payload: { value: { ...rules.value, dailyUnitBudget: 0 } } })).statusCode).toBe(200);
    clock.now += DAY + 3_600_000;
    await s.ctx.review.run();
    expect((await dashboard()).channels[0]).toMatchObject({ lastError: 'budget', total: 5 });
  });

  const many = (count: number) => Array.from({ length: count }, (_, index) => song(`rvbulk${String(index).padStart(5, '0')}`, `Bulk Review Song ${index} (Karaoke)`));

  it('lists the newest 200 videos at once and the back catalog at the next run; uploads in between still count as new [F-M14-13]', async () => {
    const clock = { now: Date.parse('2026-12-14T00:00:00Z') };
    const videos = many(260);
    const { admin, dashboard, queue, server: s } = await start(videos, clock);
    await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });
    expect((await dashboard()).channels[0]).toMatchObject({ total: 200, backlogPending: true });

    videos.unshift(song('rvnewupload', 'Uploaded After Registering (Karaoke)'));
    clock.now += 3_600_000;
    expect(await s.ctx.review.run()).toEqual({ channels: 0, newVideos: 1 });
    expect((await dashboard()).channels[0]).toMatchObject({ total: 261, newToday: 1, backlogPending: false });
    // Old stock is not "new"; the queue is read in pages.
    const first = await queue('KR');
    expect(first.total).toBe(261);
    expect(first.videos.filter((video) => video.isNew).map((video) => video.videoId)).toEqual(['rvnewupload']);
    const page = (await admin({ method: 'GET', url: '/api/admin/review/queue?country=KR&limit=100&offset=200' })).json() as { videos: unknown[] };
    expect(page.videos).toHaveLength(61);

    // The back catalog is read once.
    clock.now += 3_600_000;
    expect(await s.ctx.review.run()).toEqual({ channels: 0, newVideos: 0 });
  });

  it('once every listed video is reviewed, the next 5,000 older ones are listed — none twice — until the channel ends [F-M14-13]', async () => {
    const clock = { now: Date.parse('2026-12-14T00:00:00Z') };
    const videos = many(10_300);
    const { admin, dashboard, queue, server: s } = await start(videos, clock);
    expect((await admin({ method: 'PUT', url: '/api/admin/settings/review.config', payload: { value: { dailyMax: 10_000, gapSeconds: 2 } } })).statusCode).toBe(200);
    await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });
    clock.now += 3_600_000;
    await s.ctx.review.run();
    expect((await dashboard()).channels[0]).toMatchObject({ total: 5000, listed: 5000, end: false, backlogPending: false });

    const verify = async (ids: string[]) => {
      for (let i = 0; i < ids.length; i += 200) {
        const answer = await admin({ method: 'POST', url: '/api/admin/review/results', payload: { country: 'KR', results: ids.slice(i, i + 200).map((videoId) => ({ videoId, verdict: 'verified' })) } });
        expect(answer.statusCode, answer.body).toBe(200);
      }
    };
    const nextChunk = async (skipped = 0) => (await admin({ method: 'POST', url: '/api/admin/review/next-chunk', payload: { country: 'KR', skipped } })).json() as { added: number; state: string };

    // Not before the listed ones are reviewed.
    expect(await nextChunk()).toEqual({ ok: true, added: 0, state: 'waiting' });
    await verify(videos.slice(0, 5000).map((video) => video.videoId));
    clock.now += 3_600_000;
    // The hourly run lists the next part by itself.
    await s.ctx.review.run();
    let view = await dashboard();
    expect(view.channels[0]).toMatchObject({ total: 10_000, listed: 10_000, end: false, verified: 5000, unverified: 5000 });
    // Only the new part waits for review: nothing reviewed comes back, nothing is listed twice.
    const open = await queue('KR');
    expect(open.total).toBe(5000);
    expect(open.videos.every((video) => Number(video.videoId.slice(6)) >= 5000)).toBe(true);
    expect(open.videos.some((video) => video.isNew)).toBe(false);

    // The operator's device could not judge 3 videos: asked for, the next part comes anyway.
    await verify(videos.slice(5000, 9997).map((video) => video.videoId));
    expect(await nextChunk(2)).toEqual({ ok: true, added: 0, state: 'waiting' });
    expect(await nextChunk(3)).toEqual({ ok: true, added: 300, state: 'added' });
    view = await dashboard();
    expect(view.channels[0]).toMatchObject({ total: 10_300, end: true, unverified: 303 });
    expect(new Set((await s.ctx.review.catalog('Bulk Review Song', 20_000)).map((video) => video.videoId)).size).toBe(10_300);

    // The end of the channel is kept across a restart: nothing more is asked for.
    await s.ctx.review.load();
    expect((await dashboard()).channels[0]).toMatchObject({ end: true });
    await verify(videos.slice(9997).map((video) => video.videoId));
    expect(await nextChunk()).toEqual({ ok: true, added: 0, state: 'end' });
  }, 120_000);

  it('takes no more operator results than the daily maximum of the settings [F-M14-13]', async () => {
    const clock = { now: Date.parse('2026-12-14T00:00:00Z') };
    const videos = many(120);
    const { admin, dashboard } = await start(videos, clock);
    await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });
    expect((await admin({ method: 'PUT', url: '/api/admin/settings/review.config', payload: { value: { dailyMax: 100, gapSeconds: 5 } } })).statusCode).toBe(200);
    for (const value of [{ dailyMax: 99 }, { dailyMax: 10_001 }, { gapSeconds: 0 }, { gapSeconds: 31 }]) {
      expect((await admin({ method: 'PUT', url: '/api/admin/settings/review.config', payload: { value } })).statusCode, JSON.stringify(value)).toBe(400);
    }
    expect((await dashboard()).pace).toEqual({ dailyMax: 100, gapSeconds: 5, doneToday: 0, remaining: 100, resumeAt: null });

    const send = async (from: number, to: number) =>
      (await admin({ method: 'POST', url: '/api/admin/review/results', payload: { country: 'KR', results: videos.slice(from, to).map((video) => ({ videoId: video.videoId, verdict: 'verified' })) } })).json() as { stored: number; pace: { remaining: number } };
    expect(await send(0, 90)).toMatchObject({ stored: 90, pace: { remaining: 10 } });
    expect(await send(90, 120)).toMatchObject({ stored: 10, pace: { remaining: 0 } });
    // The page waits and goes on by itself: a place opens when the oldest results are a day old.
    expect((await dashboard()).pace.resumeAt).toBe(clock.now + DAY);
    expect(await send(100, 120)).toMatchObject({ stored: 0, pace: { remaining: 0 } });
    expect((await dashboard()).countries[0]).toMatchObject({ verified: 100, unverified: 20 });

    clock.now += DAY + 60_000;
    expect(await send(100, 120)).toMatchObject({ stored: 20, pace: { remaining: 80 } });
  });

  it('answers a search from the reviewed lists while the provider cannot be asked; unrefreshed titles go after 30 days, results stay [F-M02-16]', async () => {
    const clock = { now: Date.parse('2026-12-14T00:00:00Z') };
    const { admin, dashboard, server: s } = await start(catalog(), clock);
    await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });
    await s.ctx.review.run();
    await admin({ method: 'POST', url: '/api/admin/review/results', payload: { country: 'KR', results: [{ videoId: 'rvsong00002', verdict: 'verified' }] } });
    const find = (q: string) => s.app.inject({ method: 'GET', url: `/api/search?q=${encodeURIComponent(q)}&country=KR` });

    const rules = (await admin({ method: 'GET', url: '/api/admin/settings/search.rules' })).json() as { value: Record<string, unknown> };
    expect((await admin({ method: 'PUT', url: '/api/admin/settings/search.rules', payload: { value: { ...rules.value, dailyUnitBudget: 0, cacheTtlHours: 0 } } })).statusCode).toBe(200);

    // Quota used up: the answer comes from the reviewed lists, marked as partial, verified first.
    const answer = await find('song two');
    expect(answer.statusCode, answer.body).toBe(200);
    const body = answer.json() as { partial: boolean; results: Video[] };
    expect(body.partial).toBe(true);
    expect(body.results.map((video) => [video.videoId, video.playback ?? null])).toEqual([['rvsong00002', 'ok']]);
    // Videos YouTube does not allow in this country (not embeddable, blocked, other countries only) are left out.
    const all = (await find('review engine song')).json() as { results: Video[] };
    expect(all.results.map((video) => video.videoId).sort()).toEqual(['rvsong00001', 'rvsong00002']);
    // Nothing matches: the real reason is reported.
    const none = await find('no such title anywhere');
    expect(none.statusCode).toBe(503);
    expect((none.json() as { error: { code: string } }).error.code).toBe('SEARCH_QUOTA_EXCEEDED');

    // 31 days without a refresh: the titles are deleted, the review result is kept.
    clock.now += 31 * DAY;
    await s.ctx.review.run();
    expect((await find('song two')).statusCode).toBe(503);
    expect((await dashboard()).countries[0]).toMatchObject({ total: 5, verified: 1 });
    const kept = (await s.ctx.db.query<{ title: string }>("SELECT title FROM review_videos WHERE video_id = 'rvsong00002'"))[0];
    expect(kept?.title).toBe('');

    // The provider answers again: the titles come back with the next look-up.
    expect((await admin({ method: 'PUT', url: '/api/admin/settings/search.rules', payload: { value: { ...rules.value, dailyUnitBudget: 9000, cacheTtlHours: 0 } } })).statusCode).toBe(200);
    await s.ctx.review.run();
    const back = (await s.ctx.db.query<{ title: string }>("SELECT title FROM review_videos WHERE video_id = 'rvsong00002'"))[0];
    expect(back?.title).toBe('Review Engine Song Two (Karaoke)');
  });

  it('reviews the standard versions first, leaves announcements out, counts songs, and lists what searches turn up [F-M14-13] [F-M02-17]', async () => {
    const clock = { now: Date.parse('2026-12-14T00:00:00Z') };
    const ky = (videoId: string, title: string, extra: Partial<FixtureVideo> = {}) => song(videoId, title, { searchText: `${title} night letter`, ...extra });
    const videos = [
      ky('kypromo0001', '금영노래방 챌린지 : 참여방법 안내'),
      ky('kynomel0001', '[멜로디제거] 밤 편지 - 아이유(Through the Night - IU) (KY.87001) / KY Karaoke'),
      ky('kynomel0002', '[멜로디제거] 재회 - 어반자카파 (KY.87445) / KY KARAOKE'),
      ky('kychorus001', '[코러스] 밤 편지 - 아이유(Through the Night - IU) (KY.49492) / KY Karaoke'),
      ky('kystand0001', '밤 편지 - 아이유(Through the Night - IU) (KY.49492) / KY Karaoke'),
    ];
    const { admin, dashboard, queue, server: s } = await start(videos, clock);
    await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });

    // The announcement is not a song; 2 songs in 4 videos; "재회" has no standard version listed.
    let channel = (await dashboard()).channels[0]!;
    expect(channel).toMatchObject({ total: 4, songs: 2, noStandard: 1, standardUnverified: 1, notSongs: 1 });
    // The standard version comes first in the queue, then the other versions.
    const first = await queue('KR');
    expect(first.videos.map((video) => [video.videoId, video.version])).toEqual([
      ['kystand0001', 'standard'],
      ['kynomel0001', 'no_melody'],
      ['kynomel0002', 'no_melody'],
      ['kychorus001', 'chorus'],
    ]);

    // An older standard version, beyond what was read, turns up in a visitor's search: it is listed.
    videos.push(ky('kystand0002', '재회 - 어반자카파 (KY.12345) / KY KARAOKE'));
    const found = await s.app.inject({ method: 'GET', url: `/api/search?q=${encodeURIComponent('재회 어반자카파')}&country=KR` });
    expect(found.statusCode, found.body).toBe(200);
    await s.ctx.review.run({ force: true }); // waits for the writes in line before it
    channel = (await dashboard()).channels[0]!;
    expect(channel).toMatchObject({ total: 5, songs: 2, noStandard: 0, standardUnverified: 2, newToday: 0 });

    // The search shows one card per song: the standard version, the others on the card.
    const answer = (await s.app.inject({ method: 'GET', url: `/api/search?q=${encodeURIComponent('밤 편지 아이유')}&country=KR` })).json() as { results: Video[] };
    const card = answer.results.find((video) => video.versions?.length);
    expect(card).toMatchObject({ videoId: 'kystand0001', songTitle: '밤 편지', artist: '아이유' });
    expect(card!.versions!.map((entry) => entry.version)).toEqual(['standard', 'no_melody', 'chorus']);
    expect(answer.results.filter((video) => ['kynomel0001', 'kychorus001'].includes(video.videoId))).toEqual([]);

    // The standard version refused here: the card shows the next version, the refused one stays visible on it.
    await admin({ method: 'POST', url: '/api/admin/review/results', payload: { country: 'KR', results: [{ videoId: 'kystand0001', verdict: 'refused' }, { videoId: 'kynomel0001', verdict: 'verified' }] } });
    const after = (await s.app.inject({ method: 'GET', url: `/api/search?q=${encodeURIComponent('밤 편지 아이유')}&country=KR` })).json() as { results: Video[] };
    const switched = after.results.find((video) => video.versions?.length);
    expect(switched).toMatchObject({ videoId: 'kynomel0001', version: 'no_melody', playback: 'ok' });
    expect(switched!.versions!.find((entry) => entry.version === 'standard')).toMatchObject({ videoId: 'kystand0001', playback: 'blocked' });
  });

  it('[F-M02-22] what a channel posts beside its songs is not offered to visitors, and leaves the dance list by itself', async () => {
    const clock = { now: Date.parse('2026-12-27T00:00:00Z') };
    const ky = (videoId: string, title: string, extra: Partial<FixtureVideo> = {}) => song(videoId, title, { searchText: `${title} moon`, ...extra });
    const elsewhere = { channelId: 'UCplainkar001', channelTitle: 'Plain Karaoke' };
    const videos = [
      ky('kysong00001', '채로 - DK(디셈버) (KY.52094) / KY KARAOKE'),
      ky('kysong00002', '달빛 - 가수 (KY.52095) / KY KARAOKE'),
      ky('kysong00003', '별빛 - 가수 (KY.52096) / KY KARAOKE'),
      ky('kysong00004', '[SEMI LIVE] 햇빛 - 가수 (KY.52097) / KY KARAOKE'),
      ky('kynotice001', '🤍금영노래방 챌린지 : DK를 이겨라🤍', { durationSec: 440 }),
      ky('kynotice002', 'DK랑 노래방 갈 사람🤟'),
      ky('kynonum0001', '꽃길 - 가수 / KY KARAOKE'),
      // A channel that does not number its songs: only the titles tell.
      ky('plnotice001', '[노래방 이벤트] 당첨자 발표', elsewhere),
      ky('plshort0001', '달빛 - 가수 노래방 #shorts', { ...elsewhere, durationSec: 59 }),
      ky('plsong00001', '이벤트 - 가수 노래방', elsewhere),
      ky('plsong00002', '동요 - 가수 노래방', { ...elsewhere, durationSec: 60 }),
    ];
    const { admin, dashboard, queue, server: s } = await start(videos, clock);
    for (const channel of [CHANNEL, elsewhere.channelId]) expect((await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel, country: 'KR' } })).statusCode).toBe(200);
    expect((await queue('KR')).videos.map((video) => video.videoId).sort()).toEqual(['kysong00001', 'kysong00002', 'kysong00003', 'kysong00004', 'plsong00001', 'plsong00002']);
    expect((await dashboard()).channels.map((channel) => channel.notSongs).sort()).toEqual([2, 3]);

    const found = ((await s.app.inject({ method: 'GET', url: '/api/search?q=moon&country=KR' })).json() as { results: Video[] }).results.map((video) => video.videoId);
    expect(found).toEqual(expect.arrayContaining(['kysong00001', 'kysong00004', 'plsong00001', 'plsong00002']));
    for (const id of ['kynotice001', 'kynotice002', 'plnotice001']) expect(found).not.toContain(id);

    // On the dance list from before, and on the work list.
    const list = async () => (await s.db.query<{ id: string }>('SELECT song_video_id AS id FROM dance_find_songs WHERE NOT hidden ORDER BY 1')).map((row) => row.id);
    for (const video of videos) await s.db.query('INSERT INTO dance_find_songs (song_video_id, title, channel_id, channel_title, duration_sec) VALUES ($1, $2, $3, $4, $5)', [video.videoId, video.title, video.channelId, video.channelTitle, video.durationSec]);
    for (const [id, priority] of [['kynotice001', 1], ['kynotice002', 1], ['kynonum0001', 1], ['kysong00001', 3]] as const) await s.db.query("INSERT INTO song_work (song_video_id, name, source_video_id, priority, status, reason, added_at, updated_at) VALUES ($1, '', '', $2, 'waiting', '', now(), now())", [id, priority]);
    expect(await s.ctx.danceFinds.dropNotices()).toBe(3);
    // What the operator put in as "song - singer" stays, though its number is missing.
    expect(await list()).toEqual(['kynonum0001', 'kysong00001', 'kysong00002', 'kysong00003', 'kysong00004', 'plshort0001', 'plsong00001', 'plsong00002']);
    expect((await s.ctx.songWork.board()).items.map((item) => item.songVideoId).sort()).toEqual(['kynonum0001', 'kysong00001']);
    expect(await s.ctx.danceFinds.dropNotices()).toBe(0);
    // The automatic ways do not bring one back.
    expect((await s.ctx.learned.songsForDance('DK - 금영노래방 챌린지')).flatMap((match) => match.videos.map((video) => video.videoId))).not.toContain('kynotice001');
  });

  it('a search for a singer alone also lists the reviewed karaoke songs of that singer, at no extra quota [F-M02-19]', async () => {
    const clock = { now: Date.parse('2026-12-16T00:00:00Z') };
    const reviewed = [
      song('rvsinger001', 'Paper Lantern - Moonlit Singer (KY.11111) / KY Karaoke', { searchText: '' }),
      song('rvsinger002', '[멜로디제거] Paper Lantern - Moonlit Singer (KY.11111) / KY Karaoke', { searchText: '' }),
      song('rvsinger003', 'Glass River - Moonlit Singer (KY.22222) / KY Karaoke', { searchText: '' }),
      song('rvsinger004', 'Slow Tide - Other Singer (KY.33333) / KY Karaoke', { searchText: '' }),
      // An announcement of the channel (no catalogue number) that names the singer.
      song('rvsinger005', '[속보] Review Karaoke ON (feat. Moonlit Singer)', { searchText: '' }),
    ];
    const news = (videoId: string, title: string): FixtureVideo => ({ ...song(videoId, title), channelId: 'UCnewsdesk001', channelTitle: 'News Desk', searchText: 'moonlit singer', variant: 'other' });
    const other = [news('rvnews00001', 'Moonlit Singer wedding guest look goes viral'), news('rvnews00002', 'Moonlit Singer today: the week in pictures')];
    // YouTube, as with real singers, answers with videos about the singer and none of the reviewed karaoke ones.
    const fixture = createFixtureProvider({ videos: [...reviewed, ...other] });
    const provider = { ...fixture, search: async (params: Parameters<typeof fixture.search>[0]) => {
      const answer = await fixture.search(params);
      return { ...answer, videos: answer.videos.filter((video) => video.channelId !== CHANNEL) };
    } };
    server = await createTestServer({ app: { searchProvider: provider, now: () => clock.now } });
    const s = server;
    const admin = await s.admin();
    await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });
    await s.ctx.review.run();
    await admin({ method: 'POST', url: '/api/admin/review/results', payload: { country: 'KR', results: [{ videoId: 'rvsinger001', verdict: 'verified' }] } });
    const find = async (q: string) => {
      const answer = await s.app.inject({ method: 'GET', url: `/api/search?q=${encodeURIComponent(q)}&country=KR` });
      expect(answer.statusCode, answer.body).toBe(200);
      return answer.json() as { partial: boolean; results: Video[] };
    };

    const found = await find('moonlit singer');
    expect(found.partial).toBe(false);
    const ids = found.results.map((video) => video.videoId);
    // The singer's karaoke songs come before the videos about the singer; the verified one first, with its other version on the card.
    expect(ids.slice(0, 2)).toEqual(['rvsinger001', 'rvsinger003']);
    expect(found.results[0]!.versions?.map((entry) => entry.videoId)).toEqual(['rvsinger001', 'rvsinger002']);
    expect(ids).toEqual(expect.arrayContaining(['rvnews00001', 'rvnews00002']));
    expect(ids.indexOf('rvnews00001')).toBeGreaterThan(1);
    expect(ids).not.toContain('rvsinger004');
    expect(ids).not.toContain('rvsinger005');

    // Short Latin words match whole words only: "lit" is not found inside "Moonlit".
    const short = await s.app.inject({ method: 'GET', url: `/api/search?q=lit&country=KR` });
    if (short.statusCode === 200) expect((short.json() as { results: Video[] }).results.map((video) => video.videoId).filter((id) => id.startsWith('rvsinger'))).toEqual([]);
  });

  it("a search in one script also finds reviewed songs whose title writes the singer in another, learnt from titles [F-M02-20]", async () => {
    const clock = { now: Date.parse('2026-12-16T00:00:00Z') };
    const reviewed = [
      song('rvalias0001', 'Sunset - 크러쉬(Crush) (KY.41001) / KY Karaoke', { searchText: '' }),
      song('rvalias0002', 'Sofa - Crush(크러쉬) (KY.41002) / KY Karaoke', { searchText: '' }),
      // Written in English only: before D-087 a search for "크러쉬" never found it.
      song('rvalias0003', '삐그덕 - Crush (KY.41003) / KY Karaoke', { searchText: '' }),
      // The other spelling is matched as a whole word: "Crushed" is somebody else.
      song('rvalias0004', 'Crushed Ice - Other Singer (KY.41004) / KY Karaoke', { searchText: '' }),
    ];
    const lyrics = (videoId: string, title: string): FixtureVideo => ({ ...song(videoId, title), channelId: 'UClyricroom01', channelTitle: 'Lyric Room', searchText: 'velvet lyrics', variant: 'other' });
    const other = [lyrics('rvlyric0001', '벨벳 오빗(Velvet Orbit) - Paper Moon [가사]'), lyrics('rvlyric0002', 'Velvet Orbit (벨벳 오빗) - Glass Sky [Lyrics]')];
    const fixture = createFixtureProvider({ videos: [...reviewed, ...other] });
    const provider = { ...fixture, search: async (params: Parameters<typeof fixture.search>[0]) => {
      const answer = await fixture.search(params);
      return { ...answer, videos: answer.videos.filter((video) => video.channelId !== CHANNEL) };
    } };
    server = await createTestServer({ app: { searchProvider: provider, now: () => clock.now } });
    const s = server;
    const admin = await s.admin();
    await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });
    await s.ctx.review.run();
    const ids = async (q: string) => {
      const answer = await s.app.inject({ method: 'GET', url: `/api/search?q=${encodeURIComponent(q)}&country=KR` });
      expect(answer.statusCode, answer.body).toBe(200);
      return (answer.json() as { results: Video[] }).results.map((video) => video.videoId);
    };

    // The reviewed list itself shows 크러쉬 = Crush in two videos.
    const hangul = await ids('크러쉬');
    expect(hangul).toEqual(expect.arrayContaining(['rvalias0001', 'rvalias0002', 'rvalias0003']));
    expect(hangul).not.toContain('rvalias0004');
    expect(await ids('crush')).toEqual(expect.arrayContaining(['rvalias0001', 'rvalias0002', 'rvalias0003']));
    expect(await ids('크러쉬 삐그덕')).toContain('rvalias0003');

    // Names read from search results are kept once two different videos show them.
    expect(s.ctx.aliases.variants('벨벳 오빗')).toEqual([]);
    await ids('velvet lyrics');
    expect(s.ctx.aliases.variants('벨벳 오빗')).toEqual(['velvet orbit']);
    expect(s.ctx.aliases.variants('Velvet Orbit')).toEqual(['벨벳 오빗']);
    await expect.poll(async () => (await s.ctx.db.query<{ name_a: string; name_b: string }>('SELECT name_a, name_b FROM artist_aliases')).map((row) => [row.name_a, row.name_b])).toEqual([['Velvet Orbit', '벨벳 오빗']]);
    // A new process (a sleeping server that wakes up) reads them again.
    const { AliasService } = await import('../../apps/server/src/services/aliases');
    const restarted = new AliasService({ db: s.ctx.db, now: () => clock.now });
    await restarted.load();
    expect(restarted.variants('벨벳 오빗 paper moon')).toEqual(['velvet orbit paper moon']);
  });
});
