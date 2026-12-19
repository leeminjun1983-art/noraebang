import { DanceRecorder, LEARNED_FPS, STANCE, decodeLearned, encodeLearned, landmarksFromRig, solvePose } from '@gk/dance-coach';
import type { DanceInfo } from '@gk/dance-coach';
import { sanitizeDanceInfo } from '@gk/dance-coach';
import type { PublicConfig } from '@gk/settings';
import { afterEach, describe, expect, it } from 'vitest';
import type { BlockedVideo, ChoreographyDetail, ChoreographySummary } from '../../apps/server/src/services/dance';
import { createTestServer, type TestServer } from '../support/server';

interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

let servers: TestServer[] = [];
afterEach(async () => {
  for (const server of servers) await server.close();
  servers = [];
});
async function start(): Promise<TestServer> {
  const server = await createTestServer();
  servers.push(server);
  return server;
}

const VIDEO = 'dQw4w9WgXcQ';
const OTHER_VIDEO = 'aBcDeFgHiJk';
const bar = (move: string, count: number) => Array.from({ length: count }, () => move);

/** Original choreography written for these tests: 100 BPM, 48 s → 80 beats; one part of 32 beats. */
const document = (overrides: Record<string, unknown> = {}) => ({
  bpm: 100,
  firstBeatSec: 0,
  durationSec: 48,
  sections: [{ name: 'Chorus', startBeat: 16, moves: { easy: bar('sway-clap', 8), medium: bar('step-touch', 8), hard: [...bar('kick-step', 7), 'finale'] } }],
  customMoves: [{ id: 'finale', beats: 4, level: 3, keyframes: [{ at: 0, pose: { armRaiseL: 160, armRaiseR: 160 } }, { at: 2, ease: 'snap', pose: { bend: 20 } }] }],
  ...overrides,
});
const registration = (overrides: Record<string, unknown> = {}) => ({
  title: 'Test Routine',
  artist: 'QA',
  document: document(),
  rightsNote: 'Made by the operator of this service',
  rightsConfirmed: true,
  videoIds: [VIDEO],
  ...overrides,
});

const danceOf = async (s: TestServer, videoId: string) => {
  const response = await s.app.inject({ method: 'GET', url: `/api/dance?videoId=${videoId}` });
  return { status: response.statusCode, body: response.json() as DanceInfo & ErrorBody, headers: response.headers };
};
const setSetting = async (s: TestServer, key: string, value: unknown) => {
  const admin = await s.admin();
  return admin({ method: 'PUT', url: `/api/admin/settings/${key}`, payload: { value } });
};

