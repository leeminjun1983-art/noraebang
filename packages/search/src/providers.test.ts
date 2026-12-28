import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_KEYWORD_PROFILES,
  DEFAULT_SEARCH_RULES,
  SEARCH_ERRORS,
  classifyVideo,
  containsKeyword,
  defaultSearchRules,
  profileFor,
  runSearch,
  tokenize,
  type ProviderResult,
  type SearchProvider,
} from './index';
import { KeywordProfilesSchema, SearchRulesSchema } from './schemas';
import {
  FIXTURE_SONGS,
  FIXTURE_VIDEOS,
  classifyYouTubeError,
  createFixtureProvider,
  createYouTubeProvider,
  parseIsoDuration,
  toRawVideo,
  youtubeErrorReasons,
} from './server';

const KEY = 'test-key-not-a-real-one';

interface Call {
  url: URL;
  headers: Record<string, string>;
}

/** A fake `fetch` that answers from a list of responses and records what was requested. */
function fakeFetch(responses: Array<{ status?: number; body: unknown } | Error>) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: new URL(String(input)), headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)) });
    const next = responses.shift();
    if (!next) throw new Error('unexpected extra call');
    if (next instanceof Error) throw next;
    return new Response(typeof next.body === 'string' ? next.body : JSON.stringify(next.body), { status: next.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const searchBody = (...ids: string[]) => ({ items: ids.map((videoId) => ({ id: { videoId } })) });
const videoItem = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  snippet: { title: `Title ${id}`, channelId: 'UCchannel', channelTitle: 'Channel', liveBroadcastContent: 'none' },
  contentDetails: { duration: 'PT3M33S' },
  status: { embeddable: true, privacyStatus: 'public' },
  statistics: { viewCount: '1234' },
  ...extra,
});
// Error bodies as the YouTube Data API returns them (the first two were recorded from the live API).
const invalidKeyBody = {
  error: {
    code: 400,
    message: 'API key not valid. Please pass a valid API key.',
    errors: [{ message: 'API key not valid. Please pass a valid API key.', domain: 'global', reason: 'badRequest' }],
    status: 'INVALID_ARGUMENT',
    details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID', domain: 'googleapis.com' }],
  },
};
const noKeyBody = { error: { code: 403, message: 'Method doesn\'t allow unregistered callers.', errors: [{ reason: 'forbidden' }], status: 'PERMISSION_DENIED', details: [{ reason: 'ACCESS_DENIED' }] } };
const quotaBody = { error: { code: 403, message: 'The request cannot be completed because you have exceeded your quota.', errors: [{ domain: 'youtube.quota', reason: 'quotaExceeded' }] } };

