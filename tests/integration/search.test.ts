import type { Video } from '@gk/shared-types';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiUsageService, asWork } from '../../apps/server/src/services/api-usage';
import { createTestServer, type TestServer } from '../support/server';

interface SearchBody {
  query: string;
  country: string | null;
  results: Video[];
  partial: boolean;
  cached: boolean;
  sample: boolean;
  steps: Array<{ purpose: string; query: string; cached: boolean; count: number }>;
}
interface ErrorBody {
  error: { code: string; message: string; status?: number; retryable?: boolean; details?: unknown };
}

let server: TestServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

const get = async <T>(s: TestServer, url: string) => {
  const response = await s.app.inject({ method: 'GET', url });
  return { status: response.statusCode, body: response.json() as T, raw: response.body };
};
const search = (s: TestServer, q: string, country = 'US', extra = '') => get<SearchBody & ErrorBody>(s, `/api/search?q=${encodeURIComponent(q)}&country=${country}${extra}`);
const unitsToday = (s: TestServer, provider = 'fixture') => s.ctx.apiUsage.unitsToday(provider);
const setSetting = async (s: TestServer, key: string, value: unknown) => {
  const admin = await s.admin();
  const response = await admin({ method: 'PUT', url: `/api/admin/settings/${key}`, payload: { value } });
  expect(response.statusCode, response.body).toBe(200);
};

