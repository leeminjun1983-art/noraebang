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