describe('M02 YouTube provider: requests', () => {
  it('searches embeddable videos, then loads their details in the same order', async () => {
    const { fetchImpl, calls } = fakeFetch([
      { body: searchBody('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc') },
      { body: { items: [videoItem('ccccccccccc'), videoItem('aaaaaaaaaaa', { contentDetails: { duration: 'PT1H2M3S', regionRestriction: { blocked: ['de', 'KR'] } } })] } },
    ]);
    const usage: Array<[string, number, boolean]> = [];
    const provider = createYouTubeProvider({ apiKey: KEY, fetch: fetchImpl, regionCodes: ['KR', 'US'], onUsage: (...entry) => usage.push(entry) });
    expect(provider).toMatchObject({ id: 'youtube', configured: true, cost: { search: 101, videos: 1, popular: 1 } });

    const result = await provider.search({ query: '아리랑 노래방', regionCode: 'kr', maxResults: 25 });

    expect(calls).toHaveLength(2);
    const [search, details] = calls as [Call, Call];
    expect(search.url.origin + search.url.pathname).toBe('https://www.googleapis.com/youtube/v3/search');
    expect(Object.fromEntries(search.url.searchParams)).toEqual({
      part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: '25', q: '아리랑 노래방', fields: 'items(id(videoId))', regionCode: 'KR',
    });
    expect(details.url.pathname).toBe('/youtube/v3/videos');
    expect(details.url.searchParams.get('id')).toBe('aaaaaaaaaaa,bbbbbbbbbbb,ccccccccccc');
    expect(details.url.searchParams.get('part')).toBe('snippet,contentDetails,status,statistics');

    // The video missing from the details answer (deleted / private) is dropped; order follows the search.
    expect(result.videos.map((video) => video.videoId)).toEqual(['aaaaaaaaaaa', 'ccccccccccc']);
    expect(result.videos[0]).toEqual({
      videoId: 'aaaaaaaaaaa', title: 'Title aaaaaaaaaaa', channelId: 'UCchannel', channelTitle: 'Channel', durationSec: 3723,
      embeddable: true, blockedIn: ['DE', 'KR'], allowedIn: null, viewCount: 1234, live: false,
    });
    expect(result.units).toBe(101);
    expect(usage).toEqual([['search.list', 100, true], ['videos.list', 1, true]]);
  });

  it('lists a channel\'s most viewed videos over two pages, most viewed first, without filtering by embedding', async () => {
    const first = Array.from({ length: 50 }, (_, i) => `a${String(i).padStart(10, '0')}`);
    const second = Array.from({ length: 50 }, (_, i) => `b${String(i).padStart(10, '0')}`);
    const { fetchImpl, calls } = fakeFetch([
      { body: { ...searchBody(...first), nextPageToken: 'PAGE2' } },
      { body: searchBody(...second) },
      { body: { items: first.map((id) => videoItem(id)) } },
      { body: { items: second.map((id) => videoItem(id)) } },
    ]);
    const usage: Array<[string, number, boolean]> = [];
    const provider = createYouTubeProvider({ apiKey: KEY, fetch: fetchImpl, onUsage: (...entry) => usage.push(entry) });
    expect(provider.cost.channelPage).toBe(101);

    const result = await provider.channelTop('UCchannel', 100);

    expect(calls).toHaveLength(4);
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ part: 'snippet', type: 'video', channelId: 'UCchannel', order: 'viewCount', maxResults: '50', fields: 'nextPageToken,items(id(videoId))' });
    expect(calls[1]!.url.searchParams.get('pageToken')).toBe('PAGE2');
    expect(result.videos.map((video) => video.videoId)).toEqual([...first, ...second]);
    expect(result.units).toBe(202);
    expect(usage.map(([label]) => label)).toEqual(['search.list(channel)', 'search.list(channel)', 'videos.list', 'videos.list']);
  });

  it('asks for one page only when the channel has no more videos or fewer are wanted', async () => {
    const few = fakeFetch([{ body: searchBody('aaaaaaaaaaa', 'bbbbbbbbbbb') }, { body: { items: [videoItem('aaaaaaaaaaa'), videoItem('bbbbbbbbbbb')] } }]);
    const result = await createYouTubeProvider({ apiKey: KEY, fetch: few.fetchImpl }).channelTop('UCchannel', 100);
    expect(few.calls).toHaveLength(2);
    expect(result.videos).toHaveLength(2);

    const ids = Array.from({ length: 50 }, (_, i) => `c${String(i).padStart(10, '0')}`);
    const ten = fakeFetch([{ body: { ...searchBody(...ids), nextPageToken: 'MORE' } }, { body: { items: ids.slice(0, 10).map((id) => videoItem(id)) } }]);
    const short = await createYouTubeProvider({ apiKey: KEY, fetch: ten.fetchImpl }).channelTop('UCchannel', 10);
    expect(ten.calls).toHaveLength(2);
    expect(ten.calls[1]!.url.searchParams.get('id')!.split(',')).toHaveLength(10);
    expect(short.videos).toHaveLength(10);

    const empty = fakeFetch([{ body: { items: [] } }]);
    expect(await createYouTubeProvider({ apiKey: KEY, fetch: empty.fetchImpl }).channelTop('UCchannel', 100)).toEqual({ videos: [], units: 100 });
  });

  it('reads a channel\'s newest uploads through its uploads playlist: three cheap calls for 50 videos', async () => {
    const ids = ['aaaaaaaaaaa', 'bbbbbbbbbbb'];
    const { fetchImpl, calls } = fakeFetch([
      { body: { items: [{ snippet: { title: 'Sing Along Channel' }, contentDetails: { relatedPlaylists: { uploads: 'UUchannel' } } }] } },
      { body: { items: ids.map((videoId) => ({ contentDetails: { videoId } })) } },
      { body: { items: ids.map((id) => videoItem(id)) } },
    ]);
    const usage: Array<[string, number, boolean]> = [];
    const provider = createYouTubeProvider({ apiKey: KEY, fetch: fetchImpl, onUsage: (...entry) => usage.push(entry) });
    const result = await provider.channelUploads('UCchannel', 50);
    expect(calls.map((call) => call.url.pathname)).toEqual(['/youtube/v3/channels', '/youtube/v3/playlistItems', '/youtube/v3/videos']);
    expect(calls[0]!.url.searchParams.get('id')).toBe('UCchannel');
    expect(calls[1]!.url.searchParams.get('playlistId')).toBe('UUchannel');
    expect(result.channelTitle).toBe('Sing Along Channel');
    expect(result.videos.map((video) => video.videoId)).toEqual(ids);
    expect(result.units).toBe(3);
    expect(usage).toEqual([['channels.list', 1, true], ['playlistItems.list', 1, true], ['videos.list', 1, true]]);

    // A channel that does not exist: one call, nothing listed.
    const none = fakeFetch([{ body: { items: [] } }]);
    expect(await createYouTubeProvider({ apiKey: KEY, fetch: none.fetchImpl }).channelUploads('UCnone', 50)).toEqual({ videos: [], units: 1, channelTitle: '', end: true });
    expect(none.calls).toHaveLength(1);
  });

  it('reads only the names of a channel\'s videos, page by page, and tells where to read on', async () => {
    const page = (id: string, next?: string) => ({ body: { ...(next ? { nextPageToken: next } : {}), items: [{ snippet: { title: `Song ${id}`, resourceId: { videoId: id } } }] } });
    const channel = { body: { items: [{ contentDetails: { relatedPlaylists: { uploads: 'UUchannel' } } }] } };
    const { fetchImpl, calls } = fakeFetch([channel, page('aaaaaaaaaaa', 'P2'), page('bbbbbbbbbbb', 'P3'), channel, page('ccccccccccc')]);
    const provider = createYouTubeProvider({ apiKey: KEY, fetch: fetchImpl });
    expect(await provider.channelTitles('UCchannel', 2)).toEqual({ titles: [{ videoId: 'aaaaaaaaaaa', title: 'Song aaaaaaaaaaa' }, { videoId: 'bbbbbbbbbbb', title: 'Song bbbbbbbbbbb' }], next: 'P3', units: 3 });
    expect(await provider.channelTitles('UCchannel', 2, 'P3')).toEqual({ titles: [{ videoId: 'ccccccccccc', title: 'Song ccccccccccc' }], next: '', units: 2 });
    expect(calls[4]!.url.searchParams.get('pageToken')).toBe('P3');
  });

  it('sends the API key in a header and never in the URL [F-M18-03]', async () => {
    const { fetchImpl, calls } = fakeFetch([{ body: searchBody('aaaaaaaaaaa') }, { body: { items: [videoItem('aaaaaaaaaaa')] } }, { body: { items: [] } }, { body: { items: [] } }]);
    const provider = createYouTubeProvider({ apiKey: `  ${KEY}  `, fetch: fetchImpl });
    await provider.search({ query: 'song', regionCode: null, maxResults: 5 });
    await provider.videos(['aaaaaaaaaaa']);
    await provider.popular('US', 5);
    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call.headers['X-Goog-Api-Key']).toBe(KEY);
      expect(call.url.toString()).not.toContain(KEY);
      expect(call.url.searchParams.has('key')).toBe(false);
    }
  });

  it('omits the region for countries the API does not know and retries without it when rejected', async () => {
    const first = fakeFetch([{ body: searchBody() }]);
    await createYouTubeProvider({ apiKey: KEY, fetch: first.fetchImpl, regionCodes: ['KR'] }).search({ query: 'song', regionCode: 'CN', maxResults: 5 });
    expect(first.calls[0]!.url.searchParams.has('regionCode')).toBe(false);

    const usage: Array<[string, number, boolean]> = [];
    const second = fakeFetch([
      { status: 400, body: { error: { code: 400, message: 'Invalid region code', errors: [{ reason: 'invalidRegionCode', location: 'regionCode' }] } } },
      { body: searchBody() },
    ]);
    const result = await createYouTubeProvider({ apiKey: KEY, fetch: second.fetchImpl, onUsage: (...entry) => usage.push(entry) }).search({ query: 'song', regionCode: 'XK', maxResults: 5 });
    expect(second.calls.map((call) => call.url.searchParams.get('regionCode'))).toEqual(['XK', null]);
    expect(result).toEqual({ videos: [], units: 200 });
    // A refused search is one of the day's searches too.
    expect(usage).toEqual([['search.list', 100, false], ['search.list', 100, true]]);
  });

  it('loads video details in batches of 50 and ignores malformed ids', async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `v${String(i).padStart(10, '0')}`);
    const { fetchImpl, calls } = fakeFetch([{ body: { items: ids.slice(0, 50).map((id) => videoItem(id)) } }, { body: { items: ids.slice(50).map((id) => videoItem(id)) } }]);
    const result = await createYouTubeProvider({ apiKey: KEY, fetch: fetchImpl }).videos([...ids, 'bad id', '', ids[0]!]);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url.searchParams.get('id')!.split(',')).toHaveLength(50);
    expect(result.videos).toHaveLength(60);
    expect(result.units).toBe(2);
    const none = fakeFetch([]);
    expect(await createYouTubeProvider({ apiKey: KEY, fetch: none.fetchImpl }).videos(['nope'])).toEqual({ videos: [], units: 0 });
  });

  it('reads the music chart of a country; a missing chart is an empty list', async () => {
    const ok = fakeFetch([{ body: { items: [videoItem('aaaaaaaaaaa'), { id: 'broken' }] } }]);
    const result = await createYouTubeProvider({ apiKey: KEY, fetch: ok.fetchImpl }).popular('jp', 12);
    expect(Object.fromEntries(ok.calls[0]!.url.searchParams)).toMatchObject({ chart: 'mostPopular', videoCategoryId: '10', regionCode: 'JP', maxResults: '12' });
    expect(result.videos.map((video) => video.videoId)).toEqual(['aaaaaaaaaaa']);
    const missing = fakeFetch([{ status: 400, body: { error: { code: 400, errors: [{ reason: 'videoChartNotFound' }] } } }]);
    expect(await createYouTubeProvider({ apiKey: KEY, fetch: missing.fetchImpl }).popular('ZW', 12)).toEqual({ videos: [], units: 1 });
  });
});