describe('M02 search API with the sample catalog', () => {
  it('finds a song by title, by performer and by both, with the fields the result list shows [F-M02-01]', async () => {
    server = await createTestServer();
    const byTitle = await search(server, '별빛 정류장', 'KR');
    expect(byTitle.status).toBe(200);
    expect(byTitle.body).toMatchObject({ query: '별빛 정류장', country: 'KR', partial: false, sample: true });
    expect(byTitle.body.results.length).toBeGreaterThanOrEqual(4);
    for (const video of byTitle.body.results) {
      expect(video.videoId).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(video.title).toContain('별빛 정류장');
      expect(video.channelTitle).not.toBe('');
      expect(video.durationSec).toBeGreaterThan(0);
      expect(['karaoke', 'lyrics', 'official_mv', 'other']).toContain(video.kind);
    }
    expect(byTitle.body.results[0]).toMatchObject({ kind: 'karaoke', songTitle: '별빛 정류장' });

    const byArtist = await search(server, '달무리 밴드', 'KR');
    expect(byArtist.body.results.length).toBeGreaterThan(0);
    expect(byArtist.body.results.every((video) => video.title.includes('달무리 밴드'))).toBe(true);

    const both = await search(server, '하늘소리 별빛 정류장', 'KR');
    expect(both.body.results[0]).toMatchObject({ kind: 'karaoke', artist: '하늘소리', songTitle: '별빛 정류장' });
  });

  it('finds songs of other countries whatever the query language [F-M02-02]', async () => {
    server = await createTestServer();
    const korean = await search(server, '어메이징 그레이스', 'KR');
    expect(korean.body.results.some((video) => video.title.includes('Amazing Grace'))).toBe(true);
    const romanized = await search(server, 'arirang', 'US');
    expect(romanized.body.results[0]).toMatchObject({ kind: 'karaoke', songTitle: '아리랑' });
    const japaneseFromKorea = await search(server, 'さくらさくら', 'KR');
    expect(japaneseFromKorea.body.results[0]!.title).toContain('さくらさくら');
    expect(japaneseFromKorea.body.steps[0]!.query).toBe('さくらさくら カラオケ');
  });

  it('tolerates typos and spacing [F-M02-03]', async () => {
    server = await createTestServer();
    expect((await search(server, 'amazng grace')).body.results[0]!.title).toContain('Amazing Grace');
    expect((await search(server, '별빛정류장', 'KR')).body.results[0]!.title).toContain('별빛 정류장');
    expect((await search(server, '  twinkle   twinkle  little star ')).body.results[0]!.title).toContain('Twinkle Twinkle Little Star');
  });

  it('applies the keyword profile of the search country [F-M02-04]', async () => {
    server = await createTestServer();
    expect((await search(server, 'neon skyline', 'KR')).body.steps[0]).toMatchObject({ purpose: 'karaoke', query: 'neon skyline 노래방' });
    expect((await search(server, 'neon skyline', 'JP')).body.steps[0]!.query).toBe('neon skyline カラオケ');
    expect((await search(server, 'neon skyline', 'US')).body.steps[0]!.query).toBe('neon skyline karaoke');
    expect((await search(server, 'neon skyline', 'AR')).body.steps[0]!.query).toBe('neon skyline karaoke');
    // No country at all still works.
    const none = await get<SearchBody>(server, '/api/search?q=neon%20skyline');
    expect(none.body).toMatchObject({ country: null });
    expect(none.body.steps[0]!.query).toBe('neon skyline karaoke');
  });

  it('ranks karaoke first, then lyrics, official video and other, and hides unplayable videos [F-M02-05]', async () => {
    server = await createTestServer();
    const { body } = await search(server, 'neon skyline', 'US');
    expect(body.results.map((video) => video.kind)).toEqual(['karaoke', 'karaoke', 'lyrics', 'official_mv', 'other']);
    const tests = await search(server, 'player test', 'KR');
    const ids = tests.body.results.map((video) => video.videoId);
    expect(ids).toEqual(expect.arrayContaining(['ERR100notfd', 'BLOCKEDauto']));
    for (const hidden of ['fxnoembed01', 'fxregionKR1', 'fxonlyJP001', 'fxlivenow01', 'fxlongloop1', 'fxreaction1']) expect(ids, hidden).not.toContain(hidden);
  });

  it('the operator can change ranking, exclusion rules and keyword profiles; changes apply at once, also to cached answers [F-M02-06]', async () => {
    server = await createTestServer();
    const before = await search(server, 'neon skyline', 'US');
    expect(before.body.results[0]!.kind).toBe('karaoke');
    const units = unitsToday(server);

    await setSetting(server, 'search.rules', { kindWeights: { karaoke: 5, lyrics: 300 }, excludeKeywords: ['acoustic'], trustedChannels: [{ match: 'name', value: 'Sample Karaoke Studio' }] });
    const after = await search(server, 'neon skyline', 'US');
    expect(after.body.cached).toBe(true);
    expect(unitsToday(server)).toBe(units);
    expect(after.body.results[0]!.kind).toBe('lyrics');
    expect(after.body.results.some((video) => video.title.includes('acoustic'))).toBe(false);
    expect(after.body.results.find((video) => video.channelTitle === 'Sample Karaoke Studio')).toMatchObject({ trusted: true });

    await setSetting(server, 'search.keywordProfiles', { profiles: [{ country: 'US', karaoke: ['sing along'] }] });
    expect((await search(server, 'greensleeves', 'US')).body.steps[0]!.query).toBe('greensleeves sing along');

    // Invalid rules are rejected and nothing changes.
    const admin = await server.admin();
    const bad = await admin({ method: 'PUT', url: '/api/admin/settings/search.rules', payload: { value: { maxProviderCalls: 99 } } });
    expect(bad.statusCode).toBe(400);
    expect((await search(server, 'neon skyline', 'US')).body.results[0]!.kind).toBe('lyrics');

    // Restoring the defaults brings the original order back.
    const reset = await admin({ method: 'POST', url: '/api/admin/settings/search.rules/reset' });
    expect(reset.statusCode).toBe(200);
    expect((await search(server, 'neon skyline', 'US')).body.results[0]!.kind).toBe('karaoke');
  });

  it('validates its input [F-M02-12]', async () => {
    server = await createTestServer();
    for (const url of ['/api/search', '/api/search?q=', '/api/search?q=%20%20', `/api/search?q=${'a'.repeat(201)}`, '/api/search?q=x&country=KOR', '/api/search?q=x&country=1', '/api/search?q=x&limit=0', '/api/search?q=x&limit=51', '/api/search?q=x&limit=abc']) {
      const response = await get<ErrorBody>(server, url);
      expect(response.status, url).toBe(400);
      expect(response.body.error.code, url).toBe('VALIDATION_FAILED');
    }
    // Only search operators: nothing is left to search for.
    const operators = await get<ErrorBody>(server, `/api/search?q=${encodeURIComponent('| -')}`);
    expect(operators.status).toBe(400);
    expect(operators.body.error.code).toBe('SEARCH_QUERY_INVALID');
    // Odd but harmless input is searched as text.
    const odd = await search(server, `<script>alert(1)</script> ' OR 1=1 --`);
    expect(odd.status).toBe(200);
    expect(odd.body.results).toEqual([]);
    expect((await search(server, 'neon skyline', 'us', '&limit=2')).body.results).toHaveLength(2);
    expect(unitsToday(server)).toBeGreaterThan(0);
  });

  it('limits how often one client can search [F-M02-12]', async () => {
    server = await createTestServer();
    const statuses: number[] = [];
    for (let i = 0; i < 32; i += 1) statuses.push((await search(server, 'neon skyline')).status);
    expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
    expect(statuses.slice(30)).toEqual([429, 429]);
    const limited = await search(server, 'neon skyline');
    expect(limited.body.error).toMatchObject({ code: 'RATE_LIMITED', retryable: true });
  });

  it('the operator can change the search limit, and a malformed value is refused at start [F-M02-12]', async () => {
    server = await createTestServer({ env: { SEARCH_RATE_LIMIT_PER_MINUTE: '3' } });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) statuses.push((await search(server, 'neon skyline')).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
    await expect(createTestServer({ env: { SEARCH_RATE_LIMIT_PER_MINUTE: 'plenty' } })).rejects.toThrow(/SEARCH_RATE_LIMIT_PER_MINUTE/);
    await expect(createTestServer({ env: { SEARCH_RATE_LIMIT_PER_MINUTE: '0' } })).rejects.toThrow(/SEARCH_RATE_LIMIT_PER_MINUTE/);
  });

  it('caches provider answers and records API usage [F-M02-10]', async () => {
    let now = Date.UTC(2026, 0, 10, 12);
    server = await createTestServer({ app: { now: () => now } });
    const first = await search(server, 'neon skyline');
    expect(first.body).toMatchObject({ cached: false });
    // Two karaoke videos are fewer than the wanted four, so the plain query is searched as well.
    expect(first.body.steps).toEqual([{ purpose: 'karaoke', query: 'neon skyline karaoke', cached: false, count: 5 }, { purpose: 'general', query: 'neon skyline', cached: false, count: 5 }]);
    expect(unitsToday(server)).toBe(202);

    const second = await search(server, 'Neon   SKYLINE');
    expect(second.body.cached).toBe(true);
    expect(second.body.results).toEqual(first.body.results);
    expect(unitsToday(server)).toBe(202);

    const admin = await server.admin();
    const usage = (await admin({ method: 'GET', url: '/api/admin/usage' })).json() as { rows: Array<{ provider: string; endpoint: string; calls: number; units: number; errors: number }> };
    expect(usage.rows.map((row) => `${row.provider} ${row.endpoint} calls=${row.calls} units=${row.units} errors=${row.errors}`).sort()).toEqual([
      'fixture search.list calls=2 units=200 errors=0',
      'fixture videos.list calls=2 units=2 errors=0',
    ]);
    const status = (await admin({ method: 'GET', url: '/api/admin/search/status' })).json() as Record<string, unknown>;
    expect(status).toMatchObject({ provider: 'fixture', configured: true, state: 'ready', unitsToday: 200, lookupUnitsToday: 2, dailyUnitBudget: 9000, costPerSearchCall: 101, cache: { entries: 2, ttlHours: 24 } });

    // After the cache time the provider is asked again.
    now += 25 * 3_600_000;
    expect((await search(server, 'neon skyline')).body.cached).toBe(false);

    // The operator can empty the cache, or turn caching off. (The admin session of a day ago has expired.)
    const later = await server.admin({ fresh: true });
    const cleared = (await later({ method: 'POST', url: '/api/admin/search/cache/clear' })).json() as { removed: number };
    expect(cleared.removed).toBe(2);
    expect((await search(server, 'neon skyline')).body.cached).toBe(false);
    await setSetting(server, 'search.rules', { cacheTtlHours: 0 });
    expect((await search(server, 'neon skyline')).body.cached).toBe(false);
    expect((await search(server, 'neon skyline')).body.cached).toBe(false);
  });

  it('removes expired answers from storage without waiting for the next search [F-M02-10]', async () => {
    let now = Date.UTC(2026, 0, 10, 12);
    server = await createTestServer({ app: { now: () => now } });
    const db = server.db;
    const stored = async () => (await db.query<{ count: number }>('SELECT count(*)::int AS count FROM search_cache'))[0]?.count ?? 0;
    await search(server, 'amazing grace');
    expect(await stored()).toBeGreaterThan(0);

    // Inside the cache time the clean-up keeps the answers.
    await server.ctx.search.prune();
    expect(await stored()).toBeGreaterThan(0);

    // A day later nobody searches: the timer alone removes what has expired.
    now += 25 * 3_600_000;
    const stop = server.ctx.search.startMaintenance({ intervalMs: 10 });
    try {
      await expect.poll(stored, { timeout: 3000 }).toBe(0);
    } finally {
      stop();
    }

    // A server that starts after the cache time cleans up at start.
    await search(server, 'amazing grace');
    expect(await stored()).toBeGreaterThan(0);
    now += 25 * 3_600_000;
    const restarted = await createTestServer({ db, app: { now: () => now } });
    try {
      await expect.poll(stored, { timeout: 3000 }).toBe(0);
    } finally {
      await restarted.app.close();
    }
  });

  it('keeps cached answers across a server restart and ignores damaged cache rows [F-M02-10]', async () => {
    server = await createTestServer();
    await search(server, 'amazing grace');
    const units = unitsToday(server);
    // Units are written without holding up the search; the next server reads what is written.
    await server.ctx.apiUsage.settled();
    const restarted = await createTestServer({ db: server.db });
    try {
      const again = await search(restarted, 'amazing grace');
      expect(again.body.cached).toBe(true);
      expect(unitsToday(restarted)).toBe(units);
      await restarted.db.query(`UPDATE search_cache SET payload = '{"broken":true}'::jsonb`);
      const repaired = await search(restarted, 'amazing grace');
      expect(repaired.status).toBe(200);
      expect(repaired.body.cached).toBe(false);
      expect(repaired.body.results.length).toBeGreaterThan(0);
    } finally {
      await restarted.app.close();
    }
  });

  it('a server that stops writes the units it has counted first, also to a slow database [F-M02-07]', async () => {
    server = await createTestServer();
    const db = server.db;
    const stopping = await createTestServer({
      db: {
        ...db,
        query: (async (sql: string, values?: unknown[]) => {
          if (sql.startsWith('INSERT INTO api_usage')) await new Promise((resolve) => setTimeout(resolve, 300));
          return db.query(sql, values);
        }) as typeof db.query,
      },
    });
    await search(stopping, 'amazing grace');
    const units = unitsToday(stopping);
    expect(units).toBeGreaterThan(0);
    await stopping.app.close();
    const rows = await db.query<{ units: number }>('SELECT COALESCE(sum(units), 0)::int AS units FROM api_usage');
    expect(rows[0]?.units).toBe(units);
  });

  it('stops calling the provider when the daily budget is used up, and says so [F-M02-07]', async () => {
    server = await createTestServer();
    await setSetting(server, 'search.rules', { dailyUnitBudget: 250 });
    expect((await search(server, 'neon skyline')).status).toBe(200); // 202 units
    expect((await get<{ search: { state: string } }>(server, '/api/config')).body.search.state).toBe('quota_exceeded');

    const blocked = await search(server, 'amazing grace');
    expect(blocked.status).toBe(503);
    expect(blocked.body.error).toMatchObject({ code: 'SEARCH_QUOTA_EXCEEDED' });
    expect(unitsToday(server)).toBe(202);
    // What was searched before is still answered from the cache.
    const cached = await search(server, 'neon skyline');
    expect(cached.status).toBe(200);
    expect(cached.body.cached).toBe(true);

    // A budget that runs out between two calls of one search gives partial results instead of an error.
    await setSetting(server, 'search.rules', { dailyUnitBudget: 320 });
    const partial = await search(server, 'paper lantern road');
    expect(partial.status).toBe(200);
    expect(partial.body.partial).toBe(true);
    expect(partial.body.steps).toHaveLength(1);
    expect(partial.body.results.length).toBeGreaterThan(0);
  });

  it('nothing the site does by itself takes the visitors\' third of the searches; visitors and the operator still search [F-M02-25]', async () => {
    const at = { now: Date.parse('2026-12-28T10:00:00Z') };
    server = await createTestServer({ app: { now: () => at.now } });
    const { apiUsage, search: service } = server.ctx;
    await setSetting(server, 'search.rules', { dailyUnitBudget: 9000 });
    const own = (work: string) => asWork(work, () => service.direct(101, async () => 'searched', 'search'));
    await asWork('dance_find', () => apiUsage.record('fixture', 'search.list', 5950, true));
    // Whichever work it is, and whether or not it asked before.
    for (const work of ['dance_find_mv', 'chart', 'dance_channels', 'laptop']) expect(await own(work), work).toEqual({ ok: false, reason: 'budget' });
    expect(await service.spare(101, 1)).toBe(false);
    for (const work of ['visitor', 'operator']) expect(await own(work), work).toMatchObject({ ok: true });
    expect((await search(server, 'neon skyline')).status).toBe(200);
    // Look-ups have an allowance of their own, and nothing is kept of it.
    expect(await asWork('chart', () => service.direct(1, async () => 'read'))).toMatchObject({ ok: true });

    // Two hours before the day ends (midnight in California) the program gets what visitors left, but for a ninth.
    at.now = Date.parse('2026-12-29T05:59:00Z');
    expect(await service.spare(101, 1)).toBe(false);
    at.now = Date.parse('2026-12-29T06:01:00Z');
    expect(await service.spare(101, 1)).toBe(true);
    await asWork('chart', () => apiUsage.record('fixture', 'search.list', 2000, true));
    expect(await service.spare(101, 1)).toBe(false);
    expect((await search(server, 'amazing grace')).status).toBe(200);
  });

  it('searches kept for music videos of finished dances are taken by no other work of the program; people are not held back [F-M02-25]', async () => {
    server = await createTestServer({ app: { now: () => Date.parse('2026-12-28T10:00:00Z') } });
    const { apiUsage, search: service } = server.ctx;
    await setSetting(server, 'search.rules', { dailyUnitBudget: 9000 });
    const own = (work: string) => asWork(work, () => service.direct(100, async () => 'searched', 'search'));
    // 20 of the program's 60 are left.
    await asWork('dance_swap', () => apiUsage.record('fixture', 'search.list', 4000, true));
    service.keepForSets(20);
    for (const work of ['dance_swap', 'chart', 'dance_channels', 'laptop']) expect(await own(work), work).toEqual({ ok: false, reason: 'budget' });
    expect(await service.spare(100, 1)).toBe(false);
    expect(await service.spare(100, 1, 'search', true)).toBe(true);
    for (const work of ['visitor', 'operator']) expect(await own(work), work).toMatchObject({ ok: true });
    expect(await asWork('chart', () => service.direct(1, async () => 'read'))).toMatchObject({ ok: true });
    // The operator's search came out of the same part.
    service.keepForSets(18);
    expect(await service.spare(100, 1)).toBe(true);
    // The day's part itself is no larger for them.
    await asWork('dance_find_mv', () => apiUsage.record('fixture', 'search.list', 2000, true));
    expect(await service.spare(100, 1, 'search', true)).toBe(false);
  });

  it('what visitors searched comes out of their own part first, also after a restart [F-M02-25]', async () => {
    const now = () => Date.parse('2026-12-28T10:00:00Z');
    server = await createTestServer({ app: { now } });
    await setSetting(server, 'search.rules', { dailyUnitBudget: 9000 });
    const { apiUsage, search: service, db } = server.ctx;
    for (let i = 0; i < 20; i += 1) await asWork('visitor', () => apiUsage.record('fixture', 'search.list', 100, true));
    await asWork('chart', () => apiUsage.record('fixture', 'search.list', 5800, true));
    // 7800 of 9000 are used, 5800 of them by the program.
    expect(await service.spare(101, 1)).toBe(true);
    const restarted = new ApiUsageService(db, now);
    await restarted.warmUp();
    expect(restarted.visitorSearchesToday('fixture')).toBe(20);
    await asWork('chart', () => apiUsage.record('fixture', 'search.list', 200, true));
    expect(await service.spare(101, 1)).toBe(false);
  });

  it('can be switched off by the operator without affecting "add by link"', async () => {
    server = await createTestServer();
    await setSetting(server, 'features', { search: false });
    const off = await search(server, 'neon skyline');
    expect(off.status).toBe(403);
    expect(off.body.error.code).toBe('FEATURE_DISABLED');
    const home = await get<{ quickSearches: string[]; popular: Video[] }>(server, '/api/search/home?country=KR');
    expect(home.status).toBe(200);
    expect(home.body).toMatchObject({ quickSearches: [], popular: [] });
    expect((await get(server, '/api/videos/ERR100notfd')).status).toBe(200);
    await setSetting(server, 'features', { addByLink: false });
    expect((await get<ErrorBody>(server, '/api/videos/ERR100notfd')).body.error.code).toBe('FEATURE_DISABLED');
  });

  it('offers quick searches of the country profile and popular songs for the start screen [F-M02-09]', async () => {
    server = await createTestServer();
    const kr = await get<{ country: string; quickSearches: string[]; popular: Video[]; search: { state: string; sample: boolean } }>(server, '/api/search/home?country=kr');
    expect(kr.status).toBe(200);
    expect(kr.body.country).toBe('KR');
    expect(kr.body.quickSearches).toEqual(expect.arrayContaining(['발라드', '트로트']));
    expect(kr.body.popular.length).toBeGreaterThan(0);
    expect(kr.body.search).toEqual({ state: 'ready', sample: true });
    const none = await get<{ country: null; quickSearches: string[] }>(server, '/api/search/home');
    expect(none.body.country).toBeNull();
    expect(none.body.quickSearches).toEqual(expect.arrayContaining(['pop hits']));
    expect((await get(server, '/api/search/home?country=KOREA')).status).toBe(400);
  });

  it('the quick searches follow the screen language; the country keeps its own list when it is in that language [F-M02-09]', async () => {
    const s = (server = await createTestServer());
    const quick = async (query: string) => (await get<{ quickSearches: string[]; popular: Video[] }>(s, `/api/search/home?${query}`)).body;
    // Korean screen in the US: the Korean list, the songs of the US.
    expect((await quick('country=US&lang=ko')).quickSearches).toEqual(expect.arrayContaining(['발라드', '트로트']));
    // English screen in Korea: the English list.
    expect((await quick('country=KR&lang=en')).quickSearches).toEqual(expect.arrayContaining(['pop hits']));
    // Spanish screen in Mexico: Mexico's own Spanish list, not Spain's.
    expect((await quick('country=MX&lang=es')).quickSearches).toEqual(expect.arrayContaining(['rancheras']));
    expect((await quick('country=KR&lang=ko')).quickSearches).toEqual(expect.arrayContaining(['발라드']));
    // A language without a list of its own: the English one. An unknown language: the country's list.
    expect((await quick('country=KR&lang=he')).quickSearches).toEqual(expect.arrayContaining(['pop hits']));
    expect((await quick('country=KR&lang=xx')).quickSearches).toEqual(expect.arrayContaining(['발라드']));
    // The popular songs follow the country, whatever the language.
    expect((await quick('country=KR&lang=en')).popular.map((video) => video.videoId)).toEqual((await quick('country=KR&lang=ko')).popular.map((video) => video.videoId));
  });

  it('looks up a single video for "add by link" [F-M02-08]', async () => {
    server = await createTestServer();
    const found = await get<{ video: Video; known: boolean; playable: boolean; reason: string | null }>(server, '/api/videos/BLOCKEDauto?country=KR');
    expect(found.status).toBe(200);
    expect(found.body).toMatchObject({ known: true, playable: true, reason: null, video: { videoId: 'BLOCKEDauto', kind: 'karaoke', durationSec: 60 } });
    expect((await get<{ playable: boolean; reason: string }>(server, '/api/videos/fxnoembed01')).body).toMatchObject({ playable: false, reason: 'not_embeddable' });
    expect((await get<{ playable: boolean; reason: string }>(server, '/api/videos/fxregionKR1?country=KR')).body).toMatchObject({ playable: false, reason: 'region_blocked' });
    expect((await get<{ playable: boolean }>(server, '/api/videos/fxregionKR1?country=US')).body.playable).toBe(true);
    // Operator search filters (length, excluded words) do not apply to a link the user chose.
    expect((await get<{ playable: boolean }>(server, '/api/videos/fxlongloop1')).body.playable).toBe(true);
    expect((await get<{ playable: boolean }>(server, '/api/videos/fxreaction1')).body.playable).toBe(true);

    const missing = await get<ErrorBody>(server, '/api/videos/doesnotexi1');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('SEARCH_VIDEO_NOT_FOUND');
    for (const bad of ['/api/videos/a', '/api/videos/has%20space00', `/api/videos/${'x'.repeat(40)}`, '/api/videos/BLOCKEDauto?country=xyz']) {
      expect((await get(server, bad)).status, bad).toBe(400);
    }
  });

  it('gives the operator a ranking preview with the score of every result, behind the admin login [F-M02-06]', async () => {
    server = await createTestServer();
    expect((await get(server, '/api/admin/search/status')).status).toBe(401);
    expect((await get(server, '/api/admin/search/preview?q=x')).status).toBe(401);
    const admin = await server.admin();
    const preview = (await admin({ method: 'GET', url: `/api/admin/search/preview?q=${encodeURIComponent('neon skyline')}&country=US` })).json() as {
      results: Array<{ video: Video; score: number; parts: { tier: number; title: number; artist: number; region: number } }>;
      steps: unknown[];
    };
    expect(preview.results.map((entry) => entry.video.kind)).toEqual(['karaoke', 'karaoke', 'lyrics', 'official_mv', 'other']);
    expect(preview.results[0]!.parts).toEqual({ tier: 100, title: 30, artist: 0, region: 6, verified: 0 });
    expect(preview.results[0]!.score).toBe(136);
    expect(preview.steps).toHaveLength(2);
    expect((await admin({ method: 'GET', url: '/api/admin/search/preview?q=' })).statusCode).toBe(400);
  });
  it('lists a channel\'s most viewed videos for the playback test, behind the admin login, from the cache the second time [F-M03-10]', async () => {
    server = await createTestServer();
    expect((await get(server, '/api/admin/playtest/list?channel=UCfxplayertest')).status).toBe(401);
    const admin = await server.admin();
    type List = { channelId: string; channelTitle: string; cached: boolean; sample: boolean; unitsToday: number; videos: Array<{ videoId: string; title: string; viewCount: number | null; embeddable: boolean | null }> };
    const first = (await admin({ method: 'GET', url: '/api/admin/playtest/list?channel=UCfxplayertest' })).json() as List;
    expect(first).toMatchObject({ channelId: 'UCfxplayertest', channelTitle: 'Player Test Lab [sample]', cached: false, sample: true });
    expect(first.videos.length).toBeGreaterThanOrEqual(10);
    expect(first.videos.every((video) => video.videoId !== 'fxlivenow01')).toBe(true); // live broadcasts are left out
    expect(first.videos.find((video) => video.videoId === 'fxnoembed01')?.embeddable).toBe(false); // listed, not filtered
    const units = first.unitsToday;
    expect(units).toBeGreaterThanOrEqual(100);

    const again = (await admin({ method: 'GET', url: '/api/admin/playtest/list?channel=UCfxplayertest' })).json() as List;
    expect(again.cached).toBe(true);
    expect(again.unitsToday).toBe(units);

    // The channel can be named by one of its videos.
    const byVideo = (await admin({ method: 'GET', url: '/api/admin/playtest/list?video=fxreaction1&max=5' })).json() as List;
    expect(byVideo.channelId).toBe('UCfxplayertest');
    expect(byVideo.videos.length).toBeLessThanOrEqual(5);

    expect((await admin({ method: 'GET', url: '/api/admin/playtest/list' })).statusCode).toBe(400);
    expect((await admin({ method: 'GET', url: '/api/admin/playtest/list?channel=nope' })).statusCode).toBe(400);
    expect((await admin({ method: 'GET', url: '/api/admin/playtest/list?channel=UCfxplayertest&video=fxreaction1' })).statusCode).toBe(400);
    expect((await admin({ method: 'GET', url: '/api/admin/playtest/list?video=zzzzzzzzzzz' })).statusCode).toBe(404);
  });
});

