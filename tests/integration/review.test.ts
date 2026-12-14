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
  const queue = async (country: string) => ((await admin({ method: 'GET', url: `/api/admin/review/queue?country=${country}` })).json() as { total: number; videos: Array<{ videoId: string; isNew: boolean }> });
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
    expect(view.countries).toEqual([{ country: 'KR', channels: 1, total: 5, verified: 0, unverified: 2, refused: 3, newToday: 0 }]);
    expect(view.channels[0]).toMatchObject({ channelId: CHANNEL, country: 'KR', total: 5, unverified: 2, refused: 3, gone: 0, warning: true, lastError: '' });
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

  it('a visitor whose player played the video verifies it for that country only; one refusal is not a fact, two are', async () => {
    const clock = { now: Date.parse('2026-12-14T00:00:00Z') };
    const { admin, dashboard, server: s } = await start(catalog(), clock);
    await admin({ method: 'POST', url: '/api/admin/review/channels', payload: { channel: CHANNEL, country: 'KR' } });
    const report = (payload: Record<string, unknown>, from: string) => s.app.inject({ method: 'POST', url: '/api/playback', payload, remoteAddress: from });

    await report({ videoId: 'rvsong00001', country: 'JP', outcome: 'ok' }, '10.0.0.1');
    expect((await dashboard()).countries[0]).toMatchObject({ verified: 0, unverified: 2 }); // played in Japan: says nothing about Korea
    await report({ videoId: 'rvsong00001', country: 'KR', outcome: 'ok' }, '10.0.0.1');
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
    expect(stored.json()).toEqual({ ok: true, stored: 2 });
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
});
