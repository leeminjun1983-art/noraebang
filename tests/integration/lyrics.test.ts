import type { PronunciationResources } from '@gk/pronunciation/engine';
import { createNodeResources } from '@gk/pronunciation/server';
import type { Video } from '@gk/shared-types';
import { afterEach, describe, expect, it } from 'vitest';
import type { LicensedLyricsProvider, LyricsProviderQuery, LyricsResponse, ProviderLyrics } from '@gk/lyrics';
import type { LyricsPronunciation } from '@gk/pronunciation';
import { LyricsService, type LyricsAdminStatus, type LyricsDetail, type LyricsSummary } from '../../apps/server/src/services/lyrics';
import type { OverrideRecord, PronunciationAdminStatus, SuggestionRecord } from '../../apps/server/src/services/pronunciation';
import { createTestServer, type TestServer, type TestServerOptions } from '../support/server';

interface ErrorBody {
  error: { code: string; message: string; status?: number; retryable?: boolean; details?: unknown };
}

/** The real dictionaries, loaded once for the whole file (every test server would otherwise load its own copy). */
const dictionaries = createNodeResources();

const brokenDictionaries: PronunciationResources = {
  japanese: () => Promise.reject(new Error('dictionary file missing')),
  english: () => Promise.reject(new Error('dictionary file missing')),
  chinese: () => Promise.reject(new Error('dictionary file missing')),
};

let servers: TestServer[] = [];
afterEach(async () => {
  for (const server of servers) await server.close();
  servers = [];
});

async function start(options: TestServerOptions = {}): Promise<TestServer> {
  const server = await createTestServer({ ...options, app: { pronunciationResources: dictionaries, ...options.app } });
  servers.push(server);
  return server;
}

const get = async <T>(s: TestServer, url: string) => {
  const response = await s.app.inject({ method: 'GET', url });
  return { status: response.statusCode, body: response.json() as T, headers: response.headers };
};
const lyricsOf = (s: TestServer, query: Record<string, string>) => get<LyricsResponse & ErrorBody>(s, `/api/lyrics?${new URLSearchParams(query).toString()}`);
const pronounce = (s: TestServer, id: string, target: string) => get<LyricsPronunciation & ErrorBody>(s, `/api/lyrics/${encodeURIComponent(id)}/pronunciation?target=${target}`);
const suggest = (s: TestServer, id: string, payload: unknown, headers: Record<string, string> = {}) =>
  s.app.inject({ method: 'POST', url: `/api/lyrics/${encodeURIComponent(id)}/suggestions`, payload: payload as object, headers });

const setSetting = async (s: TestServer, key: string, value: unknown) => {
  const admin = await s.admin();
  const response = await admin({ method: 'PUT', url: `/api/admin/settings/${key}`, payload: { value } });
  expect(response.statusCode, response.body).toBe(200);
};

const VIDEO = 'dQw4w9WgXcQ';
const OTHER_VIDEO = 'aBcDeFgHiJk';

/** An original text written for these tests (no existing song). */
const OWN_LRC = `[ti:Paper Lantern Road]
[ar:Juno Vale]
[00:05.00]Lanterns on the river
[00:09.50]Carry all my wishes home
[00:14.00]
[00:15.20]Walk with me tonight`;

const registration = (overrides: Record<string, unknown> = {}) => ({
  title: 'Paper Lantern Road',
  artist: 'Juno Vale',
  language: 'en',
  lrc: OWN_LRC,
  rights: 'own-work',
  attribution: 'Words written by the operator of this service',
  rightsConfirmed: true,
  videoIds: [VIDEO],
  ...overrides,
});