// ---- The real YouTube provider code against recorded / documented API answers (no network) ----

interface FakeCall {
  url: URL;
  key: string | undefined;
}

function fakeYouTubeApi(handler: (url: URL) => { status?: number; body: unknown }) {
  const calls: FakeCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, key: (init?.headers as Record<string, string> | undefined)?.['X-Goog-Api-Key'] });
    const answer = handler(url);
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const item = (id: string, title: string, channelTitle = 'Channel') => ({
  id,
  snippet: { title, channelId: `UC${id}`, channelTitle, liveBroadcastContent: 'none' },
  contentDetails: { duration: 'PT3M20S' },
  status: { embeddable: true, privacyStatus: 'public' },
  statistics: { viewCount: '100' },
});
const CATALOG = [
  item('kkkkkkkkkk1', '[노래방] Yesterday - Sample Band (Karaoke)'),
  item('kkkkkkkkkk2', 'Sample Band - Yesterday (Karaoke Version)'),
  item('kkkkkkkkkk3', 'Yesterday - Sample Band 반주'),
  item('kkkkkkkkkk4', 'Yesterday (Instrumental)'),
  item('lllllllllll', 'Sample Band - Yesterday (Lyrics)'),
];
const workingApi = (url: URL) => {
  if (url.hostname === 'www.youtube.com') return { body: { title: 'Labelled by oEmbed', author_name: 'Some Channel' } };
  if (url.pathname.endsWith('/search')) return { body: { items: CATALOG.map((video) => ({ id: { videoId: video.id } })) } };
  const ids = url.searchParams.get('id')?.split(',') ?? [];
  if (url.searchParams.get('chart')) return { body: { items: CATALOG.slice(0, 2) } };
  return { body: { items: CATALOG.filter((video) => ids.includes(video.id)) } };
};
const TEST_KEY = 'integration-test-key';
const youtubeEnv = { SEARCH_PROVIDER: 'youtube', YOUTUBE_API_KEY: TEST_KEY };
const errorLogCodes = async (s: TestServer) => (await s.ctx.errorLog.list({ limit: 50 })).map((entry) => entry.code);

