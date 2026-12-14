import type { Video } from '@gk/shared-types';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from '../support/server';

/**
 * Playback reports (M03 → M02) and search suggestions (M02), against the sample catalog.
 * Whether a real video is refused by the real YouTube player can only be seen on real devices
 * (docs/DEVICE_TESTS.md, D-M03-05); these tests cover what the server does with a report.
 */
interface SearchBody {
  results: Video[];
}

let server: TestServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

const DAY = 86_400_000;
const search = async (s: TestServer, q: string, country = 'KR') => {
  const response = await s.app.inject({ method: 'GET', url: `/api/search?q=${encodeURIComponent(q)}&country=${country}` });
  expect(response.statusCode, response.body).toBe(200);
  return (response.json() as SearchBody).results;
};
/** One visitor's player reports; `from` is the visitor's network address. */
const report = (s: TestServer, payload: Record<string, unknown>, from = '10.0.0.1') => s.app.inject({ method: 'POST', url: '/api/playback', payload, remoteAddress: from });
/** Two different visitors report the same: that is what makes a refusal a fact. */
const confirm = async (s: TestServer, payload: Record<string, unknown>) => {
  await report(s, payload, '10.0.0.1');
  return report(s, payload, '10.0.0.2');
};
const suggest = async (s: TestServer, q: string, country = 'KR') => {
  const response = await s.app.inject({ method: 'GET', url: `/api/search/suggest?q=${encodeURIComponent(q)}&country=${country}` });
  expect(response.statusCode, response.body).toBe(200);
  return (response.json() as { suggestions: string[] }).suggestions;
};