describe('M12 dance coach API', () => {
  it('[F-M12-08] every song gets the practice routine until choreography is registered for it', async () => {
    const s = await start();
    const basic = await danceOf(s, VIDEO);
    expect(basic.status).toBe(200);
    expect(basic.body).toEqual({ support: 'basic', choreography: null });
    expect(basic.headers['cache-control']).toBe('no-store');
    expect((await danceOf(s, 'bad id')).status).toBe(400);

    const admin = await s.admin();
    const created = await admin({ method: 'POST', url: '/api/admin/dance/choreographies', payload: registration() });
    expect(created.statusCode, created.body).toBe(201);
    const detail = created.json<ChoreographyDetail>();
    expect(detail).toMatchObject({ title: 'Test Routine', bpm: 100, sections: 1, customMoves: 1, coverage: 'partial', covered: 0.4, videoIds: [VIDEO] });
    expect(detail.id).toMatch(/^cho_[0-9a-f]{16}$/);

    const partial = await danceOf(s, VIDEO);
    expect(partial.body.support).toBe('partial');
    expect(partial.body.choreography).toMatchObject({ id: detail.id, title: 'Test Routine' });
    // what the server sends is what the browser accepts
    expect(sanitizeDanceInfo(partial.body)).toEqual(partial.body);
    // other songs are untouched
    expect((await danceOf(s, OTHER_VIDEO)).body.support).toBe('basic');

    // the whole song → full
    const full = await admin({ method: 'PUT', url: `/api/admin/dance/choreographies/${detail.id}`, payload: registration({ document: document({ sections: [{ name: 'All', startBeat: 0, moves: { easy: bar('sway-clap', 19), medium: bar('twist', 19), hard: bar('twist', 19) } }], customMoves: [] }), videoIds: [VIDEO, OTHER_VIDEO] }) });
    expect(full.statusCode, full.body).toBe(200);
    expect(full.json<ChoreographyDetail>()).toMatchObject({ coverage: 'full', videoIds: [OTHER_VIDEO, VIDEO].sort() });
    expect((await danceOf(s, OTHER_VIDEO)).body.support).toBe('full');

    const listed = (await admin({ method: 'GET', url: '/api/admin/dance' })).json<{ choreographies: ChoreographySummary[]; blocked: BlockedVideo[] }>();
    expect(listed.choreographies).toHaveLength(1);
    expect(listed.choreographies[0]).not.toHaveProperty('document');
    expect((await admin({ method: 'GET', url: `/api/admin/dance/choreographies/${detail.id}` })).json<ChoreographyDetail>().document.bpm).toBe(100);

    // removing it gives the practice routine back
    expect((await admin({ method: 'DELETE', url: `/api/admin/dance/choreographies/${detail.id}` })).statusCode).toBe(200);
    expect((await danceOf(s, VIDEO)).body).toEqual({ support: 'basic', choreography: null });
    expect((await admin({ method: 'DELETE', url: `/api/admin/dance/choreographies/${detail.id}` })).statusCode).toBe(404);

    const audit = (await admin({ method: 'GET', url: '/api/admin/audit' })).json<{ entries: Array<{ action: string; target: string }> }>();
    expect(audit.entries.map((entry) => entry.action)).toEqual(expect.arrayContaining(['dance.create', 'dance.update', 'dance.delete']));
  });

  it('stores nothing without confirmed rights or with an invalid document', async () => {
    const s = await start();
    const admin = await s.admin();
    const post = (payload: unknown) => admin({ method: 'POST', url: '/api/admin/dance/choreographies', payload: payload as object });

    const unconfirmed = await post(registration({ rightsConfirmed: 'yes' }));
    expect(unconfirmed.statusCode).toBe(400);
    expect(unconfirmed.json<ErrorBody>().error.code).toBe('DANCE_RIGHTS_REQUIRED');
    expect((await post(registration({ rightsNote: ' ' }))).json<ErrorBody>().error.code).toBe('DANCE_RIGHTS_REQUIRED');

    const broken = await post(registration({ document: document({ bpm: 900, sections: [{ name: 'X', startBeat: 0, moves: { easy: ['moonwalk'], medium: ['twist'], hard: ['twist'] } }] }) }));
    expect(broken.statusCode).toBe(400);
    const error = broken.json<ErrorBody>().error;
    expect(error.code).toBe('DANCE_INVALID_CHOREOGRAPHY');
    expect((error.details as Array<{ path: string }>).map((issue) => issue.path)).toEqual(expect.arrayContaining(['bpm', 'sections.0.moves.easy.0']));

    expect((await post(registration({ videoIds: ['not a video'] }))).statusCode).toBe(400);
    expect((await post(registration({ title: '' }))).statusCode).toBe(400);
    expect((await admin({ method: 'GET', url: '/api/admin/dance' })).json<{ choreographies: unknown[] }>().choreographies).toEqual([]);

    // the editor can check a document without storing it
    const check = await admin({ method: 'POST', url: '/api/admin/dance/validate', payload: { document: document() } });
    expect(check.json()).toEqual({ ok: true, coverage: 'partial', covered: 0.4, sections: 1 });
    const bad = await admin({ method: 'POST', url: '/api/admin/dance/validate', payload: { document: { bpm: 1 } } });
    expect(bad.json<{ ok: boolean; issues: unknown[] }>().ok).toBe(false);
  });

  it('a video has one choreography', async () => {
    const s = await start();
    const admin = await s.admin();
    const first = await admin({ method: 'POST', url: '/api/admin/dance/choreographies', payload: registration() });
    expect(first.statusCode).toBe(201);
    const second = await admin({ method: 'POST', url: '/api/admin/dance/choreographies', payload: registration({ title: 'Another' }) });
    expect(second.statusCode).toBe(409);
    expect(second.json<ErrorBody>().error.code).toBe('DANCE_VIDEO_TAKEN');
    // saving the same one again is fine
    const id = first.json<ChoreographyDetail>().id;
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/choreographies/${id}`, payload: registration({ title: 'Renamed' }) })).statusCode).toBe(200);
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/choreographies/cho_0000000000000000', payload: registration({ videoIds: [] }) })).statusCode).toBe(404);
  });

  it('the operator can switch practice moves off, switch single videos off, and switch the whole feature off', async () => {
    const s = await start();
    const admin = await s.admin();
    expect((await setSetting(s, 'dance.config', { basicPractice: false })).statusCode).toBe(200);
    expect((await danceOf(s, VIDEO)).body.support).toBe('none');
    await admin({ method: 'POST', url: '/api/admin/dance/choreographies', payload: registration() });
    expect((await danceOf(s, VIDEO)).body.support).toBe('partial');

    expect((await admin({ method: 'PUT', url: `/api/admin/dance/blocked/${VIDEO}`, payload: { note: 'requested by the rights holder' } })).statusCode).toBe(200);
    expect((await danceOf(s, VIDEO)).body).toEqual({ support: 'none', choreography: null });
    const blocked = (await admin({ method: 'GET', url: '/api/admin/dance' })).json<{ blocked: BlockedVideo[] }>().blocked;
    expect(blocked).toMatchObject([{ videoId: VIDEO, note: 'requested by the rights holder' }]);
    expect((await admin({ method: 'DELETE', url: `/api/admin/dance/blocked/${VIDEO}` })).statusCode).toBe(200);
    expect((await admin({ method: 'DELETE', url: `/api/admin/dance/blocked/${VIDEO}` })).statusCode).toBe(404);
    expect((await danceOf(s, VIDEO)).body.support).toBe('partial');

    expect((await setSetting(s, 'features', { danceCoach: false })).statusCode).toBe(200);
    const off = await danceOf(s, VIDEO);
    expect(off.status).toBe(403);
    expect(off.body.error.code).toBe('FEATURE_DISABLED');
  });

  it('operator routes need a signed-in operator', async () => {
    const s = await start();
    expect((await s.app.inject({ method: 'GET', url: '/api/admin/dance' })).statusCode).toBe(401);
    expect((await s.app.inject({ method: 'POST', url: '/api/admin/dance/choreographies', payload: registration() })).statusCode).toBeGreaterThanOrEqual(401);
    expect((await danceOf(s, VIDEO)).body.support).toBe('basic');
  });

  it('[F-M14-10] character and dance settings are validated and reach the browser', async () => {
    const s = await start();
    const config = async () => (await s.app.inject({ method: 'GET', url: '/api/config' })).json<PublicConfig>();
    expect((await config()).dance).toEqual({ characters: { enabled: ['basic', 'idol', 'robot', 'ninja', 'animal'], defaultId: 'basic' }, basicPractice: true, defaultBpm: 100, prefer3d: true, cameraModelPath: '' });

    const saved = await setSetting(s, 'dance.config', { characters: { enabled: ['robot', 'animal'], defaultId: 'robot' }, defaultBpm: 120, prefer3d: false, cameraModelPath: '/pose/pose_landmarker_lite.task' });
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await config()).dance).toEqual({ characters: { enabled: ['basic', 'robot', 'animal'], defaultId: 'robot' }, basicPractice: true, defaultBpm: 120, prefer3d: false, cameraModelPath: '/pose/pose_landmarker_lite.task' });

    for (const value of [
      { characters: { enabled: ['robot'], defaultId: 'ninja' } },
      { characters: { enabled: ['dragon'] } },
      { defaultBpm: 5 },
      { cameraModelPath: 'https://elsewhere.example/model.task' },
      { cameraModelPath: '/pose/../secret' },
      { cameraModelPath: '//elsewhere.example/model.task' },
    ]) expect((await setSetting(s, 'dance.config', value)).statusCode, JSON.stringify(value)).toBe(400);
    expect((await config()).dance.defaultBpm).toBe(120);
  });
});

describe('M12 choreography video API (D-095)', () => {
  const videoOf = async (s: TestServer, videoId: string) => {
    const response = await s.app.inject({ method: 'GET', url: `/api/dance/video?videoId=${videoId}` });
    return { status: response.statusCode, body: response.json() as { candidates: Array<{ videoId: string; title: string }>; reason: string | null } & ErrorBody };
  };
  const units = (s: TestServer) => s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id);

  it('[F-M12-14] finds the dance practice videos of the song once, then answers from what it found', async () => {
    const s = await start();
    const first = await videoOf(s, 'fxdancekar1');
    expect(first.status).toBe(200);
    expect(first.body.reason).toBeNull();
    // The tutorial is left out; the refused one stays a candidate until a player reports it.
    expect(first.body.candidates.map((c) => c.videoId)).toEqual(['ERR150dance', 'fxdancepr01']);
    const spent = units(s);
    expect(spent).toBeGreaterThan(0);
    const again = await videoOf(s, 'fxdancekar1');
    expect(again.body).toEqual(first.body);
    expect(units(s)).toBe(spent);
    // Nothing about the visitor is kept: only the karaoke video and what was found.
    const rows = await s.db.query<{ video_id: string }>('SELECT * FROM dance_video_links');
    expect(rows.map((row) => Object.keys(row).sort())).toEqual([['candidates', 'found', 'looked_up_at', 'video_id']]);
  });

  it('[F-M12-14] a song without a dance video says so, and a link older than 30 days is looked up again', async () => {
    const s = await start();
    const none = await videoOf(s, 'fxversion01');
    expect(none.status).toBe(200);
    expect(none.body).toEqual({ candidates: [], reason: 'no_match' });
    await videoOf(s, 'fxdancekar1');
    await s.db.query("UPDATE dance_video_links SET looked_up_at = now() - interval '31 days' WHERE video_id = 'fxdancekar1'");
    expect(await s.ctx.danceVideo.prune()).toBe(1);
    expect((await videoOf(s, 'fxdancekar1')).body.candidates.length).toBe(2);
  });

  it('[F-M12-14] made-up video ids cannot use up the quota: the feature has its own daily limit', async () => {
    const s = await start();
    const { DANCE_TITLE_LOOKUPS_PER_DAY } = await import('../../apps/server/src/services/dance-video');
    for (let i = 0; i < DANCE_TITLE_LOOKUPS_PER_DAY; i += 1) {
      const id = `nosuchvid${String(i).padStart(2, '0')}`;
      await s.ctx.danceVideo.forVideo(id, null).catch(() => undefined);
    }
    const spent = units(s);
    const answer = await videoOf(s, 'fxdancekar1');
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ candidates: [], reason: 'busy' });
    expect(units(s)).toBe(spent);
  });

  it('[F-M12-14] the video is looked up by id only, and is switched off with the dance coach or on its own', async () => {
    const s = await start();
    expect((await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=bad%20id' })).statusCode).toBe(400);
    expect((await s.app.inject({ method: 'GET', url: '/api/dance/video?q=anything' })).statusCode).toBe(400);
    const features = (await s.app.inject({ method: 'GET', url: '/api/config' })).json() as PublicConfig;
    expect((await setSetting(s, 'features', { ...features.features, danceVideo: false })).statusCode).toBe(200);
    expect((await videoOf(s, 'fxdancekar1')).status).toBe(403);
    expect((await setSetting(s, 'features', { ...features.features, danceVideo: true, danceCoach: false })).statusCode).toBe(200);
    expect((await videoOf(s, 'fxdancekar1')).status).toBe(403);
  });
});

describe('M12 choreography learned from a dance video (D-100, D-101)', () => {
  const learned = (source = OTHER_VIDEO, overrides: Record<string, unknown> = {}) => {
    const recorder = new DanceRecorder();
    for (let i = 0; i < 20; i += 1) recorder.add(5 + i / LEARNED_FPS, [landmarksFromRig(solvePose({ ...STANCE, armRaiseL: 40 + i * 5 }), { aspect: 16 / 9, scale: 0.5 })], 16 / 9);
    return { ...encodeLearned(recorder.finish(source)!), ...overrides };
  };
  const learnedOf = (s: TestServer, videoId: string) => s.app.inject({ method: 'GET', url: `/api/dance/learned?videoId=${videoId}` });

  it('[F-M12-15] the operator stores what was learned from a dance video; everyone can read it; it can be replaced and removed', async () => {
    const s = await start();
    const admin = await s.admin();
    expect((await learnedOf(s, OTHER_VIDEO)).statusCode).toBe(404);

    const saved = await admin({ method: 'PUT', url: `/api/admin/dance/learned/${OTHER_VIDEO}`, payload: { document: learned(), title: 'Song (Dance Practice)' } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ danceVideoId: OTHER_VIDEO, title: 'Song (Dance Practice)', seconds: 2, coverage: 1 });

    const read = await learnedOf(s, OTHER_VIDEO);
    expect(read.statusCode).toBe(200);
    const body = read.json() as { frames: number[][]; startSec: number; sourceVideoId: string };
    expect(body.startSec).toBe(5);
    expect(body.sourceVideoId).toBe(OTHER_VIDEO);
    expect(body.frames).toHaveLength(20);
    expect(decodeLearned(body)).not.toBeNull();

    const list = await admin({ method: 'GET', url: '/api/admin/dance/learned' });
    expect((list.json() as { learned: unknown[] }).learned).toHaveLength(1);

    // Learned again: replaced, not added.
    await admin({ method: 'PUT', url: `/api/admin/dance/learned/${OTHER_VIDEO}`, payload: { document: learned(OTHER_VIDEO, { startSec: 7 }) } });
    expect(((await learnedOf(s, OTHER_VIDEO)).json() as { startSec: number }).startSec).toBe(7);
    expect(((await admin({ method: 'GET', url: '/api/admin/dance/learned' })).json() as { learned: unknown[] }).learned).toHaveLength(1);

    expect((await admin({ method: 'DELETE', url: `/api/admin/dance/learned/${OTHER_VIDEO}` })).statusCode).toBe(200);
    expect((await learnedOf(s, OTHER_VIDEO)).statusCode).toBe(404);
  });

  it('[F-M12-15] every noraebang video that found the dance video uses what was learned from it, without a new search (D-101)', async () => {
    const s = await start();
    const admin = await s.admin();
    // The song's noraebang video finds its dance videos (D-095).
    const found = await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=fxdancekar1' });
    const candidates = (found.json() as { candidates: Array<{ videoId: string }> }).candidates;
    expect(candidates.length).toBeGreaterThan(0);
    expect((await learnedOf(s, 'fxdancekar1')).statusCode).toBe(404);

    const dance = candidates[0]!.videoId;
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}`, payload: { document: learned(dance) } })).statusCode).toBe(200);
    const units = s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id);
    const read = await learnedOf(s, 'fxdancekar1');
    expect(read.statusCode).toBe(200);
    expect((read.json() as { sourceVideoId: string }).sourceVideoId).toBe(dance);
    expect(s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id)).toBe(units);
    // A video that never looked for its dance video gets nothing (nothing is searched here).
    expect((await learnedOf(s, VIDEO)).statusCode).toBe(404);
  });

  it('[F-M12-15] a broken document, a document of another dance video, a wrong id or a visitor without the operator sign-in is refused', async () => {
    const s = await start();
    const admin = await s.admin();
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${OTHER_VIDEO}`, payload: { document: learned(OTHER_VIDEO, { frames: [[1, 2]] }) } })).statusCode).toBe(400);
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${VIDEO}`, payload: { document: learned(OTHER_VIDEO) } })).statusCode).toBe(400);
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/learned/bad%20id%21', payload: { document: learned() } })).statusCode).toBe(400);
    const anonymous = await s.app.inject({ method: 'PUT', url: `/api/admin/dance/learned/${OTHER_VIDEO}`, payload: { document: learned() } });
    expect([401, 403]).toContain(anonymous.statusCode);
  });
});