describe('M02 start screen with the YouTube music chart (API answers stubbed) [F-M02-09]', () => {
  it('the popular list leaves out reactions, teasers and dance practice; covers and live clips go after the songs', async () => {
    const chart = [
      item('ppppppppp01', 'Love TWO', 'Roy Kim - Topic'),
      item('ppppppppp06', 'FUERZA REGIDA - POR MUJERES CÓMO TÚ (LIVE SESSION)', 'FUERZA REGIDA'),
      item('ppppppppp02', '머무르 - 꿈꾸던 어른이 되었나요? 원곡자 등장?! 노래 한 소절에 난리 난 주변 반응ㄷㄷ', '빡다혜dahye'),
      item('ppppppppp03', 'HANA / Special Dance Break', 'HANA official'),
      item('ppppppppp04', '星街すいせい - ビビデバ / THE FIRST TAKE', 'THE FIRST TAKE'),
      item('ppppppppp05', 'Sample Band - Yesterday (Official Teaser)', 'Sample Band'),
    ];
    const api = fakeYouTubeApi((url) => (url.searchParams.get('chart') ? { body: { items: chart } } : workingApi(url)));
    server = await createTestServer({ env: youtubeEnv, app: { fetch: api.fetchImpl } });
    const home = (await get<{ popular: Video[] }>(server, '/api/search/home?country=KR&lang=ko')).body;
    // Non-songs are gone; the live session goes after the songs.
    expect(home.popular.map((video) => video.videoId)).toEqual(['ppppppppp01', 'ppppppppp04', 'ppppppppp06']);
    // An auto-generated channel names the singer, so "find the karaoke version" searches song and singer.
    expect(home.popular[0]).toMatchObject({ songTitle: 'Love TWO', artist: 'Roy Kim' });
  });
});