describe('M02 playback reports', () => {
  it('marks a refused video, lists it last and no longer calls it trusted; a later success clears the mark [F-M02-14]', async () => {
    let now = Date.parse('2026-12-13T00:00:00Z');
    server = await createTestServer({ app: { now: () => now } });
    const before = await search(server, '별빛 정류장');
    const first = before[0]!;
    expect(first.playback).toBeUndefined();

    expect((await report(server, { videoId: first.videoId, channelId: first.channelId, country: 'KR', outcome: 'blocked', code: 'PLAYER_EMBED_BLOCKED' })).statusCode).toBe(204);
    // One visitor's word is a guess — also when that visitor says it again and again.
    for (let i = 0; i < 3; i += 1) await report(server, { videoId: first.videoId, channelId: first.channelId, country: 'KR', outcome: 'blocked', code: 'PLAYER_EMBED_BLOCKED' });
    expect((await search(server, '별빛 정류장')).at(-1)).toMatchObject({ videoId: first.videoId, playback: 'suspect', trusted: false });
    // A second visitor makes it a fact.
    await report(server, { videoId: first.videoId, channelId: first.channelId, country: 'KR', outcome: 'blocked', code: 'PLAYER_EMBED_BLOCKED' }, '10.0.0.2');
    const after = await search(server, '별빛 정류장');
    expect(after).toHaveLength(before.length);
    expect(after.at(-1)).toMatchObject({ videoId: first.videoId, playback: 'blocked', trusted: false });
    expect(after.slice(0, -1).every((video) => video.playback !== 'blocked')).toBe(true);
    // A report belongs to the country it came from: restrictions differ between countries.
    expect((await search(server, '별빛 정류장', 'US')).find((video) => video.videoId === first.videoId)?.playback).toBeUndefined();

    // The owner may change the setting: the mark expires after 7 days…
    now += 7 * DAY + 1000;
    expect((await search(server, '별빛 정류장')).find((video) => video.videoId === first.videoId)?.playback).toBeUndefined();
    // …and a success reported after a refusal removes it at once.
    await confirm(server, { videoId: first.videoId, channelId: first.channelId, country: 'KR', outcome: 'blocked' });
    expect((await search(server, '별빛 정류장')).at(-1)).toMatchObject({ videoId: first.videoId, playback: 'blocked' });
    now += 1000;
    await report(server, { videoId: first.videoId, channelId: first.channelId, country: 'KR', outcome: 'ok' });
    expect((await search(server, '별빛 정류장'))[0]).toMatchObject({ videoId: first.videoId, playback: 'ok' });
  });

  it('moves videos that really played ahead of equal ones and treats the other videos of a channel with two refused videos as suspects [F-M02-14]', async () => {
    server = await createTestServer();
    const before = await search(server, '별빛 정류장');
    const karaoke = before.filter((video) => video.kind === 'karaoke');
    // The sample catalog lists two channels with two backing videos each; the second channel scores a little lower.
    const lower = karaoke.find((video) => video.channelId !== karaoke[0]!.channelId)!;
    expect(before.indexOf(lower)).toBeGreaterThan(0);
    await report(server, { videoId: lower.videoId, channelId: lower.channelId, country: 'KR', outcome: 'ok' });
    const promoted = await search(server, '별빛 정류장');
    expect(promoted[0]).toMatchObject({ videoId: lower.videoId, playback: 'ok' });
    // Its channel has only successes, so the other video of that channel counts as playable too.
    expect(promoted[1]).toMatchObject({ channelId: lower.channelId, playback: 'ok' });

    // Two different videos of one channel refused, none played → every video of that channel is marked.
    const channel = karaoke[0]!.channelId;
    const victims = karaoke.filter((video) => video.channelId === channel);
    expect(victims.length).toBeGreaterThanOrEqual(2);
    // Two other videos of that channel were refused elsewhere: the ones listed here are only suspects.
    await confirm(server, { videoId: 'zzzzzzzzzz1', channelId: channel, country: 'KR', outcome: 'blocked', code: 'PLAYER_EMBED_BLOCKED' });
    expect((await search(server, '별빛 정류장')).filter((video) => video.channelId === channel).every((video) => video.playback !== 'suspect' && video.playback !== 'blocked')).toBe(true);
    // A single visitor's report about a second video does not turn the channel…
    await report(server, { videoId: 'zzzzzzzzzz2', channelId: channel, country: 'KR', outcome: 'blocked', code: 'PLAYER_EMBED_BLOCKED' });
    expect((await search(server, '별빛 정류장')).filter((video) => video.channelId === channel).every((video) => video.playback !== 'suspect' && video.playback !== 'blocked')).toBe(true);
    // …two visitors do.
    await report(server, { videoId: 'zzzzzzzzzz2', channelId: channel, country: 'KR', outcome: 'blocked', code: 'PLAYER_EMBED_BLOCKED' }, '10.0.0.2');
    const guessed = await search(server, '별빛 정류장');
    expect(guessed.filter((entry) => entry.channelId === channel).length).toBeGreaterThanOrEqual(2);
    for (const video of guessed.filter((entry) => entry.channelId === channel)) expect(video).toMatchObject({ playback: 'suspect', trusted: false });
    // Embedding is allowed per video: only the video that was itself refused becomes "blocked".
    await confirm(server, { videoId: victims[0]!.videoId, channelId: channel, country: 'KR', outcome: 'blocked', code: 'PLAYER_EMBED_BLOCKED' });
    const all = await search(server, '별빛 정류장');
    expect(all.find((video) => video.videoId === victims[0]!.videoId)?.playback).toBe('blocked');
    expect(all.find((video) => video.videoId === victims[1]!.videoId)?.playback).toBe('suspect');
    // Suspects come after everything else and before the refused videos.
    const levels = all.map((video) => (video.playback === 'blocked' ? 2 : video.playback === 'suspect' ? 1 : 0));
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(levels.at(-1)).toBe(2);
    // A suspect that plays is cleared at once.
    await report(server, { videoId: victims[1]!.videoId, channelId: channel, country: 'KR', outcome: 'ok' });
    expect((await search(server, '별빛 정류장')).find((video) => video.videoId === victims[1]!.videoId)?.playback).toBe('ok');

    // The start screen does not recommend what cannot be played.
    const home = (await server.app.inject({ method: 'GET', url: '/api/search/home?country=KR' })).json() as { popular: Video[] };
    expect(home.popular.length).toBeGreaterThan(0);
    expect(home.popular.some((video) => video.channelId === channel)).toBe(false);
  });

  it('knows the channel of a video it listed, so a report with only the video id still counts for the channel [F-M02-14]', async () => {
    server = await createTestServer();
    const karaoke = (await search(server, '별빛 정류장')).filter((video) => video.kind === 'karaoke');
    const first = karaoke[0]!;
    await report(server, { videoId: first.videoId, country: 'KR', outcome: 'blocked' });
    const admin = await server.admin();
    const view = (await admin({ method: 'GET', url: '/api/admin/playback' })).json() as { videos: Array<{ videoId: string; channelId: string; status: string; blockedCount: number }> };
    expect(view.videos).toEqual([expect.objectContaining({ videoId: first.videoId, channelId: first.channelId, status: 'suspect', blockedCount: 1, blockedReporters: 1 })]);
  });

  it('lists channels the operator named as "probably does not play" near the end as suspects, without the trusted mark [F-M02-14]', async () => {
    server = await createTestServer();
    const before = await search(server, '별빛 정류장');
    const top = before[0]!;
    const admin = await server.admin();
    const current = ((await admin({ method: 'GET', url: '/api/admin/settings/search.rules' })).json() as { value: Record<string, unknown> }).value;
    expect(current.blockedChannels).toEqual(expect.arrayContaining([expect.objectContaining({ value: 'TJ노래방' })]));
    expect(JSON.stringify(current.blockedChannels)).not.toMatch(/금영|KY Karaoke/); // played on a real phone (D-072)
    const saved = await admin({ method: 'PUT', url: '/api/admin/settings/search.rules', payload: { value: { ...current, blockedChannels: [{ match: 'id', value: top.channelId, countries: [] }] } } });
    expect(saved.statusCode, saved.body).toBe(200);
    const after = await search(server, '별빛 정류장');
    expect(after.at(-1)).toMatchObject({ channelId: top.channelId, playback: 'suspect', trusted: false });
    expect(after[0]!.channelId).not.toBe(top.channelId);
  });

  it('validates reports, keeps them behind the rate limit and lets only the operator read or clear them [F-M02-14] [F-M02-12]', async () => {
    server = await createTestServer();
    for (const payload of [{}, { videoId: 'bad id', outcome: 'ok' }, { videoId: 'abcdefghijk', outcome: 'maybe' }, { videoId: 'abcdefghijk', outcome: 'suspect' }, { videoId: 'abcdefghijk', outcome: 'ok', channelId: '<script>' }, { videoId: 'abcdefghijk', outcome: 'blocked', code: 'drop table' }]) {
      expect((await report(server, payload)).statusCode).toBe(400);
    }
    expect((await server.app.inject({ method: 'GET', url: '/api/admin/playback' })).statusCode).toBe(401);
    // A page of another site cannot report in the name of its visitors.
    const foreign = await server.app.inject({ method: 'POST', url: '/api/playback', headers: { origin: 'https://elsewhere.example' }, payload: { videoId: 'abcdefghijk', country: 'KR', outcome: 'blocked' } });
    expect(foreign.statusCode).toBe(403);
    expect((await server.app.inject({ method: 'POST', url: '/api/admin/playback/clear', payload: {} })).statusCode).toBeGreaterThanOrEqual(401);

    expect((await report(server, { videoId: 'abcdefghijk', country: 'KR', outcome: 'blocked', code: 'PLAYER_EMBED_BLOCKED' })).statusCode).toBe(204);
    expect((await report(server, { videoId: 'abcdefghijl', country: 'KR', outcome: 'ok' })).statusCode).toBe(204);
    const admin = await server.admin();
    const view = (await admin({ method: 'GET', url: '/api/admin/playback' })).json() as { videos: Array<{ videoId: string; status: string; lastCode: string }>; blockedTtlDays: number; okTtlDays: number };
    expect(view).toMatchObject({ blockedTtlDays: 7, okTtlDays: 30 });
    expect(view.videos.map((video) => [video.videoId, video.status])).toEqual([
      ['abcdefghijk', 'suspect'],
      ['abcdefghijl', 'ok'],
    ]);
    expect(view.videos[0]!.lastCode).toBe('PLAYER_EMBED_BLOCKED');
    // Nothing about the visitor is stored.
    const columns = Object.keys((await server.db.query<Record<string, unknown>>('SELECT * FROM playback_reports LIMIT 1'))[0]!).sort();
    expect(columns).toEqual(['blocked_count', 'blocked_reporters', 'channel_id', 'country', 'last_blocked_at', 'last_code', 'last_ok_at', 'ok_count', 'updated_at', 'video_id']);

    expect(((await admin({ method: 'POST', url: '/api/admin/playback/clear', payload: { videoId: 'abcdefghijk' } })).json() as { removed: number }).removed).toBe(1);
    expect(((await admin({ method: 'POST', url: '/api/admin/playback/clear', payload: {} })).json() as { removed: number }).removed).toBe(1);
    expect(((await admin({ method: 'GET', url: '/api/admin/playback' })).json() as { videos: unknown[] }).videos).toEqual([]);

  });

  it('limits how many reports one address may send per minute [F-M02-12]', async () => {
    server = await createTestServer({ env: { SEARCH_RATE_LIMIT_PER_MINUTE: '3' } });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) statuses.push((await report(server, { videoId: 'abcdefghijk', country: 'KR', outcome: 'ok' })).statusCode);
    expect(statuses).toEqual([204, 204, 204, 429, 429]);
  });

  it('a report stored before a restart still needs a different visitor afterwards, and the number of reporters is all that is stored [F-M02-14]', async () => {
    server = await createTestServer();
    const first = (await search(server, '별빛 정류장'))[0]!;
    await report(server, { videoId: first.videoId, channelId: first.channelId, country: 'KR', outcome: 'blocked' }, '10.0.0.7');
    const stored = await server.db.query<Record<string, unknown>>('SELECT * FROM playback_reports');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ blocked_reporters: 1 });
    expect(JSON.stringify(stored)).not.toContain('10.0.0.7');
    const again = await createTestServer({ db: server.db });
    try {
      expect((await search(again, '별빛 정류장')).at(-1)).toMatchObject({ videoId: first.videoId, playback: 'suspect' });
      await report(again, { videoId: first.videoId, channelId: first.channelId, country: 'KR', outcome: 'blocked' }, '10.0.0.8');
      expect((await search(again, '별빛 정류장')).at(-1)).toMatchObject({ videoId: first.videoId, playback: 'blocked' });
    } finally {
      await again.app.close();
    }
  });

  it('keeps reports across a server restart [F-M02-14]', async () => {
    server = await createTestServer();
    const first = (await search(server, '별빛 정류장'))[0]!;
    await confirm(server, { videoId: first.videoId, channelId: first.channelId, country: 'KR', outcome: 'blocked' });
    const again = await createTestServer({ db: server.db });
    try {
      expect((await search(again, '별빛 정류장')).at(-1)).toMatchObject({ videoId: first.videoId, playback: 'blocked' });
    } finally {
      await again.app.close();
    }
  });
});