describe('M05 lyrics: only words the service may show', () => {
  it('knows the built-in public-domain songs by their title and invents nothing for other songs [F-M05-06]', async () => {
    const server = await start();
    const arirang = await lyricsOf(server, { title: '아리랑', artist: '민요' });
    expect(arirang.status).toBe(200);
    expect(arirang.headers['cache-control']).toBe('no-store');
    expect(arirang.body.matchedBy).toBe('title');
    expect(arirang.body.lyrics).toMatchObject({ id: 'builtin:arirang', language: 'ko', synced: false, source: { kind: 'builtin', rights: 'public-domain' } });
    expect(arirang.body.lyrics!.source.attribution).not.toBe('');
    expect(arirang.body.lyrics!.lines[0]).toEqual({ timeMs: null, text: '아리랑 아리랑 아라리요' });

    // A song under copyright (here: an invented one from the sample catalog) has no lyrics — and no error.
    const commercial = await lyricsOf(server, { videoId: VIDEO, title: '별빛 정류장', artist: '하늘소리' });
    expect(commercial.status).toBe(200);
    expect(commercial.body).toEqual({ lyrics: null, matchedBy: null, pronunciation: null });

    // A title that only resembles a traditional song, or the traditional title sung by a named performer, is not matched.
    expect((await lyricsOf(server, { title: 'Sakura', artist: 'Some Band' })).body.lyrics).toBeNull();
    expect((await lyricsOf(server, { title: '아리랑 목동' })).body.lyrics).toBeNull();
    expect((await lyricsOf(server, { title: 'Amazing Grace (My Chains Are Gone)', artist: 'A Singer' })).body.lyrics).toBeNull();
    expect((await lyricsOf(server, {})).body.lyrics).toBeNull();
  });

  it('the songs of the sample catalog that are traditional get their lyrics from a search result', async () => {
    const server = await start();
    for (const [query, id] of [['아리랑', 'builtin:arirang'], ['さくらさくら', 'builtin:sakura-sakura'], ['Amazing Grace', 'builtin:amazing-grace'], ['茉莉花', 'builtin:molihua']] as const) {
      const found = await get<{ results: Video[] }>(server, `/api/search?q=${encodeURIComponent(query)}&country=KR`);
      const video = found.body.results[0]!;
      const lyrics = await lyricsOf(server, { videoId: video.videoId, title: video.songTitle || video.title, artist: video.artist });
      expect(lyrics.body.lyrics?.id, query).toBe(id);
    }
  });

  it('Japanese lyrics state the readings the songwriter chose; other languages keep 《 》 as written', async () => {
    const server = await start();
    const furusato = await lyricsOf(server, { title: 'ふるさと', artist: '唱歌' });
    const first = furusato.body.lyrics!.lines[0]!;
    expect(first.text).not.toMatch(/[《》｜]/);
    expect(first.readings!.length).toBeGreaterThan(0);
    for (const reading of first.readings!) {
      expect(first.text.slice(reading.start, reading.end)).not.toBe('');
      expect(reading.reading).toMatch(/^[ぁ-ゖー]+$/);
    }

    const admin = await server.admin();
    const created = await admin({
      method: 'POST', url: '/api/admin/lyrics',
      payload: registration({ title: '月光小巷', artist: '晴天乐队', language: 'zh', lrc: '我们唱《月光》\n小巷的风', videoIds: [OTHER_VIDEO] }),
    });
    expect(created.statusCode, created.body).toBe(201);
    const chinese = await lyricsOf(server, { videoId: OTHER_VIDEO });
    expect(chinese.body.lyrics!.lines.map((line) => line.text)).toEqual(['我们唱《月光》', '小巷的风']);
    expect(chinese.body.lyrics!.lines[0]!.readings).toBeUndefined();
  });

  it('the operator registers timed lyrics for a video, changes them and removes them [F-M05-08][F-M05-03]', async () => {
    const server = await start();
    const admin = await server.admin();
    expect((await lyricsOf(server, { videoId: VIDEO, title: 'Paper Lantern Road', artist: 'Juno Vale' })).body.lyrics).toBeNull();

    const created = await admin({ method: 'POST', url: '/api/admin/lyrics', payload: registration() });
    expect(created.statusCode, created.body).toBe(201);
    const detail = created.json<LyricsDetail>();
    expect(detail).toMatchObject({ title: 'Paper Lantern Road', language: 'en', synced: true, lineCount: 3, rights: 'own-work', videoIds: [VIDEO], readOnly: false });
    expect(detail.id).toMatch(/^lyr_[0-9a-f]{16}$/);

    const shown = await lyricsOf(server, { videoId: VIDEO, title: 'anything', artist: 'anyone' });
    expect(shown.body.matchedBy).toBe('video');
    expect(shown.body.lyrics).toMatchObject({
      id: detail.id, synced: true,
      source: { kind: 'operator', rights: 'own-work', attribution: 'Words written by the operator of this service' },
    });
    expect(shown.body.lyrics!.lines).toEqual([
      { timeMs: 5000, text: 'Lanterns on the river' },
      { timeMs: 9500, text: 'Carry all my wishes home' },
      { timeMs: 14000, text: '' },
      { timeMs: 15200, text: 'Walk with me tonight' },
    ]);
    // Another video with the same title does not get them: lyrics belong to the videos the operator named.
    expect((await lyricsOf(server, { videoId: OTHER_VIDEO, title: 'Paper Lantern Road', artist: 'Juno Vale' })).body.lyrics).toBeNull();

    const list = (await admin({ method: 'GET', url: '/api/admin/lyrics' })).json<{ status: { operatorCount: number; builtin: { enabled: boolean; songs: LyricsSummary[] }; licensedProvider: { configured: boolean } }; lyrics: LyricsSummary[] }>();
    expect(list.status.operatorCount).toBe(1);
    expect(list.status.licensedProvider.configured).toBe(false);
    expect(list.status.builtin.songs.map((song) => song.id)).toContain('builtin:arirang');
    expect(list.lyrics.map((entry) => entry.id)).toEqual([detail.id]);

    // The stored text can be read back in the same format and edited.
    const read = (await admin({ method: 'GET', url: `/api/admin/lyrics/${detail.id}` })).json<LyricsDetail>();
    expect(read.lrc).toContain('[00:05.00]Lanterns on the river');
    const updated = await admin({
      method: 'PUT', url: `/api/admin/lyrics/${detail.id}`,
      payload: registration({ lrc: 'Lanterns on the river\nCarry all my wishes home', videoIds: [OTHER_VIDEO] }),
    });
    expect(updated.statusCode, updated.body).toBe(200);
    expect(updated.json<LyricsDetail>()).toMatchObject({ synced: false, lineCount: 2, videoIds: [OTHER_VIDEO] });
    expect((await lyricsOf(server, { videoId: VIDEO })).body.lyrics).toBeNull();
    // Lyrics without timing are still shown, marked as not synced [F-M05-04].
    const plain = await lyricsOf(server, { videoId: OTHER_VIDEO });
    expect(plain.body.lyrics).toMatchObject({ synced: false });
    expect(plain.body.lyrics!.lines.every((line) => line.timeMs === null)).toBe(true);

    const audit = (await admin({ method: 'GET', url: '/api/admin/audit?limit=20' })).json<{ entries: Array<{ action: string; target: string }> }>();
    expect(audit.entries.filter((entry) => entry.target === detail.id).map((entry) => entry.action)).toEqual(['lyrics.update', 'lyrics.create']);

    expect((await admin({ method: 'DELETE', url: `/api/admin/lyrics/${detail.id}` })).statusCode).toBe(200);
    expect((await lyricsOf(server, { videoId: OTHER_VIDEO })).body.lyrics).toBeNull();
    expect((await admin({ method: 'GET', url: `/api/admin/lyrics/${detail.id}` })).statusCode).toBe(404);
    expect((await admin({ method: 'DELETE', url: `/api/admin/lyrics/${detail.id}` })).statusCode).toBe(404);
  });

  it('refuses to store lyrics without a confirmed right to show them [F-M05-06]', async () => {
    const server = await start();
    const admin = await server.admin();
    const attempts: Array<[string, Record<string, unknown>]> = [
      ['no confirmation', { rightsConfirmed: undefined }],
      ['confirmation that is not exactly true', { rightsConfirmed: 'yes' }],
      ['unknown basis', { rights: 'found-on-the-internet' }],
      ['no basis', { rights: '' }],
      ['no credit line', { attribution: ' ' }],
    ];
    for (const [name, change] of attempts) {
      const response = await admin({ method: 'POST', url: '/api/admin/lyrics', payload: registration(change) });
      expect(response.statusCode, name).toBe(400);
      expect(response.json<ErrorBody>().error.code, name).toBe('LYRICS_LICENSE_REQUIRED');
    }
    const badText = await admin({ method: 'POST', url: '/api/admin/lyrics', payload: registration({ lrc: '[00:01.00]\n[00:02.00]  ' }) });
    expect(badText.statusCode).toBe(400);
    expect(badText.json<ErrorBody>().error.code).toBe('LYRICS_INVALID_LRC');
    const badVideo = await admin({ method: 'POST', url: '/api/admin/lyrics', payload: registration({ videoIds: ['not a video id'] }) });
    expect(badVideo.statusCode).toBe(400);

    // Nothing was stored, and nothing is shown.
    expect((await server.db.query('SELECT id FROM lyrics')).length).toBe(0);
    expect((await server.db.query('SELECT video_id FROM lyrics_videos')).length).toBe(0);
    expect((await lyricsOf(server, { videoId: VIDEO })).body.lyrics).toBeNull();

    // Visitors cannot register lyrics at all.
    const anonymous = await server.app.inject({ method: 'POST', url: '/api/admin/lyrics', headers: { 'x-gk-csrf': '1' }, payload: registration() });
    expect(anonymous.statusCode).toBe(401);
    for (const url of [
      '/api/admin/lyrics', '/api/admin/pronunciation/status', '/api/admin/pronunciation/overrides', '/api/admin/pronunciation/suggestions',
      '/api/admin/pronunciation/lines?lyricsId=builtin:arirang&target=latin',
    ]) {
      expect((await server.app.inject({ method: 'GET', url })).statusCode, url).toBe(401);
    }
  });

  it('a built-in song can be bound to a video whose title does not name it, and the built-in songs can be switched off', async () => {
    const server = await start();
    const admin = await server.admin();
    expect((await lyricsOf(server, { videoId: VIDEO, title: 'Karaoke night vol. 3' })).body.lyrics).toBeNull();
    const bound = await admin({ method: 'PUT', url: `/api/admin/lyrics/bindings/${VIDEO}`, payload: { lyricsId: 'builtin:auld-lang-syne' } });
    expect(bound.statusCode, bound.body).toBe(200);
    expect((await lyricsOf(server, { videoId: VIDEO, title: 'Karaoke night vol. 3' })).body).toMatchObject({ matchedBy: 'video', lyrics: { id: 'builtin:auld-lang-syne' } });
    expect((await admin({ method: 'PUT', url: `/api/admin/lyrics/bindings/${VIDEO}`, payload: { lyricsId: 'builtin:no-such-song' } })).statusCode).toBe(404);
    expect((await admin({ method: 'PUT', url: `/api/admin/lyrics/bindings/${VIDEO}`, payload: { lyricsId: 'lyr_0000000000000000' } })).statusCode).toBe(404);

    // Built-in songs are read-only in the dashboard.
    const builtin = (await admin({ method: 'GET', url: '/api/admin/lyrics/builtin%3Aauld-lang-syne' })).json<LyricsDetail>();
    expect(builtin).toMatchObject({ readOnly: true, videoIds: [VIDEO], rights: 'public-domain' });
    expect((await admin({ method: 'PUT', url: '/api/admin/lyrics/builtin%3Aauld-lang-syne', payload: registration() })).statusCode).toBe(400);
    expect((await admin({ method: 'DELETE', url: '/api/admin/lyrics/builtin%3Aauld-lang-syne' })).statusCode).toBe(400);

    await setSetting(server, 'lyrics.config', { builtinEnabled: false });
    expect((await lyricsOf(server, { videoId: VIDEO, title: 'Auld Lang Syne' })).body.lyrics).toBeNull();
    expect((await pronounce(server, 'builtin:auld-lang-syne', 'hangul')).status).toBe(404);
    await setSetting(server, 'lyrics.config', { builtinEnabled: true });

    expect((await admin({ method: 'DELETE', url: `/api/admin/lyrics/bindings/${VIDEO}` })).statusCode).toBe(200);
    expect((await admin({ method: 'DELETE', url: `/api/admin/lyrics/bindings/${VIDEO}` })).statusCode).toBe(404);
    expect((await lyricsOf(server, { videoId: VIDEO, title: 'Karaoke night vol. 3' })).body.lyrics).toBeNull();
  });

  it('with lyrics switched off, searching and adding songs keep working [F-M05-07]', async () => {
    const server = await start();
    await setSetting(server, 'features', { lyrics: false });
    const off = await lyricsOf(server, { title: '아리랑', artist: '민요' });
    expect(off.status).toBe(403);
    expect(off.body.error).toMatchObject({ code: 'FEATURE_DISABLED', details: { feature: 'lyrics' } });
    expect((await pronounce(server, 'builtin:arirang', 'latin')).status).toBe(403);

    const found = await get<{ results: Video[] }>(server, '/api/search?q=%EC%95%84%EB%A6%AC%EB%9E%91&country=KR');
    expect(found.status).toBe(200);
    expect(found.body.results.length).toBeGreaterThan(0);
    expect((await get<Video>(server, `/api/videos/${found.body.results[0]!.videoId}`)).status).toBe(200);
    expect((await get<{ features: { lyrics: boolean } }>(server, '/api/config')).body.features.lyrics).toBe(false);
  });

  it('answers wrong input with a clear error instead of failing', async () => {
    const server = await start();
    expect((await lyricsOf(server, { videoId: 'x y' })).status).toBe(400);
    expect((await lyricsOf(server, { title: 'x'.repeat(301) })).status).toBe(400);
    expect((await pronounce(server, 'builtin:no-such-song', 'latin')).status).toBe(404);
    expect((await pronounce(server, 'lyr_0000000000000000', 'latin')).status).toBe(404);
    expect((await pronounce(server, '../../etc/passwd', 'latin')).status).toBe(404);
    const badTarget = await pronounce(server, 'builtin:arirang', 'cyrillic');
    expect(badTarget.status).toBe(400);
    expect(badTarget.body.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('M05 lyrics: the place where a licensed lyrics provider is connected', () => {
  /** A provider that exists only in these tests. The words were written for them (no existing song). */
  const PROVIDER_SONG: ProviderLyrics = {
    ref: 'std-000731',
    title: '등불 길',
    artist: '주노 베일',
    language: 'ko',
    lines: [
      { timeMs: 5000, text: '강물 위에 등불 하나' },
      { timeMs: 9500, text: '내 소원을 싣고 가네' },
    ],
    rights: 'licensed',
    attribution: 'Lyrics licensed from Stand-in Lyrics (test provider)',
  };
  const PROVIDER_VIDEO = 'PrOvIdEr001';

  function standIn(answerFor: (query: LyricsProviderQuery, signal: AbortSignal) => Promise<unknown>) {
    const calls: LyricsProviderQuery[] = [];
    const provider: LicensedLyricsProvider = {
      id: 'stand-in',
      name: 'Stand-in Lyrics',
      find: (query, signal) => {
        calls.push(query);
        return answerFor(query, signal) as Promise<ProviderLyrics | null>;
      },
    };
    return { provider, calls };
  }
  const knowsOneSong = () => standIn((query) => Promise.resolve(query.videoId === PROVIDER_VIDEO || query.title === '등불 길' ? PROVIDER_SONG : null));
  /** What the server logged about the provider. Logging never makes the singer wait, so entries may arrive a moment after the answer. */
  const problems = async (s: TestServer) => (await s.ctx.errorLog.list({ source: 'server' })).filter((entry) => entry.module === 'M05').map((entry) => entry.code);
  const status = async (s: TestServer) => {
    const admin = await s.admin();
    return (admin({ method: 'GET', url: '/api/admin/lyrics' }).then((response) => response.json() as { status: LyricsAdminStatus })).then((body) => body.status);
  };

  it('without a provider nothing changes: the dashboard says that none is connected [F-M05-06]', async () => {
    const server = await start();
    expect((await status(server)).licensedProvider).toEqual({ configured: false, id: null, name: null, enabled: true });
    expect((await lyricsOf(server, { videoId: PROVIDER_VIDEO, title: '등불 길', artist: '주노 베일' })).body.lyrics).toBeNull();
  });

  it('is asked after the lyrics of the operator and before the built-in songs, and what it answers is shown with its credit line [F-M05-06]', async () => {
    const { provider, calls } = knowsOneSong();
    const server = await start({ app: { lyricsProvider: provider } });
    expect((await status(server)).licensedProvider).toEqual({ configured: true, id: 'stand-in', name: 'Stand-in Lyrics', enabled: true });

    const found = await lyricsOf(server, { videoId: PROVIDER_VIDEO, title: '등불 길', artist: '주노 베일' });
    expect(found.status).toBe(200);
    expect(found.body.matchedBy).toBe('provider');
    expect(found.body.lyrics).toMatchObject({
      title: '등불 길',
      language: 'ko',
      synced: true,
      lines: [{ timeMs: 5000, text: '강물 위에 등불 하나' }, { timeMs: 9500, text: '내 소원을 싣고 가네' }],
      source: { kind: 'provider', rights: 'licensed', attribution: 'Lyrics licensed from Stand-in Lyrics (test provider)' },
    });
    const id = found.body.lyrics!.id;
    expect(id).toMatch(/^prov_[0-9a-f]{16}$/);
    expect(calls).toEqual([{ videoId: PROVIDER_VIDEO, title: '등불 길', artist: '주노 베일' }]);

    // The same song again is answered from memory: the provider is not asked for every singer.
    expect((await lyricsOf(server, { videoId: PROVIDER_VIDEO, title: '등불 길', artist: '주노 베일' })).body.lyrics?.id).toBe(id);
    expect(calls).toHaveLength(1);

    // Pronunciation lyrics work for it like for any other lyrics.
    const latin = await pronounce(server, id, 'latin');
    expect(latin.status).toBe(200);
    expect(latin.body.lines.map((line) => line.text)).toEqual(['gangmul wie deungbul hana', 'nae sowoneul sitgo gane']);
    expect((await pronounce(server, id, 'latin')).body.lines).toEqual(latin.body.lines);

    // Nothing of the provider's lyrics is written to the database — neither the words nor conversions.
    expect((await server.db.query('SELECT id FROM lyrics')).length).toBe(0);
    expect((await server.db.query('SELECT key FROM pronunciation_cache')).length).toBe(0);

    // A song the provider does not have falls through to the built-in songs …
    const builtin = await lyricsOf(server, { title: '아리랑', artist: '민요' });
    expect(builtin.body.lyrics?.id).toBe('builtin:arirang');
    expect(builtin.body.matchedBy).toBe('title');
    // … and "none" is remembered too.
    await lyricsOf(server, { title: '아리랑', artist: '민요' });
    expect(calls).toHaveLength(2);

    // Lyrics the operator bound to the video come first: the provider is not even asked.
    const admin = await server.admin();
    const created = await admin({ method: 'POST', url: '/api/admin/lyrics', payload: registration({ videoIds: [PROVIDER_VIDEO] }) });
    expect(created.statusCode, created.body).toBe(201);
    const own = await lyricsOf(server, { videoId: PROVIDER_VIDEO, title: '등불 길', artist: '주노 베일' });
    expect(own.body.matchedBy).toBe('video');
    expect(own.body.lyrics?.title).toBe('Paper Lantern Road');
    expect(calls).toHaveLength(2);
    expect(await problems(server)).toEqual([]);
  });

  it('the operator can switch the provider off; its lyrics are gone at once', async () => {
    const { provider, calls } = knowsOneSong();
    const server = await start({ app: { lyricsProvider: provider } });
    const id = (await lyricsOf(server, { videoId: PROVIDER_VIDEO })).body.lyrics!.id;
    expect((await pronounce(server, id, 'latin')).status).toBe(200);

    await setSetting(server, 'lyrics.config', { builtinEnabled: true, providerEnabled: false });
    expect((await status(server)).licensedProvider).toMatchObject({ configured: true, enabled: false });
    expect((await lyricsOf(server, { videoId: PROVIDER_VIDEO })).body.lyrics).toBeNull();
    expect((await pronounce(server, id, 'latin')).status).toBe(404);
    expect(calls).toHaveLength(1);

    await setSetting(server, 'lyrics.config', { builtinEnabled: true, providerEnabled: true });
    expect((await lyricsOf(server, { videoId: PROVIDER_VIDEO })).body.lyrics?.id).toBe(id);
  });

  it('an answer that may not be shown is refused and reported — the singer gets the built-in lyrics or none [F-M05-06]', async () => {
    const unlicensed = standIn(() => Promise.resolve({ ...PROVIDER_SONG, rights: undefined }));
    const server = await start({ app: { lyricsProvider: unlicensed.provider } });
    const none = await lyricsOf(server, { videoId: PROVIDER_VIDEO, title: '등불 길', artist: '주노 베일' });
    expect(none.status).toBe(200);
    expect(none.body.lyrics).toBeNull();
    expect((await lyricsOf(server, { title: '아리랑' })).body.lyrics?.id).toBe('builtin:arirang');
    await expect.poll(() => problems(server)).toEqual(['LYRICS_PROVIDER_BAD_ANSWER']);
    const logged = (await server.ctx.errorLog.list({ source: 'server' })).find((entry) => entry.code === 'LYRICS_PROVIDER_BAD_ANSWER');
    expect(logged?.message).toBe('stand-in: no right to show the words is stated');

    for (const broken of [{ ...PROVIDER_SONG, attribution: '' }, { ...PROVIDER_SONG, ref: '' }, 'la la la', { ...PROVIDER_SONG, lines: [] }]) {
      const faulty = await start({ app: { lyricsProvider: standIn(() => Promise.resolve(broken)).provider } });
      expect((await lyricsOf(faulty, { videoId: PROVIDER_VIDEO })).body.lyrics, JSON.stringify(broken)).toBeNull();
      await expect.poll(() => problems(faulty)).toEqual(['LYRICS_PROVIDER_BAD_ANSWER']);
    }
  });

  it('a provider that fails or does not answer in time never reaches the singer [F-M05-07]', async () => {
    const failing = standIn(() => Promise.reject(new Error('503 from the provider')));
    const server = await start({ app: { lyricsProvider: failing.provider } });
    const answer = await lyricsOf(server, { title: 'Amazing Grace', artist: 'Traditional' });
    expect(answer.status).toBe(200);
    expect(answer.body.lyrics?.id).toBe('builtin:amazing-grace');
    expect((await lyricsOf(server, { videoId: PROVIDER_VIDEO })).body).toMatchObject({ lyrics: null, matchedBy: null });
    // Reported once, not once per request.
    await expect.poll(() => problems(server)).toEqual(['LYRICS_PROVIDER_FAILED']);
    // The same song is not asked again right away.
    await lyricsOf(server, { videoId: PROVIDER_VIDEO });
    expect(failing.calls).toHaveLength(2);
    expect(await problems(server)).toEqual(['LYRICS_PROVIDER_FAILED']);

    let aborted = false;
    const silent = standIn(
      (_query, signal) =>
        new Promise(() => {
          signal.addEventListener('abort', () => {
            aborted = true;
          });
        }),
    );
    const slow = await start({ app: { lyricsProvider: silent.provider, lyricsProviderTimeoutMs: 40 } });
    const started = Date.now();
    const late = await lyricsOf(slow, { videoId: PROVIDER_VIDEO, title: '아리랑' });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(late.status).toBe(200);
    expect(late.body.lyrics?.id).toBe('builtin:arirang');
    expect(aborted).toBe(true);
    await expect.poll(() => problems(slow)).toEqual(['LYRICS_PROVIDER_FAILED']);
  });

  it('refuses a provider with an id that cannot be used in logs and ids', async () => {
    const server = await start();
    const provider: LicensedLyricsProvider = { id: 'Bad Id!', name: 'x', find: () => Promise.resolve(null) };
    expect(() => new LyricsService(server.db, server.ctx.settings, { provider })).toThrow('Invalid lyrics provider id "Bad Id!"');
  });
});

describe('M06 pronunciation lyrics through the API', () => {
  it('tells what each script can offer, and shows the original where there is no converter [F-M06-07]', async () => {
    const server = await start();
    const korean = await lyricsOf(server, { title: '아리랑', artist: '민요' });
    expect(korean.body.pronunciation!.map((pair) => [pair.target, pair.level, pair.adapter])).toEqual([
      ['hangul', 'same', null],
      ['latin', 'supported', 'ko-latin'],
      ['katakana', 'limited', 'ko-katakana'],
    ]);
    // Every converter states its limits, so that the screen never has to promise accuracy [F-M06-13].
    for (const pair of korean.body.pronunciation!) if (pair.adapter) expect(pair.limits.length, pair.adapter).toBeGreaterThan(0);

    const english = await lyricsOf(server, { title: 'Amazing Grace', artist: 'Traditional' });
    expect(english.body.pronunciation!.map((pair) => [pair.target, pair.level])).toEqual([['hangul', 'supported'], ['latin', 'same'], ['katakana', 'unsupported']]);

    const unsupported = await pronounce(server, 'builtin:amazing-grace', 'katakana');
    expect(unsupported.status).toBe(200);
    expect(unsupported.body.support).toMatchObject({ level: 'unsupported', adapter: null });
    expect(unsupported.body.lines[0]).toEqual({ text: 'Amazing grace! How sweet the sound', coverage: 'none', guessed: [], corrected: false });

    const same = await pronounce(server, 'builtin:arirang', 'hangul');
    expect(same.body.support.level).toBe('same');
    expect(same.body.lines[0]).toMatchObject({ text: '아리랑 아리랑 아라리요', coverage: 'same' });
    // Neither needed a conversion, so nothing was stored.
    expect((await server.db.query('SELECT key FROM pronunciation_cache')).length).toBe(0);
  });

  it('converts the built-in songs with the six converters, line for line [F-M06-01][F-M06-02][F-M06-03][F-M06-04][F-M06-05][F-M06-06]', async () => {
    const server = await start();
    const first = async (id: string, target: string) => {
      const response = await pronounce(server, id, target);
      expect(response.status, `${id} ${target}`).toBe(200);
      const lyrics = await server.ctx.lyrics.get(id);
      expect(response.body.lines.length).toBe(lyrics!.lines.length);
      return response.body.lines[0]!.text;
    };
    expect(await first('builtin:sakura-sakura', 'hangul')).toBe('사쿠라 사쿠라');
    expect(await first('builtin:sakura-sakura', 'latin')).toBe('sakura sakura');
    expect(await first('builtin:arirang', 'latin')).toBe('arirang arirang arariyo');
    expect(await first('builtin:arirang', 'katakana')).toBe('アリラン アリラン アラリヨ');
    expect(await first('builtin:amazing-grace', 'hangul')).toBe('어메이징 그레이스! 하우 스위트 더 사운드');
    expect(await first('builtin:molihua', 'latin')).toBe('hǎo yì duǒ mò lì huā');

    // Readings stated in the lyrics win over the dictionary (故郷 is read ふるさと in this song).
    const furusato = await pronounce(server, 'builtin:furusato', 'latin');
    expect(furusato.body.lines[0]!.text).toBe('usagi oishi kano yama');
    expect(furusato.body.lines.map((line) => line.text).join('\n')).toContain('furusato');
    // Empty lines between verses stay empty lines.
    const blank = (await server.ctx.lyrics.get('builtin:furusato'))!.lines.findIndex((line) => line.text === '');
    expect(blank).toBeGreaterThan(0);
    expect(furusato.body.lines[blank]).toEqual({ text: '', coverage: 'same', guessed: [], corrected: false });
  });

  it('stores a conversion and serves it again without converting — even when the dictionaries are gone [F-M06-09]', async () => {
    const server = await start();
    const firstTime = await pronounce(server, 'builtin:amazing-grace', 'hangul');
    expect(firstTime.headers['x-cache']).toBe('MISS');
    const secondTime = await pronounce(server, 'builtin:amazing-grace', 'hangul');
    expect(secondTime.headers['x-cache']).toBe('HIT');
    expect(secondTime.body).toEqual(firstTime.body);
    expect((await server.db.query('SELECT key FROM pronunciation_cache')).length).toBe(1);

    // A restarted server whose dictionary cannot be loaded still serves what was stored.
    const restarted = await createTestServer({ db: server.db, app: { pronunciationResources: brokenDictionaries } });
    servers.unshift(restarted);
    const afterRestart = await pronounce(restarted, 'builtin:amazing-grace', 'hangul');
    expect(afterRestart.status).toBe(200);
    expect(afterRestart.headers['x-cache']).toBe('HIT');
    expect(afterRestart.body).toEqual(firstTime.body);

    // One stored conversion per lyrics and script; another script is another entry.
    await pronounce(server, 'builtin:arirang', 'latin');
    await pronounce(server, 'builtin:arirang', 'katakana');
    await pronounce(server, 'builtin:arirang', 'latin');
    const rows = await server.db.query<{ lyrics_id: string; target: string }>('SELECT lyrics_id, target FROM pronunciation_cache ORDER BY lyrics_id, target');
    expect(rows.map((row) => `${row.lyrics_id} ${row.target}`)).toEqual(['builtin:amazing-grace hangul', 'builtin:arirang katakana', 'builtin:arirang latin']);

    const admin = await server.admin();
    const status = (await admin({ method: 'GET', url: '/api/admin/pronunciation/status' })).json<PronunciationAdminStatus>();
    expect(status.storedConversions).toBe(3);
    expect(status.dictionaries.english).toBe(true);
    expect(status.adapters.map((adapter) => adapter.id)).toEqual(['ja-hangul', 'ja-latin', 'ko-latin', 'ko-katakana', 'en-hangul', 'zh-latin']);
    const cleared = (await admin({ method: 'POST', url: '/api/admin/pronunciation/cache/clear', payload: {} })).json<{ removed: number }>();
    expect(cleared.removed).toBe(3);
    expect((await pronounce(server, 'builtin:arirang', 'latin')).headers['x-cache']).toBe('MISS');
  });

  it('changing registered lyrics makes a new conversion', async () => {
    const server = await start();
    const admin = await server.admin();
    const created = (await admin({ method: 'POST', url: '/api/admin/lyrics', payload: registration() })).json<LyricsDetail>();
    const before = await pronounce(server, created.id, 'hangul');
    expect(before.body.lines[0]!.text).toBe('랜턴즈 온 더 리버');
    expect((await pronounce(server, created.id, 'hangul')).headers['x-cache']).toBe('HIT');
    await admin({ method: 'PUT', url: `/api/admin/lyrics/${created.id}`, payload: registration({ lrc: 'Walk with me tonight' }) });
    const after = await pronounce(server, created.id, 'hangul');
    expect(after.headers['x-cache']).toBe('MISS');
    expect(after.body.lines.map((line) => line.text)).toEqual(['워크 위드 미 투나이트']);
    expect((await server.db.query('SELECT key FROM pronunciation_cache WHERE lyrics_id = $1', [created.id])).length).toBe(1);
  });

  it('corrections by the operator are used before the converters [F-M06-10]', async () => {
    const server = await start();
    const admin = await server.admin();
    const original = await pronounce(server, 'builtin:amazing-grace', 'hangul');
    expect(original.body.lines[0]).toMatchObject({ text: '어메이징 그레이스! 하우 스위트 더 사운드', corrected: false });

    // One word, everywhere it is sung (the key is the word however it is capitalised).
    const word = await admin({
      method: 'PUT', url: '/api/admin/pronunciation/overrides',
      payload: { scope: 'word', language: 'en', target: 'hangul', source: 'Grace', replacement: '그레이쓰', note: 'house style' },
    });
    expect(word.statusCode, word.body).toBe(200);
    expect(word.json<OverrideRecord>()).toMatchObject({ scope: 'word', language: 'en', source: 'grace', replacement: '그레이쓰' });
    const withWord = await pronounce(server, 'builtin:amazing-grace', 'hangul');
    expect(withWord.headers['x-cache']).toBe('MISS');
    expect(withWord.body.lines[0]!.text).toBe('어메이징 그레이쓰! 하우 스위트 더 사운드');
    expect(withWord.body.lines.filter((line) => line.text.includes('그레이쓰')).length).toBeGreaterThan(2);
    expect(withWord.body.lines.some((line) => line.text.includes('그레이스'))).toBe(false);
    // The same word in another script is not touched.
    expect((await pronounce(server, 'builtin:arirang', 'latin')).body.lines[0]!.text).toBe('arirang arirang arariyo');

    // A whole line of one song, written by hand: it replaces the converted line wherever the line is sung.
    const line = await admin({
      method: 'PUT', url: '/api/admin/pronunciation/overrides',
      payload: { scope: 'line', lyricsId: 'builtin:arirang', target: 'latin', source: '아리랑 아리랑 아라리요', replacement: 'A-ri-rang, a-ri-rang, a-ra-ri-yo' },
    });
    expect(line.statusCode, line.body).toBe(200);
    const withLine = await pronounce(server, 'builtin:arirang', 'latin');
    const corrected = withLine.body.lines.filter((entry) => entry.corrected);
    expect(corrected.length).toBe(2);
    expect(corrected.every((entry) => entry.text === 'A-ri-rang, a-ri-rang, a-ra-ri-yo' && entry.coverage === 'full')).toBe(true);
    expect(withLine.body.lines[1]).toMatchObject({ text: 'arirang gogaero neomeoganda', corrected: false });

    // The dashboard lists the lines of a song next to what singers see now: the list a line correction is chosen from.
    type Listed = { support: { level: string }; lines: Array<{ index: number; original: string; shown: string; corrected: boolean }> };
    const listed = (await admin({ method: 'GET', url: '/api/admin/pronunciation/lines?lyricsId=builtin:arirang&target=latin' })).json<Listed>();
    expect(listed.support.level).toBe('supported');
    expect(listed.lines[0]).toEqual({ index: 0, original: '아리랑 아리랑 아라리요', shown: 'A-ri-rang, a-ri-rang, a-ra-ri-yo', corrected: true });
    expect(listed.lines[1]).toEqual({ index: 1, original: '아리랑 고개로 넘어간다', shown: 'arirang gogaero neomeoganda', corrected: false });
    expect(listed.lines.length).toBe(withLine.body.lines.length);
    // Readings written into Japanese lyrics are not part of the text a correction is stored under.
    const japanese = (await admin({ method: 'GET', url: '/api/admin/pronunciation/lines?lyricsId=builtin:furusato&target=hangul' })).json<Listed>();
    expect(japanese.lines.length).toBeGreaterThan(5);
    expect(japanese.lines.some((entry) => /[《》]/.test(entry.original))).toBe(false);
    expect((await admin({ method: 'GET', url: '/api/admin/pronunciation/lines?lyricsId=builtin:no-such-song&target=latin' })).statusCode).toBe(404);
    expect((await admin({ method: 'GET', url: '/api/admin/pronunciation/lines?lyricsId=builtin:arirang&target=cyrillic' })).statusCode).toBe(400);

    // Saving the same key again replaces the correction instead of adding a second one.
    const again = await admin({
      method: 'PUT', url: '/api/admin/pronunciation/overrides',
      payload: { scope: 'word', language: 'en', target: 'hangul', source: 'grace', replacement: '그레이스으' },
    });
    expect(again.json<OverrideRecord>().id).toBe(word.json<OverrideRecord>().id);
    const list = (await admin({ method: 'GET', url: '/api/admin/pronunciation/overrides' })).json<{ overrides: OverrideRecord[] }>();
    expect(list.overrides.length).toBe(2);
    expect((await admin({ method: 'GET', url: '/api/admin/pronunciation/overrides?scope=line' })).json<{ overrides: OverrideRecord[] }>().overrides.length).toBe(1);

    // Removing a correction brings the converter's own output back.
    expect((await admin({ method: 'DELETE', url: `/api/admin/pronunciation/overrides/${word.json<OverrideRecord>().id}` })).statusCode).toBe(200);
    expect((await pronounce(server, 'builtin:amazing-grace', 'hangul')).body.lines[0]!.text).toBe('어메이징 그레이스! 하우 스위트 더 사운드');
    expect((await admin({ method: 'DELETE', url: `/api/admin/pronunciation/overrides/${word.json<OverrideRecord>().id}` })).statusCode).toBe(404);

    // Wrong input changes nothing.
    for (const payload of [
      { scope: 'word', language: 'fr', target: 'hangul', source: 'bonjour', replacement: '봉주르' },
      { scope: 'word', language: 'en', target: 'hangul', source: 'two words', replacement: '투 워즈' },
      { scope: 'word', language: 'en', target: 'cyrillic', source: 'grace', replacement: 'x' },
      { scope: 'line', lyricsId: 'builtin:no-such-song', target: 'latin', source: 'x', replacement: 'y' },
      { scope: 'line', lyricsId: 'builtin:arirang', target: 'latin', source: '   ', replacement: 'y' },
    ]) {
      const response = await admin({ method: 'PUT', url: '/api/admin/pronunciation/overrides', payload });
      expect([400, 404], JSON.stringify(payload)).toContain(response.statusCode);
    }
    expect((await admin({ method: 'GET', url: '/api/admin/pronunciation/overrides' })).json<{ overrides: OverrideRecord[] }>().overrides.length).toBe(1);

    const audit = (await admin({ method: 'GET', url: '/api/admin/audit?limit=50' })).json<{ entries: Array<{ action: string }> }>();
    expect(audit.entries.filter((entry) => entry.action.startsWith('pronunciation.')).map((entry) => entry.action)).toEqual([
      'pronunciation.override_delete', 'pronunciation.override', 'pronunciation.override', 'pronunciation.override',
    ]);
  });

  it('a singer suggests a better line; the operator accepts or rejects it [F-M06-11]', async () => {
    const server = await start();
    const admin = await server.admin();
    const before = await pronounce(server, 'builtin:arirang', 'latin');
    expect(before.body.lines[2]!.text).toBe('nareul beorigo gasineun nimeun');

    const sent = await suggest(server, 'builtin:arirang', { lineIndex: 2, target: 'latin', suggestion: '  na-reul beo-ri-go ga-si-neun ni-meun \n' });
    expect(sent.statusCode, sent.body).toBe(201);
    expect(sent.json()).toEqual({ ok: true, stored: true });
    // The same suggestion again is not stored twice.
    const repeated = await suggest(server, 'builtin:arirang', { lineIndex: 2, target: 'latin', suggestion: 'na-reul beo-ri-go ga-si-neun ni-meun' });
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json()).toEqual({ ok: true, stored: false });
    const second = await suggest(server, 'builtin:arirang', { lineIndex: 3, target: 'latin', suggestion: 'simnido mot gaseo balbyeong nanda!!' });
    expect(second.statusCode).toBe(201);

    // Nothing changes for singers until the operator decides.
    expect((await pronounce(server, 'builtin:arirang', 'latin')).body.lines[2]).toMatchObject({ text: 'nareul beorigo gasineun nimeun', corrected: false });
    const pending = (await admin({ method: 'GET', url: '/api/admin/pronunciation/suggestions' })).json<{ suggestions: SuggestionRecord[] }>().suggestions;
    expect(pending.length).toBe(2);
    const mine = pending.find((entry) => entry.lineIndex === 2)!;
    expect(mine).toMatchObject({
      lyricsId: 'builtin:arirang', target: 'latin', status: 'pending',
      original: '나를 버리고 가시는 님은', shown: 'nareul beorigo gasineun nimeun', suggestion: 'na-reul beo-ri-go ga-si-neun ni-meun',
    });
    expect((await admin({ method: 'GET', url: '/api/admin/pronunciation/status' })).json<PronunciationAdminStatus>().pendingSuggestions).toBe(2);

    const accepted = await admin({ method: 'POST', url: `/api/admin/pronunciation/suggestions/${mine.id}/review`, payload: { decision: 'accept' } });
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.json<SuggestionRecord>()).toMatchObject({ status: 'accepted' });
    expect(accepted.json<SuggestionRecord>().reviewedAt).not.toBeNull();
    expect((await pronounce(server, 'builtin:arirang', 'latin')).body.lines[2]).toEqual({
      text: 'na-reul beo-ri-go ga-si-neun ni-meun', coverage: 'full', guessed: [], corrected: true,
    });

    const other = pending.find((entry) => entry.lineIndex === 3)!;
    const rejected = await admin({ method: 'POST', url: `/api/admin/pronunciation/suggestions/${other.id}/review`, payload: { decision: 'reject' } });
    expect(rejected.json<SuggestionRecord>()).toMatchObject({ status: 'rejected' });
    expect((await pronounce(server, 'builtin:arirang', 'latin')).body.lines[3]).toMatchObject({ corrected: false });
    // A decision is final.
    expect((await admin({ method: 'POST', url: `/api/admin/pronunciation/suggestions/${other.id}/review`, payload: { decision: 'accept' } })).statusCode).toBe(409);
    expect((await admin({ method: 'POST', url: '/api/admin/pronunciation/suggestions/99999/review', payload: { decision: 'accept' } })).statusCode).toBe(404);
    expect((await admin({ method: 'GET', url: '/api/admin/pronunciation/suggestions' })).json<{ suggestions: SuggestionRecord[] }>().suggestions).toEqual([]);
    expect((await admin({ method: 'GET', url: '/api/admin/pronunciation/suggestions?status=all' })).json<{ suggestions: SuggestionRecord[] }>().suggestions.length).toBe(2);

    // Decided suggestions are kept for 90 days: an older one is gone after the next decision.
    await server.db.query("UPDATE pronunciation_suggestions SET reviewed_at = now() - interval '91 days' WHERE id = $1", [other.id]);
    expect((await suggest(server, 'builtin:arirang', { lineIndex: 1, target: 'latin', suggestion: 'a-ri-rang go-gae-ro neo-meo-gan-da' })).statusCode).toBe(201);
    const [latest] = (await admin({ method: 'GET', url: '/api/admin/pronunciation/suggestions' })).json<{ suggestions: SuggestionRecord[] }>().suggestions;
    expect((await admin({ method: 'POST', url: `/api/admin/pronunciation/suggestions/${latest!.id}/review`, payload: { decision: 'reject' } })).statusCode).toBe(200);
    const kept = (await admin({ method: 'GET', url: '/api/admin/pronunciation/suggestions?status=all' })).json<{ suggestions: SuggestionRecord[] }>().suggestions;
    expect(kept.map((entry) => entry.id).sort()).toEqual([mine.id, latest!.id].sort());
  });

  it('suggestions are checked, limited per visitor and can be switched off [F-M06-11]', async () => {
    const server = await start();
    const bad: Array<[string, unknown, number]> = [
      ['a line that does not exist', { lineIndex: 999, target: 'latin', suggestion: 'x' }, 400],
      ['the pause between verses', { lineIndex: 4, target: 'latin', suggestion: 'x' }, 400],
      ['a script the song is already written in', { lineIndex: 0, target: 'hangul', suggestion: '아리랑' }, 400],
      ['nothing but spaces', { lineIndex: 0, target: 'latin', suggestion: '   ' }, 400],
      ['what is already shown', { lineIndex: 0, target: 'latin', suggestion: 'arirang arirang arariyo' }, 400],
    ];
    for (const [name, payload, status] of bad) expect((await suggest(server, 'builtin:arirang', payload)).statusCode, name).toBe(status);
    // Six requests a minute per address: the five above plus one, then the limit answers.
    expect((await suggest(server, 'builtin:no-such-song', { lineIndex: 0, target: 'latin', suggestion: 'x' })).statusCode).toBe(404);
    const limited = await suggest(server, 'builtin:arirang', { lineIndex: 0, target: 'latin', suggestion: 'a-ri-rang' });
    expect(limited.statusCode).toBe(429);
    expect(limited.json<ErrorBody>().error.code).toBe('RATE_LIMITED');
    expect((await server.db.query('SELECT id FROM pronunciation_suggestions')).length).toBe(0);

    // Pages of other sites cannot post suggestions in a visitor's name.
    const other = await start();
    const foreign = await suggest(other, 'builtin:arirang', { lineIndex: 0, target: 'latin', suggestion: 'a-ri-rang' }, { origin: 'https://evil.example' });
    expect(foreign.statusCode).toBe(403);
    const own = await suggest(other, 'builtin:arirang', { lineIndex: 0, target: 'latin', suggestion: 'a-ri-rang' }, { origin: 'http://localhost:3000', host: 'localhost:3000' });
    expect(own.statusCode, own.body).toBe(201);

    await setSetting(other, 'features', { pronunciationSuggestions: false });
    const off = await suggest(other, 'builtin:arirang', { lineIndex: 1, target: 'latin', suggestion: 'a-ri-rang go-gae-ro' });
    expect(off.statusCode).toBe(403);
    expect(off.json<ErrorBody>().error).toMatchObject({ code: 'FEATURE_DISABLED', details: { feature: 'pronunciationSuggestions' } });
  });

  it('refuses new suggestions while too many wait for a decision', async () => {
    const server = await start();
    await server.db.exec(`
      INSERT INTO pronunciation_suggestions (lyrics_id, line_index, target, original, shown, suggestion)
      SELECT 'builtin:arirang', 0, 'latin', 'x', 'y', 'filler ' || n FROM generate_series(1, 500) AS n
    `);
    const full = await suggest(server, 'builtin:arirang', { lineIndex: 0, target: 'latin', suggestion: 'a-ri-rang' });
    expect(full.statusCode).toBe(429);
    expect(full.json<ErrorBody>().error).toMatchObject({ code: 'SUGGESTIONS_FULL', retryable: true });
  });

  it('when a dictionary cannot be loaded the lyrics are still shown and the cause is logged once per request [F-M06-07]', async () => {
    const server = await start({ app: { pronunciationResources: brokenDictionaries } });
    const lyrics = await lyricsOf(server, { title: 'Amazing Grace', artist: 'Traditional' });
    expect(lyrics.status).toBe(200);
    expect(lyrics.body.lyrics!.lines[0]!.text).toBe('Amazing grace! How sweet the sound');

    const failed = await pronounce(server, 'builtin:amazing-grace', 'hangul');
    expect(failed.status).toBe(503);
    expect(failed.body.error).toMatchObject({ code: 'PRONUNCIATION_UNAVAILABLE', retryable: true });
    expect(failed.body.error.message).not.toContain('dictionary file missing');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const admin = await server.admin();
    const errors = (await admin({ method: 'GET', url: '/api/admin/errors' })).json<{ entries: Array<{ code: string; module: string; message: string }> }>();
    const logged = errors.entries.filter((entry) => entry.code === 'PRONUNCIATION_UNAVAILABLE');
    expect(logged.length).toBe(1);
    expect(logged[0]).toMatchObject({ module: 'M06' });
    expect(logged[0]!.message).toContain('dictionary file missing');
    expect((await server.db.query('SELECT key FROM pronunciation_cache')).length).toBe(0);

    // Korean needs no dictionary, so it keeps working.
    expect((await pronounce(server, 'builtin:arirang', 'latin')).body.lines[0]!.text).toBe('arirang arirang arariyo');
  });

  it('the operator switches converters off and chooses the default scripts; the app is told [F-M06-07][F-M06-12]', async () => {
    const server = await start();
    interface Config { pronunciation: { disabledAdapters: string[]; defaults: Record<string, string>; fallback: string } }
    expect((await get<Config>(server, '/api/config')).body.pronunciation).toEqual({ disabledAdapters: [], defaults: { ko: 'hangul', ja: 'katakana' }, fallback: 'latin' });
    expect((await pronounce(server, 'builtin:arirang', 'katakana')).body.support.level).toBe('limited');

    await setSetting(server, 'pronunciation.config', { disabledAdapters: ['ko-katakana'], defaults: { ko: 'hangul', ja: 'latin' }, fallback: 'latin' });
    expect((await get<Config>(server, '/api/config')).body.pronunciation).toEqual({ disabledAdapters: ['ko-katakana'], defaults: { ko: 'hangul', ja: 'latin' }, fallback: 'latin' });
    const lyrics = await lyricsOf(server, { title: '아리랑', artist: '민요' });
    expect(lyrics.body.pronunciation!.map((pair) => [pair.target, pair.level])).toEqual([['hangul', 'same'], ['latin', 'supported'], ['katakana', 'unsupported']]);
    const off = await pronounce(server, 'builtin:arirang', 'katakana');
    expect(off.body.support.level).toBe('unsupported');
    expect(off.body.lines[0]).toMatchObject({ text: '아리랑 아리랑 아라리요', coverage: 'none' });
    expect((await pronounce(server, 'builtin:arirang', 'latin')).body.lines[0]!.text).toBe('arirang arirang arariyo');

    const admin = await server.admin();
    const status = (await admin({ method: 'GET', url: '/api/admin/pronunciation/status' })).json<PronunciationAdminStatus>();
    expect(status.adapters.find((adapter) => adapter.id === 'ko-katakana')).toMatchObject({ enabled: false, level: 'limited' });
    const invalid = await admin({ method: 'PUT', url: '/api/admin/settings/pronunciation.config', payload: { value: { disabledAdapters: ['fr-hangul'] } } });
    expect(invalid.statusCode).toBe(400);

    // With the whole feature off, lyrics are shown without any pronunciation offer.
    await setSetting(server, 'features', { pronunciation: false });
    expect((await lyricsOf(server, { title: '아리랑', artist: '민요' })).body).toMatchObject({ lyrics: { id: 'builtin:arirang' }, pronunciation: null });
    const disabled = await pronounce(server, 'builtin:arirang', 'latin');
    expect(disabled.status).toBe(403);
    expect(disabled.body.error).toMatchObject({ code: 'FEATURE_DISABLED', details: { feature: 'pronunciation' } });
  });

  it('only the operator can convert free text; visitors can only read registered lyrics', async () => {
    const server = await start();
    const admin = await server.admin();
    const preview = await admin({ method: 'POST', url: '/api/admin/pronunciation/preview', payload: { text: '君の名前\nLove 사랑', language: 'ja', target: 'hangul' } });
    expect(preview.statusCode, preview.body).toBe(200);
    const body = preview.json<{ support: { level: string }; lines: Array<{ text: string; coverage: string }> }>();
    expect(body.support.level).toBe('supported');
    expect(body.lines.map((line) => line.text)).toEqual(['키미노 나마에', '러브 사랑']);

    const anonymous = await server.app.inject({
      method: 'POST', url: '/api/admin/pronunciation/preview', headers: { 'x-gk-csrf': '1' }, payload: { text: 'hello', language: 'en', target: 'hangul' },
    });
    expect(anonymous.statusCode).toBe(401);
    // There is no public address that takes text to convert.
    for (const url of ['/api/pronunciation', '/api/pronunciation/convert', '/api/lyrics/convert']) {
      expect((await server.app.inject({ method: 'POST', url, payload: { text: 'hello', language: 'en', target: 'hangul' } })).statusCode, url).toBe(404);
    }
    const ignored = await get<LyricsPronunciation>(server, '/api/lyrics/builtin%3Aarirang/pronunciation?target=latin&text=hello');
    expect(ignored.body.lines[0]!.text).toBe('arirang arirang arariyo');
  });
});