describe('M02 search API with the YouTube provider (API answers stubbed) [F-M02-07]', () => {
  it('searches through the YouTube Data API, sending the key only in a header', async () => {
    const api = fakeYouTubeApi(workingApi);
    server = await createTestServer({ env: youtubeEnv, app: { fetch: api.fetchImpl } });
    expect((await get<{ search: unknown }>(server, '/api/config')).body.search).toEqual({ state: 'ready', sample: false });

    const result = await search(server, 'yesterday', 'KR');
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ sample: false, cached: false, partial: false });
    expect(result.body.results.map((video) => video.kind)).toEqual(['karaoke', 'karaoke', 'karaoke', 'karaoke', 'lyrics']);
    expect(result.body.results[0]!.videoId).toBe('kkkkkkkkkk1');

    expect(api.calls.map((call) => call.url.pathname)).toEqual(['/youtube/v3/search', '/youtube/v3/videos']);
    expect(api.calls[0]!.url.searchParams.get('q')).toBe('yesterday 노래방');
    expect(api.calls[0]!.url.searchParams.get('regionCode')).toBe('KR');
    for (const call of api.calls) {
      expect(call.key).toBe(TEST_KEY);
      expect(call.url.toString()).not.toContain(TEST_KEY);
    }
    expect(result.raw).not.toContain(TEST_KEY);
    expect(unitsToday(server, 'youtube')).toBe(101);

    // China has a keyword profile but is not a region the API knows: no regionCode is sent.
    await search(server, 'yesterday', 'CN');
    expect(api.calls.at(-2)!.url.searchParams.has('regionCode')).toBe(false);
    expect(api.calls.at(-2)!.url.searchParams.get('q')).toBe('yesterday 伴奏');
  });

  it('without an API key: says "not configured", calls nothing, and songs can still be added by link [F-M02-08]', async () => {
    const api = fakeYouTubeApi(workingApi);
    server = await createTestServer({ env: { SEARCH_PROVIDER: 'youtube', YOUTUBE_API_KEY: '' }, app: { fetch: api.fetchImpl } });
    expect((await get<{ search: unknown }>(server, '/api/config')).body.search).toEqual({ state: 'not_configured', sample: false });

    for (let i = 0; i < 3; i += 1) {
      const result = await search(server, 'yesterday');
      expect(result.status).toBe(503);
      expect(result.body.error).toMatchObject({ code: 'SEARCH_PROVIDER_NOT_CONFIGURED' });
    }
    expect(api.calls).toHaveLength(0);
    // A missing key is a known state, not an error flood in the operator's log.
    expect(await errorLogCodes(server)).toEqual([]);

    const home = await get<{ quickSearches: string[]; popular: Video[]; search: { state: string } }>(server, '/api/search/home?country=KR');
    expect(home.status).toBe(200);
    expect(home.body.popular).toEqual([]);
    expect(home.body.quickSearches.length).toBeGreaterThan(0);
    expect(home.body.search.state).toBe('not_configured');

    const link = await get<{ video: Video; known: boolean; playable: boolean }>(server, '/api/videos/dQw4w9WgXcQ');
    expect(link.status).toBe(200);
    expect(link.body).toMatchObject({ known: false, playable: true, video: { videoId: 'dQw4w9WgXcQ', title: 'Labelled by oEmbed', channelTitle: 'Some Channel', durationSec: null } });
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]!.url.origin + api.calls[0]!.url.pathname).toBe('https://www.youtube.com/oembed');
    // The label is remembered; a second lookup does not ask again.
    await get(server, '/api/videos/dQw4w9WgXcQ');
    expect(api.calls).toHaveLength(1);
  });

  it('without a key and without a label source the link is still accepted with an empty title', async () => {
    server = await createTestServer({ env: { SEARCH_PROVIDER: 'youtube', YOUTUBE_API_KEY: '' } });
    const link = await get<{ video: Video; known: boolean }>(server, '/api/videos/dQw4w9WgXcQ');
    expect(link.status).toBe(200);
    expect(link.body).toMatchObject({ known: false, video: { videoId: 'dQw4w9WgXcQ', title: '', kind: 'other' } });
  });

  it('a rejected key is reported once, the provider is left alone for a while, and nothing internal leaks', async () => {
    let now = Date.UTC(2026, 0, 10, 12);
    const api = fakeYouTubeApi(() => ({
      status: 400,
      body: { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', errors: [{ reason: 'badRequest' }], details: [{ reason: 'API_KEY_INVALID' }] } },
    }));
    server = await createTestServer({ env: youtubeEnv, app: { fetch: api.fetchImpl, now: () => now } });
    const first = await search(server, 'yesterday');
    expect(first.status).toBe(503);
    expect(first.body.error.code).toBe('SEARCH_PROVIDER_NOT_CONFIGURED');
    expect(first.raw).not.toMatch(/API_KEY_INVALID|API key not valid|integration-test-key/);
    expect(api.calls).toHaveLength(1);

    await search(server, 'yesterday');
    await search(server, 'another song');
    expect(api.calls).toHaveLength(1);
    expect((await get<{ search: { state: string } }>(server, '/api/config')).body.search.state).toBe('not_configured');
    // The log is written after the answer (it never delays it): wait for it.
    await expect.poll(() => errorLogCodes(server!)).toEqual(['SEARCH_PROVIDER_NOT_CONFIGURED']);
    const logged = (await server.ctx.errorLog.list({ limit: 5 }))[0]!;
    expect(JSON.stringify(logged.context)).toContain('API_KEY_INVALID');
    expect(JSON.stringify(logged)).not.toContain(TEST_KEY);

    // After the pause the provider is tried again.
    now += 6 * 60_000;
    await search(server, 'yesterday');
    expect(api.calls).toHaveLength(2);
  });

  it('an exhausted provider quota is reported as such and cached searches keep working', async () => {
    let quotaLeft = true;
    const api = fakeYouTubeApi((url) =>
      quotaLeft ? workingApi(url) : { status: 403, body: { error: { code: 403, message: 'quota', errors: [{ domain: 'youtube.quota', reason: 'quotaExceeded' }] } } },
    );
    server = await createTestServer({ env: youtubeEnv, app: { fetch: api.fetchImpl } });
    expect((await search(server, 'yesterday')).status).toBe(200);
    quotaLeft = false;
    const blocked = await search(server, 'something new');
    expect(blocked.status).toBe(503);
    expect(blocked.body.error).toMatchObject({ code: 'SEARCH_QUOTA_EXCEEDED' });
    const calls = api.calls.length;
    await search(server, 'something else');
    expect(api.calls).toHaveLength(calls);
    expect((await get<{ search: { state: string } }>(server, '/api/config')).body.search.state).toBe('quota_exceeded');
    const cached = await search(server, 'yesterday');
    expect(cached.status).toBe(200);
    expect(cached.body.cached).toBe(true);
    // The log is written after the answer (it never delays it): wait for it.
    await expect.poll(() => errorLogCodes(server!)).toEqual(['SEARCH_QUOTA_EXCEEDED']);
  });

  it('a provider outage is a retryable error and the next search tries again', async () => {
    let down = true;
    const api = fakeYouTubeApi((url) => (down ? { status: 500, body: { error: { code: 500, message: 'backend error' } } } : workingApi(url)));
    server = await createTestServer({ env: youtubeEnv, app: { fetch: api.fetchImpl } });
    const failed = await search(server, 'yesterday');
    expect(failed.status).toBe(502);
    expect(failed.body.error).toMatchObject({ code: 'SEARCH_PROVIDER_ERROR', retryable: true });
    expect((await get<{ search: { state: string } }>(server, '/api/config')).body.search.state).toBe('ready');
    down = false;
    expect((await search(server, 'yesterday')).status).toBe(200);
    // The outage was logged once for the operator.
    // The log is written after the answer (it never delays it): wait for it.
    await expect.poll(() => errorLogCodes(server!)).toEqual(['SEARCH_PROVIDER_ERROR']);
    const usage = await server.ctx.apiUsage.list(1);
    expect(usage.find((row) => row.endpoint === 'search.list')).toMatchObject({ calls: 2, errors: 1 });
  });

  it('looks up links through the provider when it is available', async () => {
    const api = fakeYouTubeApi(workingApi);
    server = await createTestServer({ env: youtubeEnv, app: { fetch: api.fetchImpl } });
    const found = await get<{ video: Video; known: boolean }>(server, '/api/videos/kkkkkkkkkk2');
    expect(found.body).toMatchObject({ known: true, video: { title: 'Sample Band - Yesterday (Karaoke Version)', kind: 'karaoke', durationSec: 200, artist: 'Sample Band', songTitle: 'Yesterday' } });
    expect((await get(server, '/api/videos/zzzzzzzzzzz')).status).toBe(404);
    expect(api.calls.every((call) => call.url.hostname === 'www.googleapis.com')).toBe(true);
  });
});