describe('M02 YouTube provider: answers and failures [F-M02-07]', () => {
  it('parses ISO-8601 lengths', () => {
    expect(parseIsoDuration('PT3M33S')).toBe(213);
    expect(parseIsoDuration('PT1H')).toBe(3600);
    expect(parseIsoDuration('P1DT1S')).toBe(86_401);
    expect(parseIsoDuration('PT45S')).toBe(45);
    expect(parseIsoDuration('P0D')).toBeNull();
    expect(parseIsoDuration('soon')).toBeNull();
    expect(parseIsoDuration(undefined)).toBeNull();
  });

  it('maps video details defensively', () => {
    expect(toRawVideo(videoItem('aaaaaaaaaaa', { status: { privacyStatus: 'private' } }))).toBeNull();
    expect(toRawVideo({ id: 'not valid!' })).toBeNull();
    expect(toRawVideo(null)).toBeNull();
    expect(toRawVideo({ id: 'aaaaaaaaaaa' })).toEqual({
      videoId: 'aaaaaaaaaaa', title: '', channelId: '', channelTitle: '', durationSec: null, embeddable: null, blockedIn: null, allowedIn: null, viewCount: null, live: false,
    });
    const live = toRawVideo(videoItem('aaaaaaaaaaa', { snippet: { title: 'x'.repeat(999), liveBroadcastContent: 'live' }, status: { embeddable: false }, contentDetails: { duration: 'P0D', regionRestriction: { allowed: ['JP', 5, 'usa'] } } }))!;
    expect(live).toMatchObject({ live: true, embeddable: false, durationSec: null, allowedIn: ['JP'] });
    expect(live.title).toHaveLength(300);
  });

  it('recognises why the API refused a call', () => {
    expect(youtubeErrorReasons(invalidKeyBody)).toEqual(['INVALID_ARGUMENT', 'badRequest', 'API_KEY_INVALID']);
    expect(classifyYouTubeError(400, invalidKeyBody)).toBe('not_configured');
    expect(classifyYouTubeError(403, noKeyBody)).toBe('not_configured');
    expect(classifyYouTubeError(403, quotaBody)).toBe('quota');
    expect(classifyYouTubeError(403, { error: { errors: [{ reason: 'accessNotConfigured' }] } })).toBe('not_configured');
    expect(classifyYouTubeError(403, { error: { errors: [{ reason: 'rateLimitExceeded' }] } })).toBe('rate');
    expect(classifyYouTubeError(429, null)).toBe('rate');
    expect(classifyYouTubeError(400, { error: { message: 'Invalid value for regionCode' } })).toBe('region');
    expect(classifyYouTubeError(400, { error: { errors: [{ reason: 'invalidSearchFilter' }] } })).toBe('upstream');
    expect(classifyYouTubeError(500, 'oops')).toBe('upstream');
    expect(youtubeErrorReasons('not json')).toEqual([]);
  });

  it('reports a missing or rejected key as "not configured" without calling or leaking it', async () => {
    const unused = fakeFetch([]);
    const without = createYouTubeProvider({ apiKey: '   ', fetch: unused.fetchImpl });
    expect(without.configured).toBe(false);
    await expect(without.search({ query: 'song', regionCode: null, maxResults: 5 })).rejects.toMatchObject({ code: SEARCH_ERRORS.SEARCH_PROVIDER_NOT_CONFIGURED, status: 503 });
    expect(unused.calls).toHaveLength(0);

    const usage: Array<[string, number, boolean]> = [];
    const rejected = fakeFetch([{ status: 400, body: invalidKeyBody }]);
    const error = await createYouTubeProvider({ apiKey: KEY, fetch: rejected.fetchImpl, onUsage: (...entry) => usage.push(entry) })
      .search({ query: 'song', regionCode: null, maxResults: 5 })
      .then(
        () => Promise.reject(new Error('the call should have failed')),
        (e: unknown) => e as Error & { code: string; toJSON(): unknown; cause?: unknown },
      );
    expect(error).toMatchObject({ code: SEARCH_ERRORS.SEARCH_PROVIDER_NOT_CONFIGURED, status: 503, retryable: false });
    expect(usage).toEqual([['search.list', 0, false]]);
    // The browser-facing payload has no upstream details; the server log gets them through `cause`.
    expect(JSON.stringify(error.toJSON())).not.toMatch(/API_KEY_INVALID|googleapis|test-key/);
    expect(error.cause).toMatchObject({ provider: 'youtube', status: 400, reasons: expect.arrayContaining(['API_KEY_INVALID']) });
    expect(JSON.stringify(error.cause)).not.toContain(KEY);
  });

  it('maps quota, rate limit, server errors, network failures and timeouts to stable codes', async () => {
    const run = async (response: { status?: number; body: unknown } | Error, timeoutMs?: number, fetchOverride?: typeof fetch) => {
      const { fetchImpl } = fakeFetch([response]);
      return createYouTubeProvider({ apiKey: KEY, fetch: fetchOverride ?? fetchImpl, timeoutMs }).search({ query: 'song', regionCode: null, maxResults: 5 }).catch((e: unknown) => e);
    };
    expect(await run({ status: 403, body: quotaBody })).toMatchObject({ code: SEARCH_ERRORS.SEARCH_QUOTA_EXCEEDED, status: 503, retryable: false });
    expect(await run({ status: 429, body: {} })).toMatchObject({ code: SEARCH_ERRORS.SEARCH_PROVIDER_ERROR, status: 503, retryable: true });
    expect(await run({ status: 500, body: 'Internal error' })).toMatchObject({ code: SEARCH_ERRORS.SEARCH_PROVIDER_ERROR, status: 502, retryable: true });
    expect(await run({ status: 400, body: { error: { errors: [{ reason: 'invalidSearchFilter' }] } } })).toMatchObject({ code: SEARCH_ERRORS.SEARCH_PROVIDER_ERROR, retryable: false });
    expect(await run({ status: 200, body: 'not json at all' })).toMatchObject({ code: SEARCH_ERRORS.SEARCH_PROVIDER_ERROR });
    expect(await run(new TypeError('fetch failed'))).toMatchObject({ code: SEARCH_ERRORS.SEARCH_PROVIDER_ERROR, status: 502, retryable: true });
    const hanging = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))) as typeof fetch;
    expect(await run({ body: {} }, 20, hanging)).toMatchObject({ code: SEARCH_ERRORS.SEARCH_PROVIDER_ERROR, status: 504, retryable: true });
  });

  it('[F-M12-91] a look-up of 1 unit without an answer is asked once more, a search is not: its units may be gone (D-200)', async () => {
    let calls = 0;
    const usage: string[] = [];
    const slowFirst = ((_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      if (calls > 1) return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
      return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    }) as typeof fetch;
    const provider = createYouTubeProvider({ apiKey: KEY, fetch: slowFirst, timeoutMs: 20, onUsage: (endpoint, units, ok) => usage.push(`${endpoint} ${units} ${ok}`) });
    expect(await provider.videos(['aBcDeFgHiJk'])).toEqual({ videos: [], units: 1 });
    expect(usage).toEqual(['videos.list 0 false', 'videos.list 1 true']);
    calls = 0;
    await expect(provider.search({ query: 'song', regionCode: null, maxResults: 5 })).rejects.toMatchObject({ status: 504 });
    expect(calls).toBe(1);
  });

  it('lets the caller cancel a request', async () => {
    const controller = new AbortController();
    const hanging = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))) as typeof fetch;
    const pending = createYouTubeProvider({ apiKey: KEY, fetch: hanging }).search({ query: 'song', regionCode: null, maxResults: 5 }, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('M02 sample provider (development and tests)', () => {
  const provider = createFixtureProvider();
  const search = async (query: string, maxResults = 25) => (await provider.search({ query, regionCode: null, maxResults })).videos.map((video) => video.title);

  it('has a valid catalog: unique 11-character ids, no real karaoke brand names', () => {
    const ids = FIXTURE_VIDEOS.map((video) => video.videoId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{11}$/);
    expect(FIXTURE_VIDEOS.length).toBeGreaterThan(FIXTURE_SONGS.length * 3);
    const brands = [...DEFAULT_KEYWORD_PROFILES.flatMap((profile) => profile.brands), ...DEFAULT_SEARCH_RULES.trustedChannels.map((channel) => channel.value)];
    for (const video of FIXTURE_VIDEOS) {
      const tokens = tokenize(`${video.title} ${video.channelTitle}`);
      for (const brand of brands) expect(containsKeyword(tokens, tokens.join(''), brand), `${brand} in ${video.title}`).toBe(false);
    }
  });

  it('finds songs by title, by performer and by both', async () => {
    expect(await search('아리랑 노래방')).toEqual(expect.arrayContaining(['아리랑 - 민요 (노래방 반주)']));
    expect((await search('아리랑 노래방'))[0]).toBe('아리랑 - 민요 (노래방 반주)');
    const byArtist = await search('하늘소리');
    expect(byArtist.length).toBeGreaterThanOrEqual(8);
    expect(byArtist.every((title) => title.includes('하늘소리'))).toBe(true);
    const both = await search('달무리 밴드 별빛 정류장');
    expect(both.length).toBeGreaterThan(0);
    expect(both.every((title) => title.includes('달무리 밴드') && title.includes('별빛 정류장'))).toBe(true);
    expect(await search('zzzz qqqq')).toEqual([]);
  });

  it('finds songs of other countries whatever the query language [F-M02-02]', async () => {
    expect((await search('arirang')).some((title) => title.includes('아리랑'))).toBe(true);
    expect((await search('사쿠라 사쿠라')).some((title) => title.includes('さくらさくら'))).toBe(true);
    expect((await search('어메이징 그레이스 노래방')).some((title) => title.includes('Amazing Grace'))).toBe(true);
    expect((await search('kalinka')).some((title) => title.includes('Калинка'))).toBe(true);
  });

  it('tolerates typos and spacing [F-M02-03]', async () => {
    expect((await search('amazng grace karaoke'))[0]).toContain('Amazing Grace');
    expect((await search('별빛정류장'))[0]).toContain('별빛 정류장');
    expect((await search('twinkletwinkle little star'))[0]).toContain('Twinkle Twinkle Little Star');
    expect((await search('아리량')).some((title) => title.includes('아리랑'))).toBe(true);
  });

  it('answers details, popular lists and reports quota units like the real API', async () => {
    const usage: Array<[string, number, boolean]> = [];
    const counted = createFixtureProvider({ onUsage: (...entry) => usage.push(entry) });
    expect((await counted.search({ query: 'amazing grace', regionCode: 'US', maxResults: 3 }))).toMatchObject({ units: 101, videos: { length: 3 } });
    const details = await counted.videos(['ERR100notfd', 'unknownid00', 'BLOCKEDauto']);
    expect(details.videos.map((video) => video.videoId)).toEqual(['ERR100notfd', 'BLOCKEDauto']);
    expect(details.units).toBe(1);
    const popular = await counted.popular('KR', 6);
    expect(popular.videos.length).toBeGreaterThan(0);
    expect(popular.videos.length).toBeLessThanOrEqual(6);
    expect(usage.map(([endpoint, units]) => `${endpoint}=${units}`)).toEqual(['search.list=100', 'videos.list=1', 'videos.list=1', 'videos.list(chart)=1']);
    // Results are plain provider data without the catalog's private fields.
    expect(Object.keys(details.videos[0]!).sort()).toEqual(['allowedIn', 'blockedIn', 'channelId', 'channelTitle', 'durationSec', 'embeddable', 'live', 'title', 'videoId', 'viewCount']);
  });

  it('works end to end with the engine: karaoke first, unplayable videos hidden [F-M02-05]', async () => {
    const asFetcher = (p: SearchProvider) => async (step: { query: string; regionCode: string | null }) => {
      const result: ProviderResult = await p.search({ query: step.query, regionCode: step.regionCode, maxResults: 25 });
      return { videos: result.videos, cached: false };
    };
    const deps = { profiles: DEFAULT_KEYWORD_PROFILES, rules: defaultSearchRules(), fetchStep: asFetcher(provider) };
    const outcome = await runSearch({ query: 'neon skyline', country: 'US' }, deps);
    expect(outcome.results.map((video) => video.kind)).toEqual(['karaoke', 'karaoke', 'lyrics', 'official_mv', 'other']);
    expect(outcome.results[0]).toMatchObject({ songTitle: 'Neon Skyline', artist: 'Aurora Lane' });

    const korea = await runSearch({ query: 'player test', country: 'KR' }, deps);
    const ids = korea.results.map((video) => video.videoId);
    expect(ids).toEqual(expect.arrayContaining(['ERR100notfd', 'BLOCKEDauto', 'fxnolength1']));
    for (const hidden of ['fxnoembed01', 'fxregionKR1', 'fxonlyJP001', 'fxlivenow01', 'fxlongloop1', 'fxreaction1']) expect(ids, hidden).not.toContain(hidden);
    const japan = await runSearch({ query: 'player test', country: 'JP' }, deps);
    expect(japan.results.map((video) => video.videoId)).toEqual(expect.arrayContaining(['fxregionKR1', 'fxonlyJP001']));
    // Every sample title is classified as the variant it was written as.
    const us = profileFor('US', DEFAULT_KEYWORD_PROFILES);
    for (const video of FIXTURE_VIDEOS) {
      if (video.variant === 'special') continue;
      const expected = video.variant === 'karaoke' || video.variant === 'karaoke2' ? 'karaoke' : video.variant === 'official' ? 'official_mv' : video.variant;
      expect(classifyVideo(video, us), video.title).toBe(expected);
    }
  });
});

describe('M02 search settings schemas [F-M02-06]', () => {
  it('parse {} into the complete defaults, with fresh copies each time', () => {
    const rules = SearchRulesSchema.parse({});
    expect(rules).toEqual(defaultSearchRules());
    expect(SearchRulesSchema.parse({}).trustedChannels).not.toBe(rules.trustedChannels);
    const profiles = KeywordProfilesSchema.parse({});
    expect(profiles.profiles.map((profile) => profile.country)).toEqual(DEFAULT_KEYWORD_PROFILES.map((profile) => profile.country));
    expect(KeywordProfilesSchema.parse({}).profiles).not.toBe(profiles.profiles);
    expect(Object.isFrozen(rules)).toBe(false);
  });

  it('keep partial edits and fill the rest with defaults', () => {
    const rules = SearchRulesSchema.parse({ kindWeights: { lyrics: 70 }, excludeKeywords: [' medley '], trustedChannels: [{ value: 'My Karaoke' }], cacheTtlHours: 0 });
    expect(rules.kindWeights).toEqual({ karaoke: 100, lyrics: 70, official_mv: 40, other: 10 });
    expect(rules.excludeKeywords).toEqual(['medley']);
    expect(rules.trustedChannels).toEqual([{ match: 'name', value: 'My Karaoke', countries: [] }]);
    expect(rules.cacheTtlHours).toBe(0);
    expect(rules.maxResults).toBe(20);
  });

  it('reject values that would break the search', () => {
    const issues = (input: unknown) => {
      const result = SearchRulesSchema.safeParse(input);
      return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
    };
    expect(issues({ maxProviderCalls: 0 })).toEqual(['maxProviderCalls']);
    expect(issues({ maxProviderCalls: 9 })).toEqual(['maxProviderCalls']);
    expect(issues({ cacheTtlHours: 721 })).toEqual(['cacheTtlHours']);
    expect(issues({ minDurationSec: 600, maxDurationSec: 300 })).toEqual(['minDurationSec']);
    expect(issues({ kindWeights: { karaoke: -1 } })).toEqual(['kindWeights.karaoke']);
    expect(issues({ trustedChannels: [{ match: 'url', value: 'x' }] })).toEqual(['trustedChannels.0.match']);
    expect(issues({ trustedChannels: [{ value: 'x', countries: ['kr'] }] })).toEqual(['trustedChannels.0.countries.0']);
    expect(issues({ excludeKeywords: ['   '] })).toEqual(['excludeKeywords.0']);
    expect(issues({ maxResults: 2.5 })).toEqual(['maxResults']);

    const profileIssues = (input: unknown) => {
      const result = KeywordProfilesSchema.safeParse(input);
      return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
    };
    const profile = { country: 'KR', karaoke: ['노래방'] };
    expect(profileIssues({ profiles: [profile] })).toEqual([]);
    expect(KeywordProfilesSchema.parse({ profiles: [profile] }).profiles[0]).toEqual({ country: 'KR', karaoke: ['노래방'], brands: [], lyrics: [], quickSearches: [] });
    expect(profileIssues({ profiles: [profile, profile] })).toEqual(['profiles.1.country']);
    expect(profileIssues({ profiles: [{ country: 'Korea', karaoke: ['x'] }] })).toEqual(['profiles.0.country']);
    expect(profileIssues({ profiles: [{ country: 'KR', karaoke: [] }] })).toEqual(['profiles.0.karaoke']);
    expect(profileIssues({ profiles: [] })).toEqual([]);
  });
});