describe('M02 search suggestions', () => {
  it('suggests start-screen songs from a few letters, by Hangul initials and regardless of spacing, without asking the provider [F-M02-13]', async () => {
    server = await createTestServer();
    const home = (await server.app.inject({ method: 'GET', url: '/api/search/home?country=KR' })).json() as { popular: Video[]; quickSearches: string[] };
    const title = home.popular.map((video) => video.songTitle).find((text): text is string => !!text && /^[가-힣]/.test(text))!;
    expect(title).toBeTruthy();
    const units = server.ctx.apiUsage.unitsToday('fixture');

    expect(await suggest(server, title.slice(0, 2))).toContain(title);
    expect(await suggest(server, title.replace(/\s+/g, '').slice(0, 3))).toContain(title);
    const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
    const initials = [...title.replace(/\s+/g, '').slice(0, 3)].map((ch) => CHO[Math.floor((ch.charCodeAt(0) - 0xac00) / 588)]).join('');
    expect(await suggest(server, initials)).toContain(title);
    expect(await suggest(server, 'zzzzqqqq')).toEqual([]);
    expect((await suggest(server, title.slice(0, 1))).length).toBeLessThanOrEqual(8);
    // Typing never costs provider quota.
    expect(server.ctx.apiUsage.unitsToday('fixture')).toBe(units);
  });

  it('offers a search of other people only after it was searched twice, and never one that found nothing [F-M02-13]', async () => {
    server = await createTestServer();
    await search(server, '하늘소리 별빛 정류장');
    expect(await suggest(server, '하늘소리 별')).not.toContain('하늘소리 별빛 정류장');
    await search(server, '하늘소리  별빛 정류장');
    await expect.poll(() => suggest(server!, '하늘소리 별')).toContain('하늘소리 별빛 정류장');
    expect(await suggest(server, 'ㅎㄴㅅㄹ')).toContain('하늘소리 별빛 정류장');

    for (let i = 0; i < 2; i += 1) await search(server, 'qqzzxxnothing');
    expect(await suggest(server, 'qqzz')).toEqual([]);

    // Operator: sees text and counter only, and can forget everything.
    expect((await server.app.inject({ method: 'GET', url: '/api/admin/search/terms' })).statusCode).toBe(401);
    const admin = await server.admin();
    const view = (await admin({ method: 'GET', url: '/api/admin/search/terms' })).json() as { total: number; minCount: number; terms: Array<{ text: string; count: number; offered: boolean }> };
    expect(view.minCount).toBe(2);
    expect(view.terms).toEqual([{ text: '하늘소리 별빛 정류장', count: 2, offered: true }]);
    expect(Object.keys((await server.db.query<Record<string, unknown>>('SELECT * FROM search_terms'))[0]!).sort()).toEqual(['count', 'display', 'key', 'last_at']);
    expect(((await admin({ method: 'POST', url: '/api/admin/search/terms/clear', payload: {} })).json() as { removed: number }).removed).toBe(1);
    expect(await suggest(server, '하늘소리 별')).not.toContain('하늘소리 별빛 정류장');
  });

  it('validates the input, and answers nothing when search is switched off [F-M02-13] [F-M02-12]', async () => {
    server = await createTestServer();
    expect((await server.app.inject({ method: 'GET', url: '/api/search/suggest' })).statusCode).toBe(400);
    expect((await server.app.inject({ method: 'GET', url: `/api/search/suggest?q=${'a'.repeat(101)}` })).statusCode).toBe(400);
    expect((await server.app.inject({ method: 'GET', url: '/api/search/suggest?q=a&country=KOREA' })).statusCode).toBe(400);
    const admin = await server.admin();
    const features = ((await admin({ method: 'GET', url: '/api/admin/settings/features' })).json() as { value: Record<string, unknown> }).value;
    expect((await admin({ method: 'PUT', url: '/api/admin/settings/features', payload: { value: { ...features, search: false } } })).statusCode).toBe(200);
    expect(await suggest(server, '별')).toEqual([]);
  });
});