describe('popular music of every country (D-202) [F-M02-23]', () => {
  const HOUR = 3_600_000;
  type Home = { popular: Video[]; search: { state: string } };
  const start = async (charts: Record<string, Array<ReturnType<typeof item>>>) => {
    const clock = { now: Date.parse('2026-12-28T09:00:00Z') };
    const state = { failure: null as null | { status: number; body: unknown } };
    const api = fakeYouTubeApi((url) => {
      if (!url.searchParams.get('chart')) return state.failure && url.pathname.endsWith('/search') ? state.failure : workingApi(url);
      return state.failure ?? { body: { items: charts[url.searchParams.get('regionCode') ?? 'US'] ?? [] } };
    });
    server = await createTestServer({ env: youtubeEnv, app: { fetch: api.fetchImpl, now: () => clock.now } });
    const s = server;
    const home = async (country: string) => (await get<Home>(s, `/api/search/home?country=${country}`)).body;
    return { s, clock, state, api, ids: async (country: string) => (await home(country)).popular.map((video) => video.videoId), home, charts: () => api.calls.filter((call) => call.url.searchParams.get('chart')).length };
  };
  const JP = [item('jjjjjjjjj01', 'Singer A - Song A')];
  const US = [item('uuuuuuuuu01', 'Singer B - Song B')];
  const quotaUsedUp = { status: 403, body: { error: { code: 403, message: 'quota', errors: [{ reason: 'quotaExceeded', domain: 'youtube.quota' }] } } };

  it('is there when the searches of the day are used up, also for a country nobody asked for yet', async () => {
    const { s, ids, home, state } = await start({ JP, US });
    await setSetting(s, 'search.rules', { dailyUnitBudget: 101 });
    await search(s, 'yesterday');
    expect((await search(s, 'something else')).status).toBe(503);
    expect(await home('JP')).toMatchObject({ popular: [{ videoId: 'jjjjjjjjj01' }], search: { state: 'quota_exceeded' } });
    // YouTube itself refusing searches does not stop the charts either.
    await setSetting(s, 'search.rules', { dailyUnitBudget: 9000 });
    state.failure = quotaUsedUp;
    expect((await search(s, 'one more')).status).toBe(503);
    state.failure = null;
    expect(await ids('US')).toEqual(['uuuuuuuuu01']);
  });

  it('keeps the last list while it cannot be read, and takes a new one after three hours', async () => {
    const charts: Record<string, Array<ReturnType<typeof item>>> = { JP, US };
    const { s, ids, clock, state, charts: read } = await start(charts);
    expect(await ids('JP')).toEqual(['jjjjjjjjj01']);
    clock.now += 2 * HOUR;
    await ids('jp');
    expect(read()).toBe(1);
    clock.now += 48 * HOUR;
    state.failure = quotaUsedUp;
    await s.ctx.search.prune();
    expect(await ids('JP')).toEqual(['jjjjjjjjj01']);
    await s.ctx.search.clearCache();
    expect(await ids('JP')).toEqual(['jjjjjjjjj01']);
    state.failure = null;
    clock.now += HOUR;
    // An empty answer does not take the list away.
    charts.JP = [];
    await s.ctx.search.popularMusic('JP');
    expect(await ids('JP')).toEqual(['jjjjjjjjj01']);
    charts.JP = [item('jjjjjjjjj02', 'Singer A - Song C')];
    clock.now += 4 * HOUR;
    await s.ctx.search.popularMusic('JP');
    expect(await ids('JP')).toEqual(['jjjjjjjjj02']);
    // YouTube data is not kept longer than 30 days without a new reading.
    clock.now += 31 * 24 * HOUR;
    state.failure = quotaUsedUp;
    expect(await ids('JP')).toEqual([]);
  });

  it('is read ahead of the first visitor, and a country without a chart gets the worldwide one', async () => {
    const { s, ids, state } = await start({ JP, US, TW: [item('ttttttttt01', 'Singer D - Song D')] });
    await s.ctx.search.readPopularAhead();
    state.failure = quotaUsedUp;
    expect(await ids('JP')).toEqual(['jjjjjjjjj01']);
    expect(await ids('CN')).toEqual(['ttttttttt01']);
    expect(await ids('VN')).toEqual(['uuuuuuuuu01']);
    // Not read yet is not "no chart": no other country's music in its place.
    expect(await ids('SE')).toEqual([]);
  });
});
