import { DanceRecorder, LEARNED_FPS, LEARNED_READER, STANCE, decodeLearned, encodeLearned, landmarksFromRig, mirrorPose, solvePose, type Pose } from '@gk/dance-coach';
import type { DanceInfo } from '@gk/dance-coach';
import { sanitizeDanceInfo } from '@gk/dance-coach';
import type { PublicConfig } from '@gk/settings';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MIGRATIONS } from '../../apps/server/src/db/migrations';
import type { BlockedVideo, ChoreographyDetail, ChoreographySummary } from '../../apps/server/src/services/dance';
import { AWAKE_VISITS_PER_MONTH, KeepAwakeService } from '../../apps/server/src/services/keep-awake';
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
/** D-113: the operator links a noraebang video to what was learned and checks its start: only then do visitors see it. */
const publish = async (s: TestServer, dance: string, song: string) => {
  const admin = await s.admin();
  expect((await admin({ method: 'POST', url: `/api/admin/dance/learned/${dance}/songs`, payload: { songVideoId: song } })).statusCode).toBe(200);
  expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/${song}`, payload: { timingConfirmed: true } })).statusCode).toBe(200);
};

describe('M12 dance coach API', () => {
  it('[F-M12-08] every song gets the practice routine until choreography is registered for it (when not "learned only")', async () => {
    const s = await start();
    expect((await setSetting(s, 'dance.config', { learnedOnly: false })).statusCode).toBe(200);
    const basic = await danceOf(s, VIDEO);
    expect(basic.status).toBe(200);
    expect(basic.body).toEqual({ support: 'basic', choreography: null, learned: false });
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
    expect((await danceOf(s, VIDEO)).body).toEqual({ support: 'basic', choreography: null, learned: false });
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
    expect((await setSetting(s, 'dance.config', { learnedOnly: false, basicPractice: false })).statusCode).toBe(200);
    expect((await danceOf(s, VIDEO)).body.support).toBe('none');
    await admin({ method: 'POST', url: '/api/admin/dance/choreographies', payload: registration() });
    expect((await danceOf(s, VIDEO)).body.support).toBe('partial');

    expect((await admin({ method: 'PUT', url: `/api/admin/dance/blocked/${VIDEO}`, payload: { note: 'requested by the rights holder' } })).statusCode).toBe(200);
    expect((await danceOf(s, VIDEO)).body).toEqual({ support: 'none', choreography: null, learned: false });
    const blocked = (await admin({ method: 'GET', url: '/api/admin/dance' })).json<{ blocked: BlockedVideo[] }>().blocked;
    // (The four of D-230 are switched off from the start.)
    expect(blocked).toContainEqual(expect.objectContaining({ videoId: VIDEO, note: 'requested by the rights holder' }));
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
    expect((await danceOf(s, VIDEO)).body.support).toBe('none');
  });

  it('[F-M14-10] character and dance settings are validated and reach the browser', async () => {
    const s = await start();
    const config = async () => (await s.app.inject({ method: 'GET', url: '/api/config' })).json<PublicConfig>();
    expect((await config()).dance).toEqual({ characters: { enabled: ['basic', 'idol', 'haru', 'ninja', 'animal', 'bella', 'robot', 'mori', 'cherry', 'rena', 'luna', 'kai', 'teo', 'ming', 'elia', 'leo', 'zara', 'momo', 'neo', 'hangyeol'], defaultId: 'basic' }, learnedOnly: true, basicPractice: true, defaultBpm: 100, prefer3d: true, cameraModelPath: '' });

    const saved = await setSetting(s, 'dance.config', { characters: { enabled: ['robot', 'animal'], defaultId: 'robot' }, defaultBpm: 120, prefer3d: false, cameraModelPath: '/pose/pose_landmarker_lite.task' });
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await config()).dance).toEqual({ characters: { enabled: ['basic', 'animal', 'robot'], defaultId: 'robot' }, learnedOnly: true, basicPractice: true, defaultBpm: 120, prefer3d: false, cameraModelPath: '/pose/pose_landmarker_lite.task' });

    for (const value of [
      { characters: { enabled: ['robot'], defaultId: 'ninja' } },
      { characters: { enabled: ['dragon'] } },
      { defaultBpm: 5 },
      { learnedOnly: 'yes' },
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
    expect(rows.map((row) => Object.keys(row).sort())).toEqual([['candidates', 'found', 'looked_up_at', 'practice_searched', 'solo_searched', 'video_id']]);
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
    for (let i = 0; i < 2 * LEARNED_FPS; i += 1) recorder.add(5 + i / LEARNED_FPS, [landmarksFromRig(solvePose({ ...STANCE, armRaiseL: 40 + (i * 50) / LEARNED_FPS }), { aspect: 16 / 9, scale: 0.5 })], 16 / 9);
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
    expect(body.frames).toHaveLength(2 * LEARNED_FPS);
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

  it('[F-M12-15] a noraebang video uses what was learned from its dance video once the operator checked its start, without a new search (D-101, D-113)', async () => {
    const s = await start();
    const admin = await s.admin();
    // The song's noraebang video finds its dance videos (D-095).
    const found = await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=fxdancekar1' });
    const candidates = (found.json() as { candidates: Array<{ videoId: string }> }).candidates;
    expect(candidates.length).toBeGreaterThan(0);
    expect((await learnedOf(s, 'fxdancekar1')).statusCode).toBe(404);

    const dance = candidates[0]!.videoId;
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}`, payload: { document: learned(dance) } })).statusCode).toBe(200);
    // D-113: found by the search, but nobody checked where the moves start: not shown yet.
    expect((await learnedOf(s, 'fxdancekar1')).statusCode).toBe(404);
    await publish(s, dance, 'fxdancekar1');
    const units = s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id);
    const read = await learnedOf(s, 'fxdancekar1');
    expect(read.statusCode).toBe(200);
    expect((read.json() as { sourceVideoId: string }).sourceVideoId).toBe(dance);
    expect(s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id)).toBe(units);
    // A video that never looked for its dance video gets nothing (nothing is searched here).
    expect((await learnedOf(s, VIDEO)).statusCode).toBe(404);
  });

  it('[F-M13-07] a song learned from a dance for two says so (D-205)', async () => {
    const s = await start();
    const admin = await s.admin();
    const found = await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=fxdancekar1' });
    const dance = (found.json() as { candidates: Array<{ videoId: string }> }).candidates[0]!.videoId;
    const learn = (title: string) => admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}`, payload: { document: learned(dance), title } });
    expect((await learn('Starlit Steps 2인 안무 커버')).statusCode).toBe(200);
    await publish(s, dance, 'fxdancekar1');
    const info = await danceOf(s, 'fxdancekar1');
    expect(info.body).toEqual({ support: 'full', choreography: null, learned: true, learnedOffsetSec: 0, duet: true });
    expect(sanitizeDanceInfo(info.body)).toEqual(info.body);
  });

  it('[F-M12-17] the coach dances only learned songs by default; songs say whether they were learned (D-104)', async () => {
    const s = await start();
    const admin = await s.admin();
    const songs = (ids: string) => s.app.inject({ method: 'GET', url: `/api/dance/learned-songs?ids=${ids}` });
    // Learned only (the default): no practice routine, and registered choreography is not used.
    expect((await danceOf(s, VIDEO)).body).toEqual({ support: 'none', choreography: null, learned: false });
    await admin({ method: 'POST', url: '/api/admin/dance/choreographies', payload: registration() });
    expect((await danceOf(s, VIDEO)).body).toEqual({ support: 'none', choreography: null, learned: false });

    // The noraebang video found its dance video, and that dance video was learned.
    const found = await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=fxdancekar1' });
    const dance = (found.json() as { candidates: Array<{ videoId: string }> }).candidates[0]!.videoId;
    expect((await songs(`fxdancekar1,${VIDEO},${dance}`)).json()).toEqual({ ids: [] });
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}`, payload: { document: learned(dance) } })).statusCode).toBe(200);
    expect((await songs('fxdancekar1')).json()).toEqual({ ids: [] });
    await publish(s, dance, 'fxdancekar1');
    const units = s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id);
    const info = await danceOf(s, 'fxdancekar1');
    expect(info.body).toEqual({ support: 'full', choreography: null, learned: true, learnedOffsetSec: 0 });
    expect(sanitizeDanceInfo(info.body)).toEqual(info.body);
    expect((await danceOf(s, dance)).body.learned).toBe(true);
    const marked = await songs(`fxdancekar1,${VIDEO},${dance}`);
    expect(marked.statusCode).toBe(200);
    expect(marked.json()).toEqual({ ids: ['fxdancekar1', dance] });
    // Nothing is searched for the marks or the coach.
    expect(s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id)).toBe(units);

    // Learned choreography comes before registered choreography in the old mode too.
    await setSetting(s, 'dance.config', { learnedOnly: false });
    expect((await danceOf(s, 'fxdancekar1')).body.learned).toBe(true);
    expect((await danceOf(s, VIDEO)).body.support).toBe('partial');
    // A video switched off stays off.
    await admin({ method: 'PUT', url: '/api/admin/dance/blocked/fxdancekar1', payload: { note: 'x' } });
    expect((await danceOf(s, 'fxdancekar1')).body).toEqual({ support: 'none', choreography: null, learned: false });

    // Bad requests are refused; the marks go with the dance coach.
    for (const ids of ['', 'bad id', Array.from({ length: 51 }, () => VIDEO).join(',')]) expect((await songs(encodeURIComponent(ids))).statusCode, ids).toBe(400);
    await setSetting(s, 'features', { danceCoach: false });
    expect((await songs(VIDEO)).statusCode).toBe(403);
  });

  it('[F-M12-19] everyone sees the songs the coach can dance: one entry per song, playable ones only (D-105)', async () => {
    const s = await start();
    const admin = await s.admin();
    const list = async () => {
      const response = await s.app.inject({ method: 'GET', url: '/api/dance/songs' });
      return { status: response.statusCode, songs: response.statusCode === 200 ? (response.json() as { songs: Array<{ videoId: string; title: string; channelTitle: string }> }).songs : [] };
    };
    expect(await list()).toEqual({ status: 200, songs: [] });
    await s.db.query(`INSERT INTO review_channels (channel_id, title, country, added_at) VALUES ('UCky', '노래방 채널', 'KR', now())`);
    const listed = (videoId: string, songKey: string, version = 'standard', extra = '') =>
      s.db.query(`INSERT INTO review_videos (video_id, channel_id, title, added_at, checked_at, version, song_key${extra ? ', gone_at' : ''}) VALUES ($1, $2, $3, now(), now(), $4, $5${extra ? ', now()' : ''})`, [
        videoId,
        songKey.split('|')[0],
        `[노래방] ${videoId}`,
        version,
        songKey,
      ]);
    const linked = (videoId: string, dance: string) =>
      s.db.query(`INSERT INTO dance_video_links (video_id, candidates, found, looked_up_at) VALUES ($1, $2::jsonb, true, now())`, [
        videoId,
        JSON.stringify([{ videoId: dance, title: `Dance ${dance}`, channelTitle: 'Studio', durationSec: 200 }]),
      ]);
    await listed('songKY00001', 'UCky|hypeboy|singer');
    await listed('songTJ00001', 'UCtj|hypeboy|singer'); // the same song in another channel
    await listed('songKY00002', 'UCky|ditto|singer');
    await listed('songKY00003', 'UCky|gone|singer', 'standard', 'gone');
    await listed('songKY00004', 'UCky|other|singer'); // its dance video was not learned
    await listed('songKY00005', 'UCky|ditto|singer', 'no_melody'); // only this version found the dance video
    for (const [song, dance] of [['songKY00001', 'danceHype01'], ['songTJ00001', 'danceHype01'], ['songKY00005', 'danceDitt01'], ['songKY00003', 'danceGone01'], ['songKY00004', 'danceNone01']] as const) await linked(song, dance);
    const learn = (dance: string) => {
      const recorder = new DanceRecorder();
      for (let i = 0; i < 20; i += 1) recorder.add(5 + i / LEARNED_FPS, [landmarksFromRig(solvePose({ ...STANCE, armRaiseL: 40 + i * 5 }), { aspect: 16 / 9, scale: 0.5 })], 16 / 9);
      return admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}`, payload: { document: encodeLearned(recorder.finish(dance)!) } });
    };
    for (const dance of ['danceHype01', 'danceGone01', 'danceDitt01']) expect((await learn(dance)).statusCode).toBe(200);
    // D-113: shown to visitors once the operator checked the start of each found pair.
    expect((await list()).songs).toEqual([]);
    for (const [song, dance] of [['songKY00001', 'danceHype01'], ['songTJ00001', 'danceHype01'], ['songKY00005', 'danceDitt01'], ['songKY00003', 'danceGone01']] as const) await publish(s, dance, song);

    const units = s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id);
    const shown = await list();
    expect(shown.status).toBe(200);
    // Newest learned first; one entry for hypeboy; the removed video is not offered.
    expect(shown.songs.map((song) => song.videoId)).toEqual(['songKY00002', expect.stringMatching(/^song(KY|TJ)00001$/)]);
    expect(shown.songs[0]).toMatchObject({ title: '[노래방] songKY00002', channelTitle: '노래방 채널' });
    // The ordinary backing track is offered, and the coach dances it with what its melody-removed
    // version found; another channel's video of the song is not changed.
    expect((await danceOf(s, 'songKY00002')).body).toEqual({ support: 'full', choreography: null, learned: true, learnedOffsetSec: 0 });
    expect(((await s.app.inject({ method: 'GET', url: '/api/dance/learned?videoId=songKY00002' })).json() as { sourceVideoId: string }).sourceVideoId).toBe('danceDitt01');
    expect((await s.app.inject({ method: 'GET', url: '/api/dance/learned-songs?ids=songKY00002,songKY00005,songKY00004' })).json()).toEqual({ ids: ['songKY00002', 'songKY00005'] });
    expect((await danceOf(s, 'songKY00004')).body.learned).toBe(false);
    expect(s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id)).toBe(units);

    // The operator sees why the list shows a song's ordinary backing track or not.
    await listed('songKY00006', 'UCky|ditto-typo|singer'); // the same catalogue number, grouped as another song
    await s.db.query(`UPDATE review_videos SET catalog = 'KY.1' WHERE video_id IN ('songKY00005', 'songKY00006')`);
    await listed('songKY00007', 'UCky|gone2|singer', 'no_melody');
    await listed('songKY00008', 'UCky|gone2|singer', 'standard', 'gone');
    await linked('songKY00007', 'danceGone01');
    await linked('notListed01', 'danceGone01');
    await publish(s, 'danceGone01', 'songKY00007');
    const listing = (await admin({ method: 'GET', url: '/api/admin/dance/learned-listing' })).json() as { listing: Record<string, Array<{ songVideoId: string; reason: string; standardVideoId: string | null }>> };
    expect(listing.listing.danceDitt01).toEqual([{ songVideoId: 'songKY00005', version: 'no_melody', standardVideoId: 'songKY00002', reason: 'standard_shown' }]);
    expect(listing.listing.danceGone01).toEqual([
      { songVideoId: 'notListed01', version: null, standardVideoId: null, reason: 'not_in_catalogue' },
      { songVideoId: 'songKY00003', version: 'standard', standardVideoId: 'songKY00003', reason: 'standard_gone' },
      { songVideoId: 'songKY00007', version: 'no_melody', standardVideoId: 'songKY00008', reason: 'standard_gone' },
    ]);
    await s.db.query(`UPDATE review_videos SET song_key = 'UCky|ditto-old|singer' WHERE video_id = 'songKY00002'`);
    await s.db.query(`UPDATE review_videos SET catalog = 'KY.1' WHERE video_id = 'songKY00002'`);
    expect(((await admin({ method: 'GET', url: '/api/admin/dance/learned-listing' })).json() as typeof listing).listing.danceDitt01![0]!.reason).toBe('standard_other_song');
    await s.db.query(`UPDATE review_videos SET song_key = 'UCky|ditto|singer' WHERE video_id = 'songKY00002'`);
    expect([401, 403]).toContain((await s.app.inject({ method: 'GET', url: '/api/admin/dance/learned-listing' })).statusCode);

    // What was learned now records how steady it was (D-105), and the camera cuts (D-109).
    const learned = (await admin({ method: 'GET', url: '/api/admin/dance/learned' })).json() as { learned: Array<{ quality: { jitter: number; switchesPerMin: number; unclear: number } | null }> };
    expect(learned.learned[0]!.quality).toEqual({ jitter: expect.any(Number), reader: LEARNED_READER, switchesPerMin: 0, unclear: 0, grouped: 0, dropped: 0, cutsPerMin: 0, repaired: 0, jumps: 0 });

    // A video switched off is not offered; the list goes with the dance coach.
    await admin({ method: 'PUT', url: '/api/admin/dance/blocked/songKY00002', payload: { note: 'x' } });
    expect((await list()).songs.map((song) => song.videoId)).toEqual(['songKY00005', 'songKY00007', expect.stringMatching(/^song(KY|TJ)00001$/)]);
    await setSetting(s, 'features', { danceCoach: false });
    expect((await list()).status).toBe(403);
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

  it('[F-M12-22] a dance video names its song: the operator confirms it and every version of the song uses what was learned (D-110)', async () => {
    const s = await start();
    const admin = await s.admin();
    await s.db.query(`INSERT INTO review_channels (channel_id, title, country, added_at) VALUES ('UCky', 'KY 노래방', 'KR', now()), ('UCtj', 'TJ 노래방', 'KR', now())`);
    const listed = (videoId: string, channel: string, title: string, songKey: string, version = 'standard') =>
      s.db.query(`INSERT INTO review_videos (video_id, channel_id, title, added_at, checked_at, version, song_key) VALUES ($1, $2, $3, now(), now(), $4, $5)`, [videoId, channel, title, version, songKey]);
    await listed('songKY00001', 'UCky', 'Starlit Steps - Neon Comet (KY.12345) / KY 노래방', 'UCky|starlitsteps|neoncomet');
    await listed('songKY00002', 'UCky', 'Starlit Steps - Neon Comet (KY.12346) [멜로디제거] / KY 노래방', 'UCky|starlitsteps|neoncomet', 'no_melody');
    await listed('songTJ00001', 'UCtj', '[TJ노래방] Starlit Steps - Neon Comet / TJ 노래방', 'UCtj|starlitsteps|neoncomet');
    await listed('songKY00003', 'UCky', 'Starlit Love - Someone Else (KY.12347) / KY 노래방', 'UCky|starlitlove|someoneelse');
    await listed('songKY00004', 'UCky', 'Comet - Neon (KY.12348) / KY 노래방', 'UCky|comet|neon');

    // The provider's title of the dance video: "Neon Comet - Starlit Steps Dance Cover by Mina".
    const match = await admin({ method: 'GET', url: '/api/admin/dance/song-match?danceVideoId=fxdancecov1' });
    expect(match.statusCode).toBe(200);
    const body = match.json() as { title: string; songs: Array<{ songTitle: string; artist: string; artistFound: boolean; videos: Array<{ videoId: string }> }> };
    expect(body.title).toContain('Starlit Steps');
    expect(body.songs[0]).toMatchObject({ songTitle: 'Starlit Steps', artist: 'Neon Comet', artistFound: true });
    // One video per channel, the ordinary backing track first; the other song is not offered first.
    expect(body.songs[0]!.videos.map((video) => video.videoId).sort()).toEqual(['songKY00001', 'songTJ00001']);
    expect(body.songs.map((song) => song.songTitle)).not.toContain('Starlit Love');

    // Saved with the song confirmed: the song's videos (and their other versions) use it, without a search.
    const units = s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id);
    const saved = await admin({ method: 'PUT', url: '/api/admin/dance/learned/fxdancecov1', payload: { document: learned('fxdancecov1'), title: body.title, songVideoIds: ['songKY00001', 'songTJ00001'] } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ linked: 2 });
    // D-113: shown once the operator checked the start against each linked video.
    expect((await learnedOf(s, 'songKY00001')).statusCode).toBe(404);
    for (const song of ['songKY00001', 'songTJ00001']) await admin({ method: 'PUT', url: `/api/admin/dance/learned/fxdancecov1/songs/${song}`, payload: { timingConfirmed: true } });
    for (const id of ['songKY00001', 'songKY00002', 'songTJ00001']) expect(((await learnedOf(s, id)).json() as { sourceVideoId: string }).sourceVideoId).toBe('fxdancecov1');
    expect((await learnedOf(s, 'songKY00003')).statusCode).toBe(404);
    expect((await s.app.inject({ method: 'GET', url: '/api/dance/learned-songs?ids=songKY00002,songKY00003' })).json()).toEqual({ ids: ['songKY00002'] });
    const songs = (await s.app.inject({ method: 'GET', url: '/api/dance/songs' })).json() as { songs: Array<{ videoId: string }> };
    expect(songs.songs).toHaveLength(1);
    const listing = (await admin({ method: 'GET', url: '/api/admin/dance/learned-listing' })).json() as { listing: Record<string, Array<{ songVideoId: string }>> };
    expect(listing.listing.fxdancecov1!.map((item) => item.songVideoId)).toEqual(['songKY00001', 'songTJ00001']);
    expect(s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id)).toBe(units);

    // Learned again without naming the song: the links stay; removed with what was learned.
    await admin({ method: 'PUT', url: '/api/admin/dance/learned/fxdancecov1', payload: { document: learned('fxdancecov1') } });
    expect((await learnedOf(s, 'songKY00002')).statusCode).toBe(200);
    await admin({ method: 'DELETE', url: '/api/admin/dance/learned/fxdancecov1' });
    expect((await learnedOf(s, 'songKY00001')).statusCode).toBe(404);
    expect((await s.db.query('SELECT 1 FROM learned_song_links')).length).toBe(0);

    // Only the operator; a wrong id is refused.
    expect([401, 403]).toContain((await s.app.inject({ method: 'GET', url: '/api/admin/dance/song-match?danceVideoId=fxdancecov1' })).statusCode);
    expect((await admin({ method: 'GET', url: '/api/admin/dance/song-match?danceVideoId=bad' })).statusCode).toBe(400);
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/learned/fxdancecov1', payload: { document: learned('fxdancecov1'), songVideoIds: ['bad id'] } })).statusCode).toBe(400);
  });
});

describe('M12 learned links outlive the search results; unlinking; the start of the moves (review fixes)', () => {
  const learned = (source: string) => {
    const recorder = new DanceRecorder();
    for (let i = 0; i < 20; i += 1) recorder.add(5 + i / LEARNED_FPS, [landmarksFromRig(solvePose({ ...STANCE, armRaiseL: 40 + i * 5 }), { aspect: 16 / 9, scale: 0.5 })], 16 / 9);
    return encodeLearned(recorder.finish(source)!);
  };
  const dancePut = (admin: Awaited<ReturnType<TestServer['admin']>>, dance: string, payload: Record<string, unknown>) =>
    admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}`, payload: { document: learned(dance), ...payload } });
  const candidatesOf = async (s: TestServer, videoId: string) => ((await s.app.inject({ method: 'GET', url: `/api/dance/video?videoId=${videoId}` })).json() as { candidates: Array<{ videoId: string }> }).candidates;

  it('[F-M12-15] a song learned automatically still has its dance after the search results are deleted', async () => {
    const s = await start();
    const admin = await s.admin();
    const dance = (await candidatesOf(s, 'fxdancekar1'))[0]!.videoId;
    // What the automatic learning saves: the noraebang video that found the dance video, as an automatic link.
    expect((await dancePut(admin, dance, { songVideoIds: ['fxdancekar1'], autoLinked: true })).json()).toMatchObject({ linked: 1 });
    await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/fxdancekar1`, payload: { timingConfirmed: true } });
    await s.db.query("UPDATE dance_video_links SET looked_up_at = now() - interval '30 days'");
    expect(await s.ctx.danceVideo.prune()).toBe(1);
    expect(((await s.app.inject({ method: 'GET', url: '/api/dance?videoId=fxdancekar1' })).json() as { learned: boolean }).learned).toBe(true);
    expect((await s.app.inject({ method: 'GET', url: '/api/dance/learned?videoId=fxdancekar1' })).statusCode).toBe(200);
    // It is not offered to be learned again, and the operator sees it was found automatically.
    const queue = (await admin({ method: 'GET', url: '/api/admin/dance/learn-queue' })).json() as { items: unknown[]; notLookedUp: string[] };
    expect(queue.notLookedUp).not.toContain('fxdancekar1');
    const links = (await admin({ method: 'GET', url: '/api/admin/dance/learned-links' })).json() as { links: Record<string, Array<{ songVideoId: string; auto: boolean }>> };
    expect(links.links[dance]).toMatchObject([{ songVideoId: 'fxdancekar1', auto: true }]);
    // An operator's confirmation of the same pair makes it a confirmed link; a later automatic save does not undo it.
    await dancePut(admin, dance, { songVideoIds: ['fxdancekar1'] });
    await dancePut(admin, dance, { songVideoIds: ['fxdancekar1'], autoLinked: true });
    expect(((await admin({ method: 'GET', url: '/api/admin/dance/learned-links' })).json() as { links: Record<string, Array<{ auto: boolean }>> }).links[dance]![0]!.auto).toBe(false);
  });

  it('[F-M12-15] the migration keeps the links of what was already learned from the search results', async () => {
    const s = await start();
    const admin = await s.admin();
    const dance = (await candidatesOf(s, 'fxdancekar1'))[0]!.videoId;
    await dancePut(admin, dance, {});
    expect((await s.db.query('SELECT 1 FROM learned_song_links')).length).toBe(0);
    const { MIGRATIONS } = await import('../../apps/server/src/db/migrations');
    const step = MIGRATIONS.find((migration) => migration.id === '020_learned_links_permanent')!;
    await s.db.exec(step.sql);
    expect((await s.db.query<{ auto: boolean; song_video_id: string }>('SELECT auto, song_video_id FROM learned_song_links')).map((row) => [row.song_video_id, row.auto])).toEqual([['fxdancekar1', true]]);
  });

  it('[F-M12-35] starting the learning over clears what was learned and everything waiting, keeps a copy without the titles, and leaves the hand-made choreography (D-121)', async () => {
    const s = await start();
    const admin = await s.admin();
    await dancePut(admin, 'fxdancecov1', { songVideoIds: ['songKY00001'] });
    await admin({ method: 'POST', url: '/api/admin/dance/inbox', payload: { text: 'fxminaoth01' } });
    await s.ctx.learnQueue.recordAttempt({ danceVideoId: 'fxdancemir1', songVideoId: '', title: 'x', status: 'review', reason: 'low_score', coverage: 0.5 });
    await admin({ method: 'PUT', url: '/api/admin/settings/dance.learn', payload: { value: { priorityArtists: ['Mina'], nameAliases: [], searchSungSongs: false, autoFindSongsPerDay: 7 } } });
    const handMade = (await s.db.query('SELECT 1 FROM choreographies')).length;
    const { MIGRATIONS } = await import('../../apps/server/src/db/migrations');
    // (The test database ran it when it was made, empty: run it again as on a server with data.)
    await s.db.exec('DROP TABLE learned_choreography_backup_024; DROP TABLE learned_song_links_backup_024;');
    await s.db.exec(MIGRATIONS.find((migration) => migration.id === '024_dance_learn_reset')!.sql);
    for (const table of ['learned_choreography', 'learned_song_links', 'learn_attempts', 'dance_inbox', 'dance_channels', 'dance_auto_usage']) {
      expect((await s.db.query(`SELECT 1 FROM ${table}`)).length, table).toBe(0);
    }
    expect((await s.db.query<{ dance_video_id: string; title: string }>('SELECT dance_video_id, title FROM learned_choreography_backup_024')).map((row) => [row.dance_video_id, row.title])).toEqual([['fxdancecov1', '']]);
    expect((await s.db.query('SELECT 1 FROM learned_song_links_backup_024')).length).toBe(1);
    expect((await s.db.query('SELECT 1 FROM choreographies')).length).toBe(handMade);
    expect((await s.db.query("SELECT 1 FROM settings WHERE key = 'dance.learn'")).length).toBe(0);
    expect((await s.app.inject({ method: 'GET', url: '/api/dance/learned?videoId=songKY00001' })).statusCode).toBe(404);
  });

  it('[F-M12-40] D-128: by default only pasted and channel videos are queued; the public status tells the sources without titles', async () => {
    const s = await start();
    expect((await setSetting(s, 'dance.learn', { priorityArtists: ['테스트걸즈'] })).statusCode).toBe(200);
    await s.db.query(`INSERT INTO review_videos (video_id, channel_id, title, added_at, checked_at, version, song_key) VALUES ('girlKY00001', 'UCky', 'x', now(), now(), 'standard', 'UCky|hypeboy|테스트걸즈')`);
    await s.db.query(`INSERT INTO dance_video_links (video_id, candidates, found, looked_up_at, solo_searched) VALUES ('girlKY00001', $1::jsonb, true, now(), true)`, [
      JSON.stringify([{ videoId: 'danceGirl01', title: 'Dance cover', channelTitle: 'Studio', durationSec: 200, solo: true }]),
    ]);
    await s.db.query("INSERT INTO dance_inbox (dance_video_id, source, channel_id, title, song_video_id, status, reason, added_at, read_at) VALUES ('danceInbox1', 'channel', 'UCx', 'Secret title', 'girlKY00001', 'ready', '', now(), now())");
    type Status = { searchSungSongs: boolean; queue: { total: number; pastedOrChannel: number; songSearch: number; prioritySinger: number } };
    const status = async () => {
      const answer = await s.app.inject({ method: 'GET', url: '/api/dance/learn-status' });
      expect(answer.statusCode).toBe(200);
      expect(answer.body).not.toContain('Secret title');
      expect(answer.body).not.toContain('danceInbox1');
      return answer.json() as Status;
    };
    expect(await status()).toMatchObject({ searchSungSongs: false, queue: { total: 1, pastedOrChannel: 1, songSearch: 0, prioritySinger: 0 } });
    expect((await setSetting(s, 'dance.learn', { priorityArtists: ['테스트걸즈'], searchSungSongs: true })).statusCode).toBe(200);
    expect(await status()).toMatchObject({ searchSungSongs: true, queue: { total: 2, pastedOrChannel: 1, songSearch: 1, prioritySinger: 1 } });
  });

  it('[F-M12-41] D-129: a mirrored video pasted is kept and marked; what was left out for it before is forgotten', async () => {
    const s = await start();
    const admin = await s.admin();
    await s.db.query("INSERT INTO dance_inbox (dance_video_id, source, channel_id, title, song_video_id, status, reason, added_at, read_at) VALUES ('fxoldmirror', 'channel', 'UCx', 't', '', 'skipped', 'mirrored', now(), now())");
    const { MIGRATIONS } = await import('../../apps/server/src/db/migrations');
    await s.db.exec(MIGRATIONS.find((migration) => migration.id === '027_dance_mirrored_learned')!.sql);
    expect(await s.db.query("SELECT 1 FROM dance_inbox WHERE dance_video_id = 'fxoldmirror'")).toHaveLength(0);
    await s.db.query("INSERT INTO dance_inbox (dance_video_id, source, channel_id, title, song_video_id, status, reason, added_at, read_at, mirrored) VALUES ('fxnewmirror', 'link', '', 't', '', 'no_song', '', now(), now(), true)");
    expect((await admin({ method: 'GET', url: '/api/admin/dance/mirrored?videoId=fxnewmirror' })).json()).toEqual({ mirrored: true });
    expect((await admin({ method: 'GET', url: '/api/admin/dance/mirrored?videoId=fxdancecov1' })).json()).toEqual({ mirrored: false });
    expect((await s.app.inject({ method: 'GET', url: '/api/admin/dance/mirrored?videoId=fxnewmirror' })).statusCode).toBe(401);
  });

  it('[F-M12-75] D-186: videos the old look called cut off are looked at again; newer looks and what a person said stay', async () => {
    const s = await start();
    const old = '2026-12-26T12:00:00Z';
    const add = (id: string, look: string, at: string, solo: boolean | null, verdict = '') =>
      s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, look, checks, looked_at, solo, verdict) VALUES ('fxdancekar1', $1, 'search', $2, '{}'::jsonb, $3, $4, $5)", [id, look, at, solo, verdict]);
    await add('lookagain01', 'body_hidden', old, null, 'use');
    await add('lookagain02', 'dancer_size', old, null);
    await add('lookstays01', 'body_hidden', '2026-12-27T01:00:00Z', null);
    await add('lookstays02', 'body_hidden', old, true);
    await add('lookstays03', 'not_solo', old, null);
    const { MIGRATIONS } = await import('../../apps/server/src/db/migrations');
    await s.db.exec(MIGRATIONS.find((migration) => migration.id === '046_dance_finds_look_again')!.sql);
    const rows = await s.db.query<{ id: string; look: string | null; bare: boolean; verdict: string }>("SELECT dance_video_id AS id, look, checks IS NULL AND looked_at IS NULL AS bare, verdict FROM dance_finds WHERE dance_video_id LIKE 'look%' ORDER BY 1");
    expect(rows).toEqual([
      { id: 'lookagain01', look: null, bare: true, verdict: 'use' },
      { id: 'lookagain02', look: null, bare: true, verdict: '' },
      { id: 'lookstays01', look: 'body_hidden', bare: false, verdict: '' },
      { id: 'lookstays02', look: 'body_hidden', bare: false, verdict: '' },
      { id: 'lookstays03', look: 'not_solo', bare: false, verdict: '' },
    ]);
  });

  it('[F-M12-76] D-187: looks that ended early and starts by chance are made again, held songs wait for their turn; what a person said or visitors have stays', async () => {
    const s = await start();
    const add = (id: string, look: string | null, pictures: number, sound: string, more: { solo?: boolean; verdict?: string } = {}) =>
      s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, kind, look, checks, looked_at, sound, solo, verdict) VALUES ('fxdancekar1', $1, 'search', 'dance', $2, $3::jsonb, now(), $4, $5, $6)", [id, look, JSON.stringify({ pictures }), sound, more.solo ?? null, more.verdict ?? '']);
    await add('again000001', 'not_solo', 30, '');
    await add('again000002', 'camera_cuts', 2, '');
    await add('again000003', '', 36, 'guess');
    await add('stays000001', '', 36, 'sure', { verdict: 'use' });
    await add('stays000002', 'not_solo', 4, 'guess', { solo: true });
    await add('stays000003', 'not_solo', 4, '', { verdict: 'drop' });
    const held = (id: string, reason: string) => s.db.query("INSERT INTO song_work (song_video_id, status, reason, added_at, updated_at) VALUES ($1, 'held', $2, now(), now())", [id, reason]);
    await held('heldcheck01', 'check');
    await held('heldtiming1', 'timing');
    await held('heldputoff1', 'operator');
    const { MIGRATIONS } = await import('../../apps/server/src/db/migrations');
    await s.db.exec(MIGRATIONS.find((migration) => migration.id === '047_no_waiting_for_a_press')!.sql);
    const rows = await s.db.query<{ id: string; look: string | null; sound: string }>("SELECT dance_video_id AS id, look, sound FROM dance_finds WHERE dance_video_id ~ '^(again|stays)' ORDER BY 1");
    expect(rows.map((row) => [row.id, row.look, row.sound])).toEqual([
      ['again000001', null, ''],
      ['again000002', null, ''],
      ['again000003', '', ''],
      ['stays000001', '', 'sure'],
      ['stays000002', 'not_solo', 'guess'],
      ['stays000003', 'not_solo', ''],
    ]);
    expect((await s.db.query<{ id: string; status: string }>('SELECT song_video_id AS id, status FROM song_work ORDER BY 1')).map((row) => [row.id, row.status])).toEqual([['heldcheck01', 'waiting'], ['heldputoff1', 'held'], ['heldtiming1', 'waiting']]);
  });

  it('[F-M12-76] D-187: a dance that was scanned in vain, or turned down again after another scan, is one another video is needed for', async () => {
    const s = await start();
    const quality = (frames: number) => JSON.stringify({ quality: null, frames });
    await s.db.query("INSERT INTO learn_attempts (dance_video_id, song_video_id, title, status, reason, coverage, tried_at) VALUES ('invain00001', 'fxdancekar1', '', 'review', 'low_score', 0, now()), ('leftout0001', 'fxdancekar1', '', 'skipped', 'operator', 0, now())");
    for (const id of ['poordance01', 'usedance001']) await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage) VALUES ($1, '', $2, 0, 0)", [id, quality(0)]);
    await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, auto, offset_sec, timing_confirmed, review, review_at) VALUES ('poordance01', 'fxdancekar1', true, 0, false, 'poor', now()), ('usedance001', 'fxdancekar1', true, 0, true, '', NULL)");
    await s.ctx.danceFinds.addSong('fxdancekar1');
    const { spentDances } = await import('@gk/dance-board');
    const { own, duties } = (await s.ctx.danceDuties.read())[0]!;
    expect([...spentDances(own)].sort()).toEqual(['invain00001', 'poordance01']);
    // Visitors have one: only its music video is left, and (D-214) another scan, for it was read an earlier way.
    expect(duties).toEqual([{ who: 'server', step: 'find_mv', videoId: '' }, { who: 'laptop', step: 'renew', videoId: 'usedance001' }]);
  });

  it('[F-M12-42] D-130: a song the reviewed lists do not hold yet is found with the song search', async () => {
    const s = await start();
    const admin = await s.admin();
    await s.db.query("INSERT INTO dance_inbox (dance_video_id, source, channel_id, title, song_video_id, status, reason, added_at, read_at) VALUES ('fxnosong001', 'channel', 'UCx', 'Neon Comet(네온코멧) - Starlit Steps(스타릿스텝) dance cover', '', 'no_song', '', now(), now())");
    expect(await s.ctx.learned.songsForDance('Neon Comet(네온코멧) - Starlit Steps(스타릿스텝) dance cover')).toEqual([]);
    const found = await s.ctx.danceInbox.searchSongs('Neon Comet(네온코멧) - Starlit Steps(스타릿스텝) dance cover', []);
    expect(found[0]).toMatchObject({ artistFound: true });
    expect(found[0]!.videos[0]!.videoId).toBe('fxdancekar1');
    expect(await s.ctx.danceInbox.rematch()).toBe(1);
    const row = (await s.db.query<{ status: string; song_video_id: string }>("SELECT status, song_video_id FROM dance_inbox WHERE dance_video_id = 'fxnosong001'"))[0]!;
    expect(row.status).toBe('ready');
    expect(row.song_video_id).toBe(found[0]!.videos[0]!.videoId);
    // A video searched for a short while ago is not searched again (quota), even when it would be found.
    await s.db.query("INSERT INTO dance_inbox (dance_video_id, source, channel_id, title, song_video_id, status, reason, added_at, read_at, song_searched_at) VALUES ('fxnosong002', 'channel', 'UCx', 'Neon Comet - Starlit Steps cover', '', 'no_song', '', now(), now(), now())");
    expect(await s.ctx.danceInbox.rematch()).toBe(0);
    await s.db.query("UPDATE dance_inbox SET song_searched_at = now() - interval '8 days' WHERE dance_video_id = 'fxnosong002'");
    expect(await s.ctx.danceInbox.rematch()).toBe(1);
    // D-131: why a song was not settled is kept and counted on the public status.
    await s.db.query("INSERT INTO dance_inbox (dance_video_id, source, channel_id, title, song_video_id, status, reason, added_at, read_at) VALUES ('fxnosong004', 'channel', 'UCx', 'Quiet Harbor - Paper Lantern dance cover', '', 'no_song', '', now(), now())");
    expect(await s.ctx.danceInbox.rematch()).toBe(0);
    expect((await s.db.query<{ song_miss: string }>("SELECT song_miss FROM dance_inbox WHERE dance_video_id = 'fxnosong004'"))[0]!.song_miss).toBe('no_karaoke');
    const status = (await s.app.inject({ method: 'GET', url: '/api/dance/learn-status' })).json() as { inboxSongMiss: Record<string, number> };
    expect(status.inboxSongMiss).toEqual({ no_karaoke: 1 });
    // At most 40 searches in any 24 hours (quota): with 40 already spent, nothing is searched.
    await s.db.query("INSERT INTO dance_inbox (dance_video_id, source, channel_id, title, song_video_id, status, reason, added_at, read_at, song_searched_at) SELECT 'fxspent' || lpad(n::text, 4, '0'), 'channel', 'UCx', 'vlog', '', 'no_song', '', now(), now(), now() FROM generate_series(1, 40) AS n");
    await s.db.query("INSERT INTO dance_inbox (dance_video_id, source, channel_id, title, song_video_id, status, reason, added_at, read_at) VALUES ('fxnosong003', 'channel', 'UCx', 'Neon Comet - Starlit Steps cover 2', '', 'no_song', '', now(), now())");
    expect(await s.ctx.danceInbox.rematch()).toBe(0);
    // "비슷한 곡 더 찾기" asks the search too when the lists hold nothing.
    const answer = (await admin({ method: 'GET', url: '/api/admin/dance/song-match?danceVideoId=fxnosong001&q=Neon%20Comet%20Starlit%20Steps' })).json() as { songs: Array<{ videos: Array<{ videoId: string }> }> };
    expect(answer.songs[0]?.videos[0]?.videoId).toBe('fxdancekar1');
  });

  it('[F-M12-31] D-127: what the removed group, stage and length rules left out is forgotten; mirrored stays out', async () => {
    const s = await start();
    for (const [id, reason] of [['fxgroup0001', 'group'], ['fxstage0001', 'moving_camera'], ['fxlong00001', 'too_long'], ['fxvlog00001', 'not_dance'], ['fxdancemir1', 'mirrored']]) {
      await s.db.query("INSERT INTO dance_inbox (dance_video_id, source, channel_id, title, song_video_id, status, reason, added_at, read_at) VALUES ($1, 'channel', 'UCx', 't', '', 'skipped', $2, now(), now())", [id, reason]);
    }
    const { MIGRATIONS } = await import('../../apps/server/src/db/migrations');
    await s.db.exec(MIGRATIONS.find((migration) => migration.id === '025_dance_title_rules_removed')!.sql);
    expect((await s.db.query<{ dance_video_id: string }>('SELECT dance_video_id FROM dance_inbox')).map((row) => row.dance_video_id)).toEqual(['fxdancemir1']);
  });

  it('[F-M12-36] a video taken off the lists stays off when pasted again; songs are found from words the operator types (D-122)', async () => {
    const s = await start();
    const admin = await s.admin();
    await admin({ method: 'POST', url: '/api/admin/dance/inbox', payload: { text: 'fxminaoth01' } });
    await dancePut(admin, 'fxdancecov1', { songVideoIds: ['songKY00001'] });
    for (const id of ['fxminaoth01', 'fxdancecov1']) {
      expect((await admin({ method: 'POST', url: `/api/admin/dance/exclude/${id}`, payload: { title: 'x' } })).statusCode).toBe(200);
    }
    expect((await s.db.query('SELECT 1 FROM learned_choreography')).length).toBe(0);
    const offLists = async () => ({
      attempts: (await s.db.query<{ dance_video_id: string; reason: string }>('SELECT dance_video_id, reason FROM learn_attempts ORDER BY dance_video_id')).map((row) => [row.dance_video_id, row.reason]),
      inbox: (await s.db.query<{ status: string; reason: string }>("SELECT status, reason FROM dance_inbox WHERE dance_video_id = 'fxminaoth01'")).map((row) => [row.status, row.reason]),
    });
    const expected = { attempts: [['fxdancecov1', 'excluded'], ['fxminaoth01', 'excluded']], inbox: [['skipped', 'excluded']] };
    expect(await offLists()).toEqual(expected);
    // Pasted again: still off (a video skipped with "건너뛰기" would come back, D-118).
    await admin({ method: 'POST', url: '/api/admin/dance/inbox', payload: { text: 'fxminaoth01 fxdancecov1' } });
    expect(await offLists()).toEqual(expected);
    const queue = (await admin({ method: 'GET', url: '/api/admin/dance/learn-queue?videos=fxminaoth01,fxdancecov1' })).json() as { items: Array<{ danceVideoId: string }> };
    expect(queue.items.map((item) => item.danceVideoId)).toEqual([]);
    expect((await admin({ method: 'POST', url: '/api/admin/dance/exclude/bad', payload: {} })).statusCode).toBe(400);
    expect([401, 403]).toContain((await s.app.inject({ method: 'POST', url: '/api/admin/dance/exclude/fxminaoth01', payload: {} })).statusCode);

    // "비슷한 곡 더 찾기": the catalogue is searched with the operator's words, without the provider.
    await s.db.query(`INSERT INTO review_channels (channel_id, title, country, added_at) VALUES ('UCky', 'KY 노래방', 'KR', now())`);
    await s.db.query(`INSERT INTO review_videos (video_id, channel_id, title, added_at, checked_at, version, song_key) VALUES ('songKY00001', 'UCky', 'Starlit Steps - Neon Comet (KY.12345) / KY 노래방', now(), now(), 'standard', 'UCky|starlitsteps|neoncomet')`);
    const units = s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id);
    const typed = (await admin({ method: 'GET', url: `/api/admin/dance/song-match?danceVideoId=fxminaoth01&q=${encodeURIComponent('Neon Comet Starlit Steps')}&limit=10` })).json() as { title: string; songs: Array<{ songTitle: string }> };
    expect(typed.title).toBe('Neon Comet Starlit Steps');
    expect(typed.songs.map((song) => song.songTitle)).toContain('Starlit Steps');
    expect(s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id)).toBe(units);
    expect((await admin({ method: 'GET', url: '/api/admin/dance/song-match?danceVideoId=fxminaoth01&q=x&limit=99' })).statusCode).toBe(400);
  });

  it('[F-M12-23] a wrong link is cut without removing what was learned; only the operator can', async () => {
    const s = await start();
    const admin = await s.admin();
    const dance = 'fxdancecov1';
    await dancePut(admin, dance, { songVideoIds: ['songKY00001', 'songTJ00001'] });
    for (const song of ['songKY00001', 'songTJ00001']) await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/${song}`, payload: { timingConfirmed: true } });
    expect((await s.app.inject({ method: 'GET', url: '/api/dance/learned?videoId=songKY00001' })).statusCode).toBe(200);
    expect((await admin({ method: 'DELETE', url: `/api/admin/dance/learned/${dance}/songs/songKY00001` })).statusCode).toBe(200);
    expect((await s.app.inject({ method: 'GET', url: '/api/dance/learned?videoId=songKY00001' })).statusCode).toBe(404);
    expect((await s.app.inject({ method: 'GET', url: '/api/dance/learned?videoId=songTJ00001' })).statusCode).toBe(200);
    expect((await admin({ method: 'GET', url: '/api/admin/dance/learned' })).json()).toMatchObject({ learned: [{ danceVideoId: dance }] });
    expect((await admin({ method: 'DELETE', url: `/api/admin/dance/learned/${dance}/songs/songKY00001` })).statusCode).toBe(404);
    expect([401, 403]).toContain((await s.app.inject({ method: 'DELETE', url: `/api/admin/dance/learned/${dance}/songs/songTJ00001` })).statusCode);
  });

  it('[F-M12-24] the operator sets where the moves start for a song; the answer carries it, a wrong value is refused', async () => {
    const s = await start();
    const admin = await s.admin();
    const dance = 'fxdancecov1';
    await dancePut(admin, dance, { songVideoIds: ['songKY00001'] });
    const offset = (id: string) => s.app.inject({ method: 'GET', url: `/api/dance?videoId=${id}` }).then((r) => (r.json() as { learnedOffsetSec?: number }).learnedOffsetSec);
    // D-113: not shown until the operator checked the start.
    expect(await offset('songKY00001')).toBeUndefined();
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/songKY00001`, payload: { offsetSec: -3.46 } })).statusCode).toBe(200);
    expect(await offset('songKY00001')).toBeUndefined();
    const links = async () => ((await admin({ method: 'GET', url: '/api/admin/dance/learned-links' })).json() as { links: Record<string, Array<{ offsetSec: number; timingConfirmed: boolean }>> }).links[dance]![0];
    expect(await links()).toMatchObject({ offsetSec: -3.5, timingConfirmed: false });
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/songKY00001`, payload: { timingConfirmed: true } })).statusCode).toBe(200);
    expect(await links()).toMatchObject({ offsetSec: -3.5, timingConfirmed: true });
    expect(await offset('songKY00001')).toBe(-3.5);
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/songKY00001`, payload: {} })).statusCode).toBe(400);
    // D-156 [F-M12-53]: a start the program is not sure of leaves a shown dance as it is; before that it is filled in.
    const guess = () => admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/songKY00001`, payload: { offsetSec: 7, keepShown: true } });
    expect((await guess()).statusCode).toBe(200);
    expect(await links()).toMatchObject({ offsetSec: -3.5, timingConfirmed: true });
    await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/songKY00001`, payload: { timingConfirmed: false } });
    await guess();
    expect(await links()).toMatchObject({ offsetSec: 7, timingConfirmed: false });
    await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/songKY00001`, payload: { offsetSec: -3.5, timingConfirmed: true } });
    // The dance video itself and other songs have no shift.
    expect(await offset(dance)).toBe(0);
    for (const bad of [500, 'x', null]) expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/songKY00001`, payload: { offsetSec: bad } })).statusCode).toBe(400);
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/songTJ00001`, payload: { offsetSec: 1 } })).statusCode).toBe(404);
    // Saving what was learned again keeps the shift.
    await dancePut(admin, dance, {});
    expect(await offset('songKY00001')).toBe(-3.5);
  });
});

describe('M12 automatic learning: what to learn next (D-102)', () => {
  const sung = (s: TestServer, videoId: string, plays: number, country = 'KR') =>
    s.db.query(`INSERT INTO playback_reports (video_id, country, ok_count, updated_at) VALUES ($1, $2, $3, now())`, [videoId, country, plays]);
  const linked = (s: TestServer, videoId: string, dances: string[]) =>
    s.db.query(`INSERT INTO dance_video_links (video_id, candidates, found, looked_up_at, solo_searched) VALUES ($1, $2::jsonb, $3, now(), true)`, [
      videoId,
      JSON.stringify(dances.map((id) => ({ videoId: id, title: `Dance ${id}`, channelTitle: 'Studio', durationSec: 200, solo: true }))),
      dances.length > 0,
    ]);
  const doc = (source: string) => {
    const recorder = new DanceRecorder();
    for (let i = 0; i < 10; i += 1) recorder.add(i / LEARNED_FPS, [landmarksFromRig(solvePose(STANCE), { aspect: 16 / 9, scale: 0.5 })], 16 / 9);
    return encodeLearned(recorder.finish(source)!);
  };
  type Queue = { items: Array<{ songVideoId: string; danceVideoId: string; title: string; plays: number }>; notLookedUp: string[] };

  it('[F-M12-16] offers the most sung songs first, one dance video each, and passes over what was learned or tried', async () => {
    const s = await start();
    const admin = await s.admin();
    await sung(s, 'songAAAAA01', 3);
    await sung(s, 'songAAAAA01', 4, 'JP'); // 7 in all
    await sung(s, 'songBBBBB01', 9);
    await sung(s, 'songCCCCC01', 5); // another channel's video of song B: the same dance video
    await sung(s, 'songDDDDD01', 2); // never looked for its dance video
    // D-113: searching for the dance videos of sung songs is chosen in the settings (off by default).
    expect((await setSetting(s, 'dance.learn', { searchSungSongs: true })).statusCode).toBe(200);
    await sung(s, 'songEEEEE01', 8); // looked for, nothing found
    await linked(s, 'songAAAAA01', ['danceAAAA01', 'danceAAAA02']);
    await linked(s, 'songBBBBB01', ['danceBBBB01']);
    await linked(s, 'songCCCCC01', ['danceBBBB01']);
    await linked(s, 'songEEEEE01', []);

    const queue = async () => (await admin({ method: 'GET', url: '/api/admin/dance/learn-queue' })).json() as Queue;
    let q = await queue();
    expect(q.items.map((item) => [item.songVideoId, item.danceVideoId, item.plays])).toEqual([
      ['songBBBBB01', 'danceBBBB01', 9],
      ['songAAAAA01', 'danceAAAA01', 7],
    ]);
    expect(q.items[0]!.title).toBe('Dance danceBBBB01');
    expect(q.notLookedUp).toEqual(['songDDDDD01']);

    // Learned: song B (and song C, which shares its dance video) leave the list.
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/learned/danceBBBB01', payload: { document: doc('danceBBBB01') } })).statusCode).toBe(200);
    // Tried and not kept: the next dance video of song A is offered.
    expect(
      (await admin({ method: 'PUT', url: '/api/admin/dance/learn-attempts/danceAAAA01', payload: { songVideoId: 'songAAAAA01', title: 'Dance A', status: 'review', reason: 'low_coverage', coverage: 0.42 } })).statusCode,
    ).toBe(200);
    q = await queue();
    expect(q.items.map((item) => item.danceVideoId)).toEqual(['danceAAAA02']);

    const attempts = (await admin({ method: 'GET', url: '/api/admin/dance/learn-attempts' })).json() as { attempts: Array<{ danceVideoId: string; reason: string; coverage: number; status: string }> };
    expect(attempts.attempts).toEqual([expect.objectContaining({ danceVideoId: 'danceAAAA01', status: 'review', reason: 'low_coverage', coverage: 0.42 })]);
    // Learned by hand later: the attempt is cleared. Back to the list: offered again.
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/learned/danceAAAA01', payload: { document: doc('danceAAAA01') } })).statusCode).toBe(200);
    expect(((await admin({ method: 'GET', url: '/api/admin/dance/learn-attempts' })).json() as { attempts: unknown[] }).attempts).toHaveLength(0);
    expect((await queue()).items).toHaveLength(0);

    await admin({ method: 'DELETE', url: '/api/admin/dance/learned/danceAAAA01' });
    await admin({ method: 'PUT', url: '/api/admin/dance/learn-attempts/danceAAAA01', payload: { status: 'skipped', reason: 'operator' } });
    expect((await queue()).items.map((item) => item.danceVideoId)).toEqual(['danceAAAA02']);
    expect((await admin({ method: 'DELETE', url: '/api/admin/dance/learn-attempts/danceAAAA01' })).statusCode).toBe(200);
    expect((await queue()).items.map((item) => item.danceVideoId)).toEqual(['danceAAAA01']);
  });

  it('[F-M12-45] the check sheet of a video waiting for the operator is kept with it (D-135)', async () => {
    const s = await start();
    const admin = await s.admin();
    const checks = { pictures: 40, one: 0.9, many: 0.05, none: 0.05, body: 0.7, height: 0.6, light: 120, contrast: 40, front: 0.8, diagonal: 0.15, side: 0.05, covered: 0.02, sharp: 4.2, pixelsW: 960, pixelsH: 540, cutsPerMin: 0, seconds: 20 };
    const put = (payload: object) => admin({ method: 'PUT', url: '/api/admin/dance/learn-attempts/danceCHK001', payload: { songVideoId: '', title: 'Dance', status: 'review', reason: 'low_score', ...payload } });
    expect((await put({ checks })).statusCode).toBe(200);
    const read = async () => ((await admin({ method: 'GET', url: '/api/admin/dance/learn-attempts' })).json() as { attempts: Array<{ checks: unknown }> }).attempts[0]!.checks;
    expect(await read()).toEqual(checks);
    // Recorded again without one (the operator left it out): the sheet stays.
    expect((await put({ status: 'skipped', reason: 'operator' })).statusCode).toBe(200);
    expect(await read()).toEqual(checks);
    // What is not a sheet is not kept.
    await admin({ method: 'DELETE', url: '/api/admin/dance/learn-attempts/danceCHK001' });
    expect((await put({ checks: { pictures: 'many' } })).statusCode).toBe(200);
    expect(await read()).toBeNull();
  });

  it('[F-M12-16] looks up the dance videos of sung songs with the same search and daily limits as visitors', async () => {
    const s = await start();
    const admin = await s.admin();
    await sung(s, 'fxdancekar1', 3);
    expect((await setSetting(s, 'dance.learn', { searchSungSongs: true })).statusCode).toBe(200);
    const looked = await admin({ method: 'POST', url: '/api/admin/dance/learn-queue/lookup', payload: { count: 5 } });
    expect(looked.statusCode).toBe(200);
    expect(looked.json()).toMatchObject({ looked: 1, found: 1, busy: false, left: 0 });
    const q = (await admin({ method: 'GET', url: '/api/admin/dance/learn-queue' })).json() as Queue;
    expect(q.items).toHaveLength(1);
    expect(q.items[0]!.songVideoId).toBe('fxdancekar1');
    expect(q.notLookedUp).toHaveLength(0);
  });

  it('[F-M12-16] only the operator sees and changes the list; a wrong outcome is refused', async () => {
    const s = await start();
    const admin = await s.admin();
    expect([401, 403]).toContain((await s.app.inject({ method: 'GET', url: '/api/admin/dance/learn-queue' })).statusCode);
    expect([401, 403]).toContain((await s.app.inject({ method: 'PUT', url: '/api/admin/dance/learn-attempts/danceAAAA01', payload: { status: 'review', reason: 'no_dancer' } })).statusCode);
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/learn-attempts/danceAAAA01', payload: { status: 'kept', reason: 'no_dancer' } })).statusCode).toBe(400);
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/learn-attempts/danceAAAA01', payload: { status: 'review', reason: 'bored' } })).statusCode).toBe(400);
    // D-105: a shaky result waits for review.
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/learn-attempts/danceAAAA01', payload: { status: 'review', reason: 'unsteady' } })).statusCode).toBe(200);
    expect((await admin({ method: 'DELETE', url: '/api/admin/dance/learn-attempts/danceAAAA01' })).statusCode).toBe(200);
    expect((await admin({ method: 'DELETE', url: '/api/admin/dance/learn-attempts/danceAAAA01' })).statusCode).toBe(404);
  });
});

describe('M12 publishing needs a scan score of 95 (D-115)', () => {
  it('[F-M12-29] a start is checked only for a scan scoring 85 or more (D-189); a scan without a score is not published', async () => {
    const s = await start();
    const admin = await s.admin();
    const frames = Array.from({ length: 100 }, (_, i) => ({ ...STANCE, armRaiseL: 20 + i }));
    const store = async (id: string, quality?: Record<string, number>) => {
      const document = encodeLearned({ version: 1, fps: LEARNED_FPS, startSec: 0, frames, sourceVideoId: id, ...(quality ? { quality: quality as never } : {}) });
      expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${id}`, payload: { document, songVideoIds: ['SCOREsong01'] } })).statusCode).toBe(200);
    };
    await store('SCOREgood01', { jitter: 3, switchesPerMin: 0, unclear: 0.05, dropped: 0.02, cutsPerMin: 0 });
    await store('SCOREshaky1', { jitter: 11, switchesPerMin: 0, unclear: 0.05, dropped: 0.02, cutsPerMin: 0 });
    await store('SCOREnone01');
    const confirm = (id: string) => admin({ method: 'PUT', url: `/api/admin/dance/learned/${id}/songs/SCOREsong01`, payload: { timingConfirmed: true } });
    const shaky = await confirm('SCOREshaky1');
    expect(shaky.statusCode).toBe(409);
    expect(shaky.json()).toMatchObject({ error: { code: 'DANCE_SCORE_TOO_LOW', details: { needed: 85 } } });
    expect((await confirm('SCOREnone01')).statusCode).toBe(409);
    expect((await confirm('SCOREgood01')).statusCode).toBe(200);
    // Only the good one is served for the song; the start of the others can still be set.
    expect(((await s.app.inject({ method: 'GET', url: '/api/dance/learned?videoId=SCOREsong01' })).json() as { sourceVideoId: string }).sourceVideoId).toBe('SCOREgood01');
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/learned/SCOREshaky1/songs/SCOREsong01', payload: { offsetSec: 1 } })).statusCode).toBe(200);
  });
});

describe('M12 the same song learned from more dance videos (D-116)', () => {
  const poseAt = (t: number, noise = 0): Pose => ({
    ...STANCE,
    armRaiseL: 60 + 50 * Math.sin(t * 1.3) + 20 * Math.sin(t * 0.37) + noise,
    armRaiseR: 60 + 50 * Math.cos(t * 0.9) + 15 * Math.sin(t * 0.21) - noise,
    elbowL: 40 + 30 * Math.sin(t * 2.1) + noise,
    kneeR: 20 + 15 * Math.sin(t * 0.7) - noise,
    armSwingL: 20 + 25 * Math.sin(t * 0.53),
  });
  const clean = { jitter: 2, switchesPerMin: 0, unclear: 0, dropped: 0, grouped: 0, cutsPerMin: 0 };
  const doc = (id: string, make: (t: number, i: number) => Pose | null, seconds = 60) =>
    encodeLearned({ version: 1, fps: LEARNED_FPS, startSec: 0, sourceVideoId: id, quality: clean, frames: Array.from({ length: seconds * LEARNED_FPS }, (_, i) => make(i / LEARNED_FPS, i)) });
  type Summary = { danceVideoId: string; verifiedWith: string[]; sameChannel: number; otherChannels: number; mergedInto: string; compare: { agree: boolean; withVideoId: string } | null; seconds: number };

  it('[F-M12-30] another video of the song that agrees is merged into the published dance and counted by channel; a different dance is kept apart', async () => {
    const s = await start();
    const admin = await s.admin();
    // The channels as the inbox knows them: A and C are one person's, B another person's.
    await s.db.query(
      `INSERT INTO dance_inbox (dance_video_id, source, channel_id, status) VALUES ('UPGbase0001', 'link', 'UCpersonOne', 'ready'), ('UPGother001', 'link', 'UCpersonTwo', 'ready'), ('UPGsame0001', 'link', 'UCpersonOne', 'ready')`,
    );
    const save = async (id: string, document: unknown) => {
      const answer = await admin({ method: 'PUT', url: `/api/admin/dance/learned/${id}`, payload: { document, songVideoIds: ['UPGsong0001'] } });
      expect(answer.statusCode, answer.body).toBe(200);
      return (answer.json() as { upgrade: { status: string; baseVideoId: string } }).upgrade;
    };
    const list = async () => new Map(((await admin({ method: 'GET', url: '/api/admin/dance/learned' })).json() as { learned: Summary[] }).learned.map((item) => [item.danceVideoId, item]));

    expect(await save('UPGbase0001', doc('UPGbase0001', (t) => poseAt(t)))).toMatchObject({ status: 'alone', baseVideoId: 'UPGbase0001' });
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/learned/UPGbase0001/songs/UPGsong0001', payload: { timingConfirmed: true } })).statusCode).toBe(200);
    // Another person, starting 3 s later in the video, a little noisy, the first 5 s not seen.
    expect(await save('UPGother001', doc('UPGother001', (t, i) => (t < 5 ? null : poseAt(t - 3, (i % 5) - 2)), 63))).toEqual(expect.objectContaining({ status: 'merged', baseVideoId: 'UPGbase0001' }));
    // The same person again, mirrored.
    expect((await save('UPGsame0001', doc('UPGsame0001', (t) => mirrorPose(poseAt(t))))).status).toBe('merged');
    // Another dance to the same song.
    const different = await save('UPGdiff0001', doc('UPGdiff0001', (t) => poseAt(t * 1.7 + 11)));
    expect(different).toMatchObject({ status: 'different', baseVideoId: 'UPGdiff0001' });

    let items = await list();
    expect(items.get('UPGbase0001')).toMatchObject({ mergedInto: '', sameChannel: 2, otherChannels: 1 });
    expect(items.get('UPGbase0001')!.verifiedWith.sort()).toEqual(['UPGother001', 'UPGsame0001']);
    expect(items.get('UPGother001')).toMatchObject({ mergedInto: 'UPGbase0001', compare: { agree: true, withVideoId: 'UPGbase0001' } });
    expect(items.get('UPGsame0001')).toMatchObject({ mergedInto: 'UPGbase0001' });
    expect(items.get('UPGdiff0001')).toMatchObject({ mergedInto: '', sameChannel: 1, otherChannels: 0, compare: { agree: false, withVideoId: 'UPGbase0001' } });
    // The other video's noraebang links are kept with the published dance, which visitors still get.
    expect(((await s.app.inject({ method: 'GET', url: '/api/dance/learned?videoId=UPGsong0001' })).json() as { sourceVideoId: string }).sourceVideoId).toBe('UPGbase0001');

    // Scanned again, a merged video stands on its own until compared: it agrees and is merged again.
    expect((await save('UPGother001', doc('UPGother001', (t) => poseAt(t - 3), 63))).status).toBe('merged');
    expect((await list()).get('UPGbase0001')).toMatchObject({ sameChannel: 2, otherChannels: 1 });

    // Removing the published dance frees what was merged into it.
    expect((await admin({ method: 'DELETE', url: '/api/admin/dance/learned/UPGbase0001' })).statusCode).toBe(200);
    items = await list();
    expect(items.get('UPGother001')).toMatchObject({ mergedInto: '' });
    expect(items.get('UPGsame0001')).toMatchObject({ mergedInto: '' });
  });

  it('[F-M12-55] with three videos of a song, what two show alike puts the third right; a dance visitors have only when the operator asks', async () => {
    const s = await start();
    const admin = await s.admin();
    type Votes = { scanned: number; videos: number; corrected: number; pending: boolean };
    const save = async (id: string, document: unknown, song = 'VOTEsong001') => {
      const answer = await admin({ method: 'PUT', url: `/api/admin/dance/learned/${id}`, payload: { document, songVideoIds: [song] } });
      expect(answer.statusCode, answer.body).toBe(200);
      return answer.json() as { scans: number; votes: Votes };
    };
    const armAt12 = async (id: string) => (await s.db.query<{ data: unknown }>('SELECT data FROM learned_choreography WHERE dance_video_id = $1', [id])).map((row) => decodeLearned(row.data)!.frames[12 * LEARNED_FPS]!.armRaiseL)[0]!;
    const right = poseAt(12).armRaiseL;
    // The left arm held out from 10 s to 14 s in this video only.
    const odd = (t: number): Pose => (t >= 10 && t < 14 ? { ...poseAt(t), armRaiseL: -20, elbowL: 150, armSwingL: 120, armTwistL: 80 } : poseAt(t));

    expect((await save('VOTEodd0001', doc('VOTEodd0001', odd))).votes).toMatchObject({ scanned: 1, videos: 1, corrected: 0 });
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/learned/VOTEodd0001/songs/VOTEsong001', payload: { timingConfirmed: true } })).statusCode).toBe(200);
    expect((await save('VOTEtwo0001', doc('VOTEtwo0001', (t) => poseAt(t - 3), 63))).votes).toMatchObject({ scanned: 2, videos: 2, corrected: 0 });
    const third = await save('VOTEthree01', doc('VOTEthree01', (t) => mirrorPose(poseAt(t))));
    expect(third.votes).toMatchObject({ scanned: 3, videos: 3, pending: true });
    expect(third.votes.corrected).toBeGreaterThan(0.03);
    // Visitors have it: nothing changed yet.
    expect(Math.abs((await armAt12('VOTEodd0001')) - right)).toBeGreaterThan(40);
    const asked = await admin({ method: 'POST', url: '/api/admin/dance/learned/VOTEodd0001/vote' });
    expect(asked.json()).toMatchObject({ votes: { videos: 3, pending: false } });
    expect(Math.abs((await armAt12('VOTEodd0001')) - right)).toBeLessThan(15);
    expect((await admin({ method: 'POST', url: '/api/admin/dance/learned/NOTHINGhere/vote' })).statusCode).toBe(404);

    // Not used by visitors: put right at once. A video scanned again counts its scans and keeps its place.
    await save('VOTEodd0002', doc('VOTEodd0002', odd), 'VOTEsong002');
    await save('VOTEtwo0002', doc('VOTEtwo0002', (t) => poseAt(t)), 'VOTEsong002');
    const last = await save('VOTEthree02', doc('VOTEthree02', (t) => poseAt(t)), 'VOTEsong002');
    expect(last.votes).toMatchObject({ videos: 3, pending: false });
    const list = ((await admin({ method: 'GET', url: '/api/admin/dance/learned' })).json() as { learned: Array<{ danceVideoId: string; mergedInto: string; firstLearnedAt: string; scans: number }> }).learned;
    const own = list.filter((one) => one.danceVideoId.endsWith('02'));
    const base = own.find((one) => one.mergedInto === '')!;
    expect(Math.abs((await armAt12(base.danceVideoId)) - right)).toBeLessThan(15);
    const before = own.find((one) => one.danceVideoId === 'VOTEodd0002')!;
    expect((await save('VOTEodd0002', doc('VOTEodd0002', odd), 'VOTEsong002')).scans).toBe(before.scans + 1);
    const after = ((await admin({ method: 'GET', url: '/api/admin/dance/learned' })).json() as { learned: typeof list }).learned.find((one) => one.danceVideoId === 'VOTEodd0002')!;
    expect(after.firstLearnedAt).toBe(before.firstLearnedAt);
  });

  it('[F-M12-55] another dance scanned for the song, or taken off, is counted at the videos scanned before too', async () => {
    const s = await start();
    const admin = await s.admin();
    const save = (id: string, at: (t: number) => Pose) => admin({ method: 'PUT', url: `/api/admin/dance/learned/${id}`, payload: { document: doc(id, at), songVideoIds: ['COUNTsong01'] } });
    const votes = async (id: string) => ((await admin({ method: 'GET', url: '/api/admin/dance/learned' })).json() as { learned: Array<{ danceVideoId: string; votes: { scanned: number; videos: number } | null }> }).learned.find((one) => one.danceVideoId === id)!.votes;
    await save('COUNTfirst1', (t) => poseAt(t));
    // Another dance altogether: not merged with the first.
    await save('COUNTother1', (t) => ({ ...poseAt(t), armRaiseL: -20, armSwingL: 140, armTwistL: 90, elbowL: 150, armRaiseR: -20, armSwingR: 140, armTwistR: 90, elbowR: 150 }));
    expect(await votes('COUNTfirst1')).toMatchObject({ scanned: 2, videos: 1 });
    expect(await votes('COUNTother1')).toMatchObject({ scanned: 2, videos: 1 });
    expect((await admin({ method: 'DELETE', url: '/api/admin/dance/learned/COUNTother1' })).statusCode).toBe(200);
    expect(await votes('COUNTfirst1')).toMatchObject({ scanned: 1, videos: 1 });
  });

  it('[F-M12-56][F-M12-57] finished songs are one entry each with the operator\'s groups; the same song from another channel is put together with it, or kept apart', async () => {
    const s = await start();
    const admin = await s.admin();
    const video = (id: string, channel: string, title: string, key: string) => s.db.query("INSERT INTO review_videos (video_id, channel_id, title, song_key, version, added_at, checked_at) VALUES ($1, $2, $3, $4, 'standard', now(), now())", [id, channel, title, key]);
    await video('DONEsongKY1', 'UCky', 'Starlit Steps - Neon Comet', 'UCky|neoncomet|starlitsteps');
    await video('DONEsongTJ1', 'UCtj', 'Neon Comet - Starlit Steps', 'UCtj|neoncomet|starlitsteps');
    await video('DONEsongXX1', 'UCxx', 'Neon Comet - Starlit Steps', 'UCxx|starlitsteps|neoncomet');
    await video('DONEother01', 'UCky', 'Neon Comet', 'UCky|neoncomet|');
    const finish = async (dance: string, song: string) => {
      await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}`, payload: { document: doc(dance, (t) => poseAt(t), 10), songVideoIds: [song] } });
      expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/${song}`, payload: { timingConfirmed: true } })).statusCode).toBe(200);
    };
    await finish('DONEdance01', 'DONEsongKY1');
    type Songs = { songs: Array<{ key: string; songVideoIds: string[]; tags: string[] }>; again: Array<{ songVideoId: string; key: string }> };
    const list = async () => (await admin({ method: 'GET', url: '/api/admin/dance/songs' })).json() as Songs;
    expect(await list()).toMatchObject({ songs: [{ key: 'neoncomet|starlitsteps', songVideoIds: ['DONEsongKY1'], tags: [] }], again: [] });

    // Two channels' videos of it and one with the title alone (which may be another song) are put on the list.
    for (const id of ['DONEsongTJ1', 'DONEsongXX1', 'DONEother01']) await s.db.query("INSERT INTO dance_find_songs (song_video_id, title) VALUES ($1, '')", [id]);
    await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, offset_sec, verdict) VALUES ('DONEsongTJ1', 'DONEdance02', 'link', 4, 'use')");
    expect((await list()).again).toMatchObject([{ songVideoId: 'DONEsongTJ1', key: 'neoncomet|starlitsteps' }, { songVideoId: 'DONEsongXX1', key: 'neoncomet|starlitsteps' }]);

    const merged = await admin({ method: 'POST', url: '/api/admin/dance/songs/again/DONEsongTJ1', payload: { same: true } });
    expect(merged.json()).toMatchObject({ into: 'DONEsongKY1', again: [{ songVideoId: 'DONEsongXX1' }] });
    // Its dance is to be timed against the finished song's karaoke video; what visitors have stays.
    expect(await s.db.query("SELECT song_video_id, offset_sec, verdict FROM dance_finds WHERE dance_video_id = 'DONEdance02'")).toEqual([{ song_video_id: 'DONEsongKY1', offset_sec: 0, verdict: '' }]);
    expect(await s.db.query("SELECT timing_confirmed FROM learned_song_links WHERE dance_video_id = 'DONEdance01'")).toEqual([{ timing_confirmed: true }]);
    expect((await admin({ method: 'POST', url: '/api/admin/dance/songs/again/DONEsongXX1', payload: { same: false } })).json()).toMatchObject({ into: null, again: [] });
    expect((await admin({ method: 'POST', url: '/api/admin/dance/songs/again/DONEother01', payload: { same: true } })).statusCode).toBe(404);

    // Finished in another channel as well: still one entry.
    await finish('DONEdance03', 'DONEsongXX1');
    expect((await list()).songs).toMatchObject([{ songVideoIds: ['DONEsongKY1', 'DONEsongXX1'] }]);
    const tag = (keys: string[], on: boolean) => admin({ method: 'PUT', url: '/api/admin/dance/songs/tags', payload: { keys, tag: ' 아이돌 ', on } });
    expect((await tag(['neoncomet|starlitsteps', 'nothing|here'], true)).json()).toMatchObject({ songs: [{ tags: ['아이돌'] }] });
    expect(await s.db.query('SELECT count(*)::int AS n FROM dance_song_tags')).toEqual([{ n: 1 }]);
    expect((await tag(['neoncomet|starlitsteps'], false)).json()).toMatchObject({ songs: [{ tags: [] }] });
  });

  it('[F-M12-66] title and singer are told apart whichever a channel puts first, and a finished song of a channel that is not registered is on the visitors\' list', async () => {
    const s = await start();
    const admin = await s.admin();
    const finish = async (dance: string, song: string, title: string) => {
      await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}`, payload: { document: doc(dance, (t) => poseAt(t), 10), songVideoIds: [song] } });
      expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/${song}`, payload: { timingConfirmed: true } })).statusCode).toBe(200);
      await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, channel_id, channel_title, duration_sec, read_at) VALUES ($1, $2, 'UCother', 'Some Channel', 180, now()) ON CONFLICT (song_video_id) DO UPDATE SET title = EXCLUDED.title, channel_title = EXCLUDED.channel_title", [song, title]);
    };
    const named = async () => ((await admin({ method: 'GET', url: '/api/admin/dance/songs' })).json() as { songs: Array<{ title: string; artist: string }> }).songs.map((song) => [song.title, song.artist]);
    const visitors = async () => ((await s.app.inject({ method: 'GET', url: '/api/dance/songs' })).json() as { songs: Array<{ videoId: string; songTitle: string; artist: string }> }).songs.map((song) => [song.videoId, song.songTitle, song.artist]);

    // Korean, and nothing in it says karaoke: the song comes first.
    await finish('NAMEdance01', 'NAMEsong001', '퇴사할게여 - 소연(SOYEON)(Narr.기안84)');
    expect(await named()).toEqual([['퇴사할게여', '소연(SOYEON)(Narr.기안84)']]);
    expect(await visitors()).toEqual([['NAMEsong001', '퇴사할게여', '소연(SOYEON)(Narr.기안84)']]);

    // A karaoke channel that puts the singer first: the catalogue's other songs of the singer tell.
    await finish('NAMEdance02', 'NAMEsong002', '제니(JENNIE) - 만트라 [노래방]');
    expect((await named())[1]).toEqual(['제니(JENNIE)', '만트라']);
    await s.db.query("INSERT INTO review_videos (video_id, channel_id, title, song_key, version, added_at, checked_at) VALUES ('NAMElisted1', 'UCky', '솔로 - 제니(JENNIE)', 'UCky|솔로|제니jennie', 'standard', now(), now())");
    expect((await named())[1]).toEqual(['만트라', '제니(JENNIE)']);
    expect(await visitors()).toContainEqual(['NAMEsong002', '만트라', '제니(JENNIE)']);

    // The way of one channel's titles that has the singer first (as on the live site).
    await finish('NAMEdance03', 'NAMEsong003', '소연(SOYEON)(Narr.기안84) - 퇴사하는날 / 노래방 / 가사 / MR');
    expect((await named())[2]).toEqual(['퇴사하는날', '소연(SOYEON)(Narr.기안84)']);
    // Unknown to the catalogue: the song's dance and music videos name the singer first.
    await finish('NAMEdance04', 'NAMEsong004', '우기(YUQI) - 프리크 [노래방]');
    expect((await named())[3]).toEqual(['우기(YUQI)', '프리크']);
    await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, title) VALUES ('NAMEsong004', 'NAMEmvideo4', 'link', 'YUQI - 프리크 (Official Video)')");
    expect((await named())[3]).toEqual(['프리크', '우기(YUQI)']);
    for (const n of [3, 4]) await admin({ method: 'PUT', url: `/api/admin/dance/learned/NAMEdance0${n}/songs/NAMEsong00${n}`, payload: { timingConfirmed: false } });

    // Switched off for the coach, or not confirmed any more: not on the visitors' list.
    await s.db.query("INSERT INTO dance_blocked_videos (video_id) VALUES ('NAMEsong002')");
    await admin({ method: 'PUT', url: '/api/admin/dance/learned/NAMEdance01/songs/NAMEsong001', payload: { timingConfirmed: false } });
    expect(await visitors()).toEqual([]);
  });

  it('[F-M12-15] the migration takes the wrong karaoke videos off the visitors\' list and keeps what was scanned (D-230)', async () => {
    const s = await start();
    const admin = await s.admin();
    const wrong = ['tTSJXhBctJY', 'OwOniPVc4JU', 'XLmTGa_UVEQ', '-sZzimrlVXg'];
    const step = (await import('../../apps/server/src/db/migrations')).MIGRATIONS.find((one) => one.id === '062_wrong_karaoke_videos_off_the_list')!;
    // (The test database ran it when it was made: as on a server where it has not run yet.)
    await s.db.query('DELETE FROM dance_blocked_videos');
    for (const [index, song] of [...wrong, 'RIGHTsong01'].entries()) {
      const dance = `WRONGdance${index}`;
      await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}`, payload: { document: doc(dance, (t) => poseAt(t), 10), songVideoIds: [song] } });
      expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}/songs/${song}`, payload: { timingConfirmed: true } })).statusCode).toBe(200);
      await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, channel_id, channel_title, duration_sec, read_at) VALUES ($1, $2, 'UCother', 'Some Channel', 180, now()) ON CONFLICT (song_video_id) DO UPDATE SET title = EXCLUDED.title, channel_title = EXCLUDED.channel_title", [song, `Song${index} - Singer${index}`]);
    }
    const offered = async () => ((await s.app.inject({ method: 'GET', url: '/api/dance/songs' })).json() as { songs: Array<{ videoId: string }> }).songs.map((song) => song.videoId).sort();
    const kept = async () => (await s.db.query('SELECT 1 FROM learned_choreography c JOIN learned_song_links l USING (dance_video_id) WHERE l.timing_confirmed')).length;
    expect(await offered()).toEqual([...wrong, 'RIGHTsong01'].sort());
    // One switched off by hand before keeps its note, and nothing fails.
    await s.db.query("INSERT INTO dance_blocked_videos (video_id, note) VALUES ('OwOniPVc4JU', 'by hand')");
    await s.db.exec(step.sql);
    expect(await offered()).toEqual(['RIGHTsong01']);
    expect(await kept()).toBe(5);
    expect((await s.db.query<{ note: string }>("SELECT note FROM dance_blocked_videos WHERE video_id = 'OwOniPVc4JU'"))[0]!.note).toBe('by hand');
    expect((await s.app.inject({ method: 'GET', url: '/api/dance?videoId=tTSJXhBctJY' })).json()).toMatchObject({ support: 'none', learned: false });
  });

  it('[F-M12-54] a person says the video is mirrored: what was read is turned round once, and it is read so from then on', async () => {
    const s = await start();
    const admin = await s.admin();
    await admin({ method: 'PUT', url: '/api/admin/dance/learned/TURNdance01', payload: { document: doc('TURNdance01', (t) => poseAt(t), 5), songVideoIds: ['TURNsong001'] } });
    const arms = async () => (await s.db.query<{ data: unknown }>("SELECT data FROM learned_choreography WHERE dance_video_id = 'TURNdance01'")).map((row) => decodeLearned(row.data)!.frames[30]!).map((pose) => [pose.armRaiseL, pose.armRaiseR])[0]!;
    const [left, rightArm] = await arms();
    for (let i = 0; i < 2; i += 1) expect((await admin({ method: 'PUT', url: '/api/admin/dance/mirrored/TURNdance01', payload: { mirrored: true } })).statusCode).toBe(200);
    expect(await arms()).toEqual([rightArm, left]);
    expect((await admin({ method: 'GET', url: '/api/admin/dance/mirrored?videoId=TURNdance01' })).json()).toEqual({ mirrored: true });
  });

  it('[F-M12-54] problems found and pressed are kept, what is right again is ticked off, and a channel often wrong is taken last', async () => {
    const s = await start();
    const admin = await s.admin();
    for (const [id, channel] of [['PROBdance01', 'Crowd'], ['PROBdance02', 'Crowd'], ['PROBdance03', 'Crowd'], ['PROBdance04', 'Solo']])
      await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, title, channel_title, fit) VALUES ('PROBsong001', $1, 'link', 'Dance', $2, 'fits')", [id, channel]);
    await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, added_at) VALUES ('PROBsong001', 'Song', now())");
    type Board = { open: Array<{ danceVideoId: string; problem: string; by: string; tries: number }>; kinds: Array<{ problem: string; open: number; fixed: number }>; avoided: Array<{ channelTitle: string; videos: number }> };
    const put = async (id: string, found: string[], looked: string[]) => (await admin({ method: 'PUT', url: `/api/admin/dance/problems/${id}`, payload: { songVideoId: 'PROBsong001', found, looked } })).json() as Board;
    const press = async (id: string, problem: string, fixed = false) => ((await admin({ method: 'POST', url: `/api/admin/dance/problems/${id}`, payload: { songVideoId: 'PROBsong001', problem, fixed } })).json() as { tries: number }).tries;

    await put('PROBdance04', ['motion_arm', 'motion_shaky'], ['motion_arm', 'motion_shaky']);
    expect((await put('PROBdance04', ['motion_arm'], ['motion_arm', 'motion_shaky'])).open).toEqual([expect.objectContaining({ problem: 'motion_arm', by: 'program', tries: 0 })]);
    expect(await press('PROBdance04', 'motion_arm')).toBe(1);
    expect(await press('PROBdance04', 'motion_arm')).toBe(2);
    // Said by a person: the program not finding it does not tick it off; finishing does.
    expect((await put('PROBdance04', [], ['motion_arm'])).open).toEqual([expect.objectContaining({ by: 'person', tries: 2 })]);
    expect((await admin({ method: 'DELETE', url: '/api/admin/dance/problems/PROBdance04' })).statusCode).toBe(200);

    const avoid = async () => ((await admin({ method: 'GET', url: '/api/admin/dance/finds' })).json() as { songs: Array<{ finds: Array<{ danceVideoId: string; avoid: boolean }> }> }).songs[0]!.finds.filter((find) => find.avoid).map((find) => find.danceVideoId);
    await press('PROBdance01', 'dance_many', true);
    expect(await avoid()).toEqual([]);
    await press('PROBdance02', 'dance_blurry', true);
    expect((await avoid()).sort()).toEqual(['PROBdance01', 'PROBdance02', 'PROBdance03']);
    const board = (await admin({ method: 'GET', url: '/api/admin/dance/problems' })).json() as Board;
    expect(board.open).toEqual([]);
    expect(board.avoided).toEqual([{ channelTitle: 'Crowd', videos: 2 }]);
    expect(board.kinds.find((kind) => kind.problem === 'motion_arm')).toEqual({ problem: 'motion_arm', open: 0, fixed: 1 });
    expect((await admin({ method: 'POST', url: '/api/admin/dance/problems/PROBdance01', payload: { songVideoId: 'PROBsong001', problem: 'nonsense' } })).statusCode).toBe(400);
  });
});

describe('M12 scanning a song\'s dance videos one after another (D-114)', () => {
  it('[F-M12-28] the operator gets every dance video of a song, one person dancing first; asked again nothing more is searched', async () => {
    const s = await start();
    const admin = await s.admin();
    const first = await admin({ method: 'GET', url: '/api/admin/dance/song-videos?videoId=fxdancekar1' });
    expect(first.statusCode, first.body).toBe(200);
    const answer = first.json() as { candidates: Array<{ videoId: string; solo: boolean }>; busy: boolean };
    expect(answer.busy).toBe(false);
    expect(answer.candidates.map((c) => [c.videoId, c.solo])).toEqual([
      ['fxdancecov1', true],
      ['fxdancemir1', true],
      ['ERR150dance', false],
      ['fxdancepr01', false],
    ]);
    const spent = s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id);
    const again = (await admin({ method: 'GET', url: '/api/admin/dance/song-videos?videoId=fxdancekar1' })).json() as { candidates: unknown[] };
    expect(again.candidates).toHaveLength(4);
    expect(s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id)).toBe(spent);
    expect((await admin({ method: 'GET', url: '/api/admin/dance/song-videos?videoId=bad' })).statusCode).toBe(400);
  });
});

describe('M12 automatic learning: one dancer first (D-107)', () => {
  it('[F-M12-20] before a song is learned, one person dancing it is looked for too; the queue offers every video of the song', async () => {
    const s = await start();
    const admin = await s.admin();
    await s.db.query(`INSERT INTO playback_reports (video_id, country, ok_count, updated_at) VALUES ('fxdancekar1', 'KR', 5, now())`);
    // A visitor's dance video look-up finds the practice videos only.
    const found = (await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=fxdancekar1' })).json() as { candidates: Array<{ videoId: string }> };
    expect(found.candidates.map((c) => c.videoId)).toEqual(['ERR150dance', 'fxdancepr01']);
    type Queue = { items: Array<{ songVideoId: string; danceVideoId: string; candidates: Array<{ videoId: string; solo: boolean }> }>; notLookedUp: string[] };
    const queue = async () => (await admin({ method: 'GET', url: '/api/admin/dance/learn-queue' })).json() as Queue;
    // D-128: off by default: only pasted videos and registered channels are learned, nothing searched.
    expect(await queue()).toEqual({ items: [], notLookedUp: [] });
    expect((await admin({ method: 'POST', url: '/api/admin/dance/learn-queue/lookup', payload: { count: 5 } })).json()).toMatchObject({ looked: 0 });
    // Switched on: not offered yet, the search for one dancer comes first.
    expect((await setSetting(s, 'dance.learn', { searchSungSongs: true })).statusCode).toBe(200);
    expect(await queue()).toEqual({ items: [], notLookedUp: ['fxdancekar1'] });

    const units = s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id);
    const looked = (await admin({ method: 'POST', url: '/api/admin/dance/learn-queue/lookup', payload: { count: 5 } })).json() as { looked: number; found: number; busy: boolean };
    expect(looked).toMatchObject({ looked: 1, found: 1, busy: false });
    expect(s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id)).toBeGreaterThan(units);
    const q = await queue();
    expect(q.notLookedUp).toEqual([]);
    // The cover is added after the practice videos; the mirrored one is as good (D-233), behind it.
    // D-126: only what the one-person search found is offered; the practice-room videos are not.
    expect(q.items).toEqual([
      expect.objectContaining({
        songVideoId: 'fxdancekar1',
        danceVideoId: 'fxdancecov1',
        candidates: [{ videoId: 'fxdancecov1', title: expect.any(String), solo: true }, { videoId: 'fxdancemir1', title: expect.any(String), solo: true }],
      }),
    ]);
    // Visitors still see the practice videos first beside the song.
    const served = (await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=fxdancekar1' })).json() as { candidates: Array<{ videoId: string }> };
    expect(served.candidates.map((c) => c.videoId)).toEqual(['ERR150dance', 'fxdancepr01', 'fxdancecov1']);
    // Searched once: a second look-up costs nothing.
    const spent = s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id);
    expect(await s.ctx.danceVideo.addSolo('fxdancekar1')).toBe('none');
    expect(s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id)).toBe(spent);
    // What was learned from the cover is used by the song.
    const recorder = new DanceRecorder();
    for (let i = 0; i < 20; i += 1) recorder.add(5 + i / LEARNED_FPS, [landmarksFromRig(solvePose({ ...STANCE, armRaiseL: 40 + i * 5 }), { aspect: 16 / 9, scale: 0.5 })], 16 / 9);
    await admin({ method: 'PUT', url: '/api/admin/dance/learned/fxdancecov1', payload: { document: encodeLearned(recorder.finish('fxdancecov1')!) } });
    await publish(s, 'fxdancecov1', 'fxdancekar1');
    expect((await danceOf(s, 'fxdancekar1')).body.learned).toBe(true);
    expect((await queue()).items).toEqual([]);
  });
});

describe('M12 automatic learning finds one person dancing by itself (D-117)', () => {
  it('[F-M12-31] a song not looked up yet costs one search for one dancer, within the songs a day; visitors still get the practice videos and the cover stays', async () => {
    const s = await start();
    const admin = await s.admin();
    await s.db.query(`INSERT INTO playback_reports (video_id, country, ok_count, updated_at) VALUES ('fxdancekar1', 'KR', 5, now())`);
    expect((await setSetting(s, 'dance.learn', { autoFindSongsPerDay: 1, searchSungSongs: true })).statusCode).toBe(200);
    const searches = () => s.ctx.apiUsage.list(1).then((rows) => rows.filter((row) => row.endpoint === 'search.list').reduce((sum, row) => sum + row.calls, 0));
    const before = await searches();
    const looked = (await admin({ method: 'POST', url: '/api/admin/dance/learn-queue/lookup', payload: { count: 5 } })).json() as { looked: number; found: number; busy: boolean };
    expect(looked).toMatchObject({ looked: 1, found: 1, busy: false });
    expect((await searches()) - before).toBe(1);
    const row = (await s.db.query<{ candidates: Array<{ videoId: string; solo?: boolean }>; solo_searched: boolean; practice_searched: boolean }>("SELECT candidates, solo_searched, practice_searched FROM dance_video_links WHERE video_id = 'fxdancekar1'"))[0]!;
    expect(row).toMatchObject({ solo_searched: true, practice_searched: false });
    // Found by the search for one dancer (the short look then tells who dances alone).
    expect(row.candidates.every((c) => c.solo === true)).toBe(true);
    expect(row.candidates.map((c) => c.videoId)).toContain('fxdancecov1');
    type Queue = { items: Array<{ danceVideoId: string; candidates: Array<{ videoId: string; solo: boolean }> }>; notLookedUp: string[] };
    const queue = (await admin({ method: 'GET', url: '/api/admin/dance/learn-queue' })).json() as Queue;
    expect(queue.items.map((item) => item.candidates.map((c) => c.videoId))[0]).toContain('fxdancecov1');
    // The songs a day are used up: nothing more is searched today.
    await s.db.query(`INSERT INTO playback_reports (video_id, country, ok_count, updated_at) VALUES ('fxlanternk1', 'KR', 3, now())`);
    const more = (await admin({ method: 'POST', url: '/api/admin/dance/learn-queue/lookup', payload: { count: 5 } })).json() as { looked: number; busy: boolean };
    expect(more).toMatchObject({ looked: 0, busy: true });
    // A visitor's look-up searches the practice videos; the cover found before stays with them.
    const served = (await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=fxdancekar1' })).json() as { candidates: Array<{ videoId: string }> };
    expect(served.candidates.map((c) => c.videoId)).toEqual(['ERR150dance', 'fxdancepr01']);
    const again = (await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=fxdancekar1' })).json() as { candidates: Array<{ videoId: string }> };
    // The mirrored one of one person counts as the cover does (D-129, D-233).
    expect(again.candidates.map((c) => c.videoId)).toEqual(['ERR150dance', 'fxdancepr01', expect.stringMatching(/^fxdance(?:cov|mir)1$/)]);
    const after = (await s.db.query<{ candidates: Array<{ videoId: string; solo?: boolean }>; solo_searched: boolean; practice_searched: boolean }>("SELECT candidates, solo_searched, practice_searched FROM dance_video_links WHERE video_id = 'fxdancekar1'"))[0]!;
    expect(after).toMatchObject({ solo_searched: true, practice_searched: true });
    expect(after.candidates.filter((c) => c.solo).map((c) => c.videoId).sort()).toEqual(['fxdancecov1', 'fxdancemir1']);
    expect(after.candidates.filter((c) => !c.solo).map((c) => c.videoId)).toEqual(['ERR150dance', 'fxdancepr01']);
  });
});

describe('M12 automatic learning: singers learned first (D-103)', () => {
  it('[F-M12-16] songs of the singers set first come first, sung or not, one look-up per song across channels', async () => {
    const s = await start();
    const admin = await s.admin();
    expect((await admin({ method: 'PUT', url: '/api/admin/settings/dance.learn', payload: { value: { priorityArtists: ['테스트걸즈', 'TESTGIRLS'], searchSungSongs: true } } })).statusCode).toBe(200);
    const listed = (videoId: string, songKey: string, version = 'standard') =>
      s.db.query(
        `INSERT INTO review_videos (video_id, channel_id, title, added_at, checked_at, version, song_key) VALUES ($1, $2, $3, now(), now(), $4, $5)`,
        [videoId, songKey.split('|')[0], videoId, version, songKey],
      );
    const linked = (videoId: string, dances: string[]) =>
      s.db.query(`INSERT INTO dance_video_links (video_id, candidates, found, looked_up_at, solo_searched) VALUES ($1, $2::jsonb, $3, now(), true)`, [
        videoId,
        JSON.stringify(dances.map((id) => ({ videoId: id, title: `Dance ${id}`, channelTitle: 'Studio', durationSec: 200, solo: true }))),
        dances.length > 0,
      ]);
    await s.db.query(`INSERT INTO playback_reports (video_id, country, ok_count, updated_at) VALUES ('songOther01', 'KR', 50, now())`);
    await linked('songOther01', ['danceOther1']);
    await listed('girlKY00001', 'UCky|hypeboy|테스트걸즈');
    await linked('girlKY00001', ['danceGirl01']);
    await listed('girlTJ00001', 'UCtj|hypeboy|testgirls'); // another channel, another spelling: the same singer
    await listed('girlTJ00002', 'UCtj|hypeboy|테스트걸즈'); // the same song in another channel: no look-up of its own
    await listed('girlKY00002', 'UCky|ditto|테스트걸즈');
    await listed('girlKY00003', 'UCky|ditto|테스트걸즈', 'no_melody'); // not the ordinary backing track
    await listed('boyKY000001', 'UCky|song|testboys'); // another singer, never sung: not offered

    const q = (await admin({ method: 'GET', url: '/api/admin/dance/learn-queue' })).json() as {
      items: Array<{ songVideoId: string; danceVideoId: string; priority: boolean }>;
      notLookedUp: string[];
    };
    expect(q.items).toEqual([
      expect.objectContaining({ songVideoId: 'girlKY00001', danceVideoId: 'danceGirl01', priority: true }),
      expect.objectContaining({ songVideoId: 'songOther01', danceVideoId: 'danceOther1', priority: false }),
    ]);
    expect([...q.notLookedUp].sort()).toEqual(['girlKY00002', 'girlTJ00001']);
  });

  it('[F-M12-16] the singers list is checked and has the defaults', async () => {
    const s = await start();
    const admin = await s.admin();
    const current = (await admin({ method: 'GET', url: '/api/admin/settings/dance.learn' })).json() as { value: { priorityArtists: string[] } };
    expect(current.value.priorityArtists).toContain('뉴진스');
    expect(current.value.priorityArtists).toContain('IVE');
    expect((await admin({ method: 'PUT', url: '/api/admin/settings/dance.learn', payload: { value: { priorityArtists: ['A'] } } })).statusCode).toBe(400);
  });
});

describe('M12 video first: pasted dance videos and dance channels (D-113)', () => {
  type Intake = { added: number; ready: number; noSong: number; skipped: number; known: number; missing: number };
  type Inbox = {
    items: Array<{ danceVideoId: string; source: string; songVideoId: string; songTitle: string; status: string; reason: string }>;
    channels: Array<{ channelId: string; title: string; counts: Record<string, number> }>;
  };
  const catalogue = async (s: TestServer) => {
    await s.db.query(`INSERT INTO review_channels (channel_id, title, country, added_at) VALUES ('UCky', 'KY 노래방', 'KR', now()), ('UCtj', 'TJ 노래방', 'KR', now())`);
    const listed = (videoId: string, channel: string, title: string, songKey: string) =>
      s.db.query(`INSERT INTO review_videos (video_id, channel_id, title, added_at, checked_at, version, song_key) VALUES ($1, $2, $3, now(), now(), 'standard', $4)`, [videoId, channel, title, songKey]);
    await listed('songKY00001', 'UCky', 'Starlit Steps - Neon Comet (KY.12345) / KY 노래방', 'UCky|starlitsteps|neoncomet');
    await listed('songTJ00001', 'UCtj', '[TJ노래방] Starlit Steps - Neon Comet / TJ 노래방', 'UCtj|starlitsteps|neoncomet');
  };
  const doc = (source: string) => {
    const recorder = new DanceRecorder();
    for (let i = 0; i < 20; i += 1) recorder.add(5 + i / LEARNED_FPS, [landmarksFromRig(solvePose({ ...STANCE, armRaiseL: 40 + i * 5 }), { aspect: 16 / 9, scale: 0.5 })], 16 / 9);
    return encodeLearned(recorder.finish(source)!);
  };

  it('[F-M12-26] pasted links are matched to their songs, unsuited videos are left out, and they are learned first', async () => {
    const s = await start();
    const admin = await s.admin();
    await catalogue(s);
    const units = s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id);
    const text = [
      'https://www.youtube.com/watch?v=fxdancecov1',
      'https://youtu.be/fxdancemir1', // mirrored
      'fxdancetut1', // a slowed, mirrored tutorial
      'https://www.youtube.com/shorts/fxminaoth01', // a song no noraebang channel has
      'https://youtu.be/fxdancecov1', // the same again
      'zzzzzzzzzz1', // not a video
    ].join('\n');
    const added = await admin({ method: 'POST', url: '/api/admin/dance/inbox', payload: { text } });
    expect(added.statusCode, added.body).toBe(200);
    // D-129: the mirrored video is kept (turned back when learned); D-134: so is the tutorial (the
    // operator chose it), its song is not found here.
    expect((added.json() as { intake: Intake }).intake).toEqual({ added: 4, ready: 2, noSong: 2, skipped: 0, known: 0, missing: 1 });
    // One call for the details of all of them, and (D-130) one song search for each one whose song the lists do not hold.
    expect(s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id) - units).toBe(1 + 2 * s.ctx.search.provider.cost.search);

    const inbox = async () => (await admin({ method: 'GET', url: '/api/admin/dance/inbox' })).json() as Inbox;
    const byId = (list: Inbox) => Object.fromEntries(list.items.map((item) => [item.danceVideoId, item]));
    let items = byId(await inbox());
    expect(items.fxdancecov1).toMatchObject({ source: 'link', status: 'ready', songVideoId: expect.stringMatching(/^song(KY|TJ)00001$/), songTitle: expect.stringContaining('Starlit Steps') });
    expect(items.fxdancemir1).toMatchObject({ status: 'ready' });
    expect(items.fxdancetut1).toMatchObject({ status: 'no_song', reason: '' });
    expect(await s.ctx.danceInbox.mirrored('fxdancemir1')).toBe(true);
    expect(await s.ctx.danceInbox.mirrored('fxdancecov1')).toBe(false);
    expect(items.fxminaoth01).toMatchObject({ status: 'no_song', songVideoId: '' });

    // Pasted again: nothing new, nothing spent.
    const again = await admin({ method: 'POST', url: '/api/admin/dance/inbox', payload: { text: 'fxdancecov1 fxdancemir1' } });
    expect((again.json() as { intake: Intake }).intake).toMatchObject({ added: 0, known: 2 });

    // Learned first, before anything the sung songs found; the song-first search is off by default.
    const queue = (await admin({ method: 'GET', url: '/api/admin/dance/learn-queue' })).json() as { items: Array<{ danceVideoId: string; songVideoId: string; inbox?: boolean }>; notLookedUp: string[] };
    expect(queue.items.map((item) => item.danceVideoId).sort()).toEqual(['fxdancecov1', 'fxdancemir1']);
    expect(queue.items).toContainEqual(expect.objectContaining({ danceVideoId: 'fxdancecov1', songVideoId: items.fxdancecov1!.songVideoId, inbox: true }));
    expect(queue.notLookedUp).toEqual([]);

    // The operator names the song of the unmatched one, or leaves a video out.
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/inbox/fxminaoth01', payload: { songVideoId: 'songKY00001' } })).statusCode).toBe(200);
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/inbox/fxminaoth01', payload: { songVideoId: 'bad' } })).statusCode).toBe(400);
    items = byId(await inbox());
    expect(items.fxminaoth01).toMatchObject({ status: 'ready', songVideoId: 'songKY00001' });
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/inbox/fxminaoth01', payload: { skip: true } })).statusCode).toBe(200);
    expect(byId(await inbox()).fxminaoth01).toMatchObject({ status: 'skipped', reason: 'operator' });
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/inbox/notInInbox1', payload: { skip: true } })).statusCode).toBe(404);

    // Learned (as the automatic learning saves it): it leaves the inbox and waits for its start to be checked.
    const song = items.fxdancecov1!.songVideoId;
    await admin({ method: 'PUT', url: '/api/admin/dance/learned/fxdancecov1', payload: { document: doc('fxdancecov1'), title: 'Cover', songVideoIds: [song], autoLinked: true } });
    expect(byId(await inbox()).fxdancecov1).toBeUndefined();
    expect((await s.app.inject({ method: 'GET', url: `/api/dance/learned?videoId=${song}` })).statusCode).toBe(404);
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/fxdancecov1/songs/${song}`, payload: { timingConfirmed: true } })).statusCode).toBe(200);
    expect((await s.app.inject({ method: 'GET', url: `/api/dance/learned?videoId=${song}` })).statusCode).toBe(200);

    // Bad input; only the operator.
    expect((await admin({ method: 'POST', url: '/api/admin/dance/inbox', payload: { text: 'no links here' } })).statusCode).toBe(400);
    const many = Array.from({ length: 51 }, (_, i) => `vid${String(i).padStart(8, '0')}`).join('\n');
    expect((await admin({ method: 'POST', url: '/api/admin/dance/inbox', payload: { text: many } })).statusCode).toBe(400);
    expect([401, 403]).toContain((await s.app.inject({ method: 'GET', url: '/api/admin/dance/inbox' })).statusCode);
    expect([401, 403]).toContain((await s.app.inject({ method: 'POST', url: '/api/admin/dance/inbox', payload: { text: 'fxdancecov1' } })).statusCode);
  });

  it('[F-M12-32] what the operator puts in is learned at once, alone: the pasted video first, then its channel; a video whose song is not known waits (D-118)', async () => {
    const s = await start();
    const admin = await s.admin();
    await catalogue(s);
    type Queue = { items: Array<{ danceVideoId: string; inbox?: boolean }>; notLookedUp: string[] };
    // Waiting from before: another channel's video, and one of the same channel as the pasted one.
    await s.db.query(
      `INSERT INTO dance_inbox (dance_video_id, source, channel_id, title, song_video_id, status, reason, added_at, read_at) VALUES
        ('oldotherch1', 'link', 'UCsomeoneelse', 'Old one', 'songKY00001', 'ready', '', now() - interval '2 days', now()),
        ('samechanel1', 'channel', 'UCfxminadance', 'Same channel', 'songKY00001', 'ready', '', now() - interval '1 day', now())`,
    );
    const added = await admin({ method: 'POST', url: '/api/admin/dance/inbox', payload: { text: 'fxdancecov1\nfxminaoth01' } });
    expect(added.statusCode, added.body).toBe(200);
    expect((added.json() as { videoIds: string[] }).videoIds).toEqual(['fxdancecov1', 'fxminaoth01']);

    const focused = async (query: string) => (await admin({ method: 'GET', url: `/api/admin/dance/learn-queue?${query}` })).json() as Queue;
    // Only what was pasted (first) and its channel's other videos; not the older one; the one with no song waits.
    expect((await focused('videos=fxdancecov1,fxminaoth01')).items.map((item) => item.danceVideoId)).toEqual(['fxdancecov1', 'samechanel1']);
    expect((await focused('videos=fxdancecov1,fxminaoth01')).notLookedUp).toEqual([]);
    // A channel just registered: its videos only.
    expect((await focused('channels=UCfxminadance')).items.map((item) => item.danceVideoId).sort()).toEqual(['fxdancecov1', 'samechanel1']);
    expect((await focused('videos=notpasted01')).items).toEqual([]);
    // Without a focus the whole queue is offered, as before.
    expect((await focused('')).items.map((item) => item.danceVideoId)).toEqual(expect.arrayContaining(['oldotherch1', 'fxdancecov1']));

    // A scan that failed, or a video the operator skipped, is tried again when pasted again.
    await s.ctx.learnQueue.recordAttempt({ danceVideoId: 'fxdancecov1', songVideoId: 'songKY00001', title: 'Cover', status: 'review', reason: 'low_score', coverage: 0.5 });
    expect((await focused('videos=fxdancecov1')).items.map((item) => item.danceVideoId)).toEqual(['samechanel1']);
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/inbox/samechanel1', payload: { skip: true } })).statusCode).toBe(200);
    await admin({ method: 'POST', url: '/api/admin/dance/inbox', payload: { text: 'fxdancecov1 samechanel1' } });
    expect((await focused('videos=fxdancecov1,samechanel1')).items.map((item) => item.danceVideoId)).toEqual(['fxdancecov1', 'samechanel1']);
    // D-134: nothing is left out by its title; without a song it is still not learned.
    await admin({ method: 'POST', url: '/api/admin/dance/inbox', payload: { text: 'fxdancetut1' } });
    await admin({ method: 'POST', url: '/api/admin/dance/inbox', payload: { text: 'fxdancetut1' } });
    expect((await focused('videos=fxdancetut1')).items.map((item) => item.danceVideoId)).not.toContain('fxdancetut1');
    expect((await admin({ method: 'GET', url: '/api/admin/dance/learn-queue?videos=' + 'a'.repeat(1400) })).statusCode).toBe(400);
  });

  it('[F-M12-26] a whole dance channel is registered by its handle, read once a day, and removed with its videos', async () => {
    const s = await start();
    const admin = await s.admin();
    await catalogue(s);
    const added = await admin({ method: 'POST', url: '/api/admin/dance/channels', payload: { channel: 'https://www.youtube.com/@MinaDance' } });
    expect(added.statusCode, added.body).toBe(200);
    const body = added.json() as { channel: { channelId: string; title: string }; intake: Intake };
    expect(body.channel).toMatchObject({ channelId: 'UCfxminadance', title: 'Mina Dance [sample]' });
    // The cover and the mirrored one (song found, D-129); the short is left out (D-142); a song
    // not in any channel has no song.
    expect(body.intake).toEqual({ added: 4, ready: 2, noSong: 1, skipped: 1, known: 0, missing: 0 });
    const inbox = (await admin({ method: 'GET', url: '/api/admin/dance/inbox' })).json() as Inbox;
    expect(inbox.channels).toEqual([expect.objectContaining({ channelId: 'UCfxminadance', counts: { ready: 2, no_song: 1, skipped: 1 } })]);
    expect(inbox.items.every((item) => item.source === 'channel')).toBe(true);

    // Registered by a video link of the channel too (the same channel: nothing new).
    const again = await admin({ method: 'POST', url: '/api/admin/dance/channels', payload: { channel: 'https://youtu.be/fxdancecov1' } });
    expect((again.json() as { intake: Intake }).intake).toMatchObject({ added: 0, known: 4 });
    // Read again only when due (once a day): nothing is spent now.
    const units = s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id);
    await s.ctx.danceInbox.daily();
    expect(s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id)).toBe(units);
    await s.db.query("UPDATE dance_channels SET checked_at = now() - interval '1 day'");
    await s.ctx.danceInbox.daily();
    expect(s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id)).toBeGreaterThan(units);
    // Titles (YouTube data) are not kept past 29 days.
    await s.db.query("UPDATE dance_inbox SET read_at = now() - interval '30 days'");
    expect(await s.ctx.danceInbox.clearOldTitles()).toBe(4);
    expect((await s.db.query("SELECT 1 FROM dance_inbox WHERE title <> ''")).length).toBe(0);

    expect((await admin({ method: 'POST', url: '/api/admin/dance/channels', payload: { channel: '@nobodyhere' } })).statusCode).toBe(404);
    expect((await admin({ method: 'DELETE', url: '/api/admin/dance/channels/UCfxminadance' })).statusCode).toBe(200);
    expect(((await admin({ method: 'GET', url: '/api/admin/dance/inbox' })).json() as Inbox).items).toEqual([]);
    expect((await admin({ method: 'DELETE', url: '/api/admin/dance/channels/UCfxminadance' })).statusCode).toBe(404);
    expect([401, 403]).toContain((await s.app.inject({ method: 'POST', url: '/api/admin/dance/channels', payload: { channel: '@MinaDance' } })).statusCode);
  });

  it('[F-M12-27] only links whose start the operator checked are shown to visitors; a learned video without a song can be linked', async () => {
    const s = await start();
    const admin = await s.admin();
    await catalogue(s);
    await admin({ method: 'PUT', url: '/api/admin/dance/learned/fxdancecov1', payload: { document: doc('fxdancecov1') } });
    const visible = async () => ((await s.app.inject({ method: 'GET', url: '/api/dance/learned-songs?ids=songKY00001,songTJ00001' })).json() as { ids: string[] }).ids;
    expect((await admin({ method: 'POST', url: '/api/admin/dance/learned/fxdancecov1/songs', payload: { songVideoId: 'songKY00001' } })).statusCode).toBe(200);
    expect(await visible()).toEqual([]);
    expect((await s.app.inject({ method: 'GET', url: '/api/dance/songs' })).json()).toEqual({ songs: [] });
    await admin({ method: 'PUT', url: '/api/admin/dance/learned/fxdancecov1/songs/songKY00001', payload: { offsetSec: 2, timingConfirmed: true } });
    expect(await visible()).toEqual(['songKY00001']);
    expect(((await s.app.inject({ method: 'GET', url: '/api/dance?videoId=songKY00001' })).json() as { learnedOffsetSec: number }).learnedOffsetSec).toBe(2);
    // A changed start is not checked any more until it is checked again.
    await admin({ method: 'PUT', url: '/api/admin/dance/learned/fxdancecov1/songs/songKY00001', payload: { offsetSec: 3 } });
    expect(await visible()).toEqual([]);
    await admin({ method: 'PUT', url: '/api/admin/dance/learned/fxdancecov1/songs/songKY00001', payload: { offsetSec: 3, timingConfirmed: true } });
    expect(await visible()).toEqual(['songKY00001']);
    // Undone: hidden again.
    await admin({ method: 'PUT', url: '/api/admin/dance/learned/fxdancecov1/songs/songKY00001', payload: { timingConfirmed: false } });
    expect(await visible()).toEqual([]);
    expect((await admin({ method: 'POST', url: '/api/admin/dance/learned/notLearned1/songs', payload: { songVideoId: 'songKY00001' } })).statusCode).toBe(404);
  });
});

describe('M12 dance videos matched to karaoke songs (D-138)', () => {
  /** What the look tells of one person, clearly seen. */
  const ONE_SEEN = { pictures: 36, one: 1, many: 0, none: 0, dancers: 1, moving: true, body: 1, height: 0.6, light: 120, contrast: 50, front: 1, diagonal: 0, side: 0, covered: 0, sharp: 50, pixelsW: 1280, pixelsH: 720, cutsPerMin: 0, seconds: 12 };
  type Find = { danceVideoId: string; kind: string; byProgram: boolean; partial: boolean; title: string; fit: string; mirrored: boolean; offsetSec: number; sound: string; look: string | null; checks: { pictures: number } | null; verdict: string; reasons: string[]; solo: boolean | null };
  type Answer = { songs: Array<{ songVideoId: string; title: string; durationSec: number | null; finds: Find[] }>; intake?: Record<string, number>; step?: { songVideoId: string; state: string; added: number; unfit: number } };
  const url = '/api/admin/dance/finds';
  const pair = (id: string) => `${url}/songs/fxdancekar1/videos/${id}`;

  it('[F-M12-47] dance videos of the song are found once, pasted ones are kept apart when their length does not fit, and visitors get only those confirmed, with their start', async () => {
    const s = await start();
    const admin = await s.admin();
    expect((await s.app.inject({ method: 'GET', url })).statusCode).toBe(401);
    const matches = await admin({ method: 'GET', url: `${url}/songs?q=${encodeURIComponent('Neon Comet Starlit Steps')}` });
    expect((matches.json() as { songs: Array<{ videos: Array<{ videoId: string }> }> }).songs.flatMap((song) => song.videos.map((video) => video.videoId))).toContain('fxdancekar1');

    const added = (await admin({ method: 'PUT', url: `${url}/songs/fxdancekar1` })).json() as Answer;
    expect(added.songs).toEqual([{ songVideoId: 'fxdancekar1', title: 'Starlit Steps - Neon Comet (Karaoke Version)', durationSec: 208, mvLooked: false, playable: true, karaoke: { state: 'pass', why: 'registered' }, ordinary: true, finds: [] }]);
    const found = await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/search`, payload: {} });
    expect(found.statusCode, found.body).toBe(200);
    // The practice video and the cover.
    const ids = (found.json() as Answer).songs[0]!.finds.map((find) => find.danceVideoId);
    expect(ids).toEqual(expect.arrayContaining(['fxdancepr01', 'fxdancecov1']));
    expect((found.json() as Answer).songs[0]!.finds.every((find) => find.fit === 'fits')).toBe(true);
    const spent = s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id);
    expect(((await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/search`, payload: {} })).json() as Answer).intake).toMatchObject({ added: 0 });
    expect(s.ctx.apiUsage.unitsToday(s.ctx.search.provider.id)).toBe(spent);

    // The 600 s lesson is far longer than the song; a video that does not exist is counted.
    const pasted = (await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/videos`, payload: { text: 'https://youtu.be/fxdancemir1 https://youtu.be/fxdancetut1 https://youtu.be/zzzzzzzzzzz' } })).json() as Answer;
    expect(pasted.intake).toMatchObject({ added: 1, known: 1, unfit: 1, unplayable: 1 });
    const find = async (id: string) => ((await admin({ method: 'GET', url })).json() as Answer).songs[0]?.finds.find((item) => item.danceVideoId === id);
    expect(await find('fxdancetut1')).toMatchObject({ fit: 'long' });
    expect(await find('fxdancemir1')).toMatchObject({ fit: 'fits', mirrored: true, sound: '', verdict: '', solo: null });
    expect((await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/videos`, payload: { text: 'hello' } })).statusCode).toBe(400);

    // Nothing confirmed yet: visitors get what the search found, without a start.
    type Offered = { candidates: Array<{ videoId: string; offsetSec?: number; synced?: boolean }> };
    const offered = async () => ((await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=fxdancekar1' })).json() as Offered).candidates;
    expect((await offered()).every((item) => item.offsetSec === undefined)).toBe(true);
    const put = async (id: string, payload: object) => (await admin({ method: 'PUT', url: pair(id), payload })).statusCode;
    expect(await put('fxdancecov1', { offsetSec: 3.4, sound: 'sure' })).toBe(200);
    expect(await put('fxdancecov1', { verdict: 'use' })).toBe(200);
    expect(await put('fxdancemir1', { verdict: 'use', offsetSec: -1.2 })).toBe(200);
    expect(await offered()).toEqual([
      expect.objectContaining({ videoId: 'fxdancecov1', offsetSec: 3.4, synced: true }),
      expect.objectContaining({ videoId: 'fxdancemir1', offsetSec: -1.2, synced: true }),
    ]);
    // Left out with a reason: visitors no longer get it; back in: the reason goes.
    expect(await put('fxdancemir1', { verdict: 'drop', reasons: ['drifts', 'drifts'] })).toBe(200);
    expect(await find('fxdancemir1')).toMatchObject({ verdict: 'drop', reasons: ['drifts'], offsetSec: -1.2 });
    expect((await offered()).map((item) => item.videoId)).toEqual(['fxdancecov1']);
    expect(await put('fxdancemir1', { verdict: 'use' })).toBe(200);
    expect(await find('fxdancemir1')).toMatchObject({ verdict: 'use', reasons: [] });
    expect(await put('fxdancemir1', { verdict: 'drop', reasons: ['bad'] })).toBe(400);
    expect(await put('fxdancemir1', { offsetSec: 9999 })).toBe(400);
    expect(await put('zzzzzzzzzzz', { verdict: 'use' })).toBe(404);

    // One person or not, and what the look saw; a change of one thing leaves the others.
    const checks = { pictures: 36, one: 1, many: 0, none: 0, body: 1, height: 0.6, light: 120, contrast: 50, front: 1, diagonal: 0, side: 0, covered: 0, sharp: 50, pixelsW: 1280, pixelsH: 720, cutsPerMin: 0, seconds: 12 };
    expect(await put('fxdancecov1', { look: '', checks })).toBe(200);
    expect(await put('fxdancecov1', { solo: true })).toBe(200);
    expect(await find('fxdancecov1')).toMatchObject({ look: '', checks: { pictures: 36 }, solo: true, verdict: 'use', offsetSec: 3.4, sound: 'sure' });
    expect(await put('fxdancecov1', { solo: null })).toBe(200);
    expect(await find('fxdancecov1')).toMatchObject({ solo: null, look: '' });

    // Off the list: what visitors get stays, and it is there when the song is added again.
    expect(((await admin({ method: 'DELETE', url: `${url}/songs/fxdancekar1` })).json() as Answer).songs).toEqual([]);
    expect((await offered()).length).toBe(2);
    expect(((await admin({ method: 'PUT', url: `${url}/songs/fxdancekar1` })).json() as Answer).songs[0]!.finds.length).toBeGreaterThanOrEqual(4);
  });

  it('[F-M14-07] the site map gets all its parts in one request; a part that fails is null, the others stay (D-148)', async () => {
    const s = await start();
    const admin = await s.admin();
    expect((await s.app.inject({ method: 'GET', url: '/api/admin/map' })).statusCode).toBe(401);
    await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/search`, payload: {} });
    const read = async () => (await admin({ method: 'GET', url: '/api/admin/map' })).json() as Record<string, unknown>;
    const map = await read();
    expect(Object.entries(map).filter(([, part]) => part === null)).toEqual([]);
    expect(map).toMatchObject({ status: { database: { ok: true } }, finds: [{ songVideoId: 'fxdancekar1' }], work: { items: [] }, rooms: { total: 0 }, pronunciation: { pendingSuggestions: 0 }, visitors: { dance: true, microphone: true, ads: true, skin: 'premium-dark' } });
    // D-166: who works now, for the live board.
    expect((await s.app.inject({ method: 'GET', url: '/api/admin/running' })).statusCode).toBe(401);
    expect((await admin({ method: 'PUT', url: '/api/admin/running', payload: { id: 'w', step: 'sleep' } })).statusCode).toBe(400);
    await admin({ method: 'PUT', url: '/api/admin/running', payload: { id: 'w', step: 'scan', name: 'One' } });
    expect([(await read()).running, (await admin({ method: 'GET', url: '/api/admin/running' })).json()]).toEqual([[{ step: 'scan', name: 'One' }], { running: [{ step: 'scan', name: 'One' }] }]);
    // D-193: the power switch of the live board: the window is told when it speaks next, once.
    expect((await s.app.inject({ method: 'POST', url: '/api/admin/running/stop' })).statusCode).toBe(401);
    expect((await admin({ method: 'POST', url: '/api/admin/running/stop', payload: {} })).json()).toEqual({ windows: 1 });
    const say = async () => (await admin({ method: 'PUT', url: '/api/admin/running', payload: { id: 'w', step: 'mv', name: 'One' } })).json();
    expect([await say(), await say()]).toEqual([{ ok: true, build: '', stop: true }, { ok: true, build: '', stop: false }]);
    await admin({ method: 'PUT', url: '/api/admin/running', payload: { id: 'w', step: null } });
    expect((await read()).running).toEqual([]);
    s.ctx.danceFinds.list = () => Promise.reject(new Error('no'));
    const partly = await read();
    expect([partly.finds, partly.status === null]).toEqual([null, false]);
  });

  it('[F-M12-47] a music video is kept apart from the dances, and what the program confirmed is told from what a person did', async () => {
    const s = await start();
    const admin = await s.admin();
    const found = (await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/search`, payload: {} })).json() as Answer;
    expect(found.songs[0]!.finds.filter((find) => find.kind === 'mv').map((find) => find.danceVideoId)).toEqual(['fxdancemv01']);
    const put = async (id: string, payload: object) => (await admin({ method: 'PUT', url: pair(id), payload })).statusCode;
    const find = async (id: string) => ((await admin({ method: 'GET', url })).json() as Answer).songs[0]?.finds.find((item) => item.danceVideoId === id);
    type Offered = { candidates: Array<{ videoId: string; offsetSec?: number; kind?: string }> };
    const offered = async () => ((await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=fxdancekar1' })).json() as Offered).candidates;
    // Only the music video is confirmed: the dances are still those of the search, before it.
    expect(await put('fxdancemv01', { offsetSec: 12.4, sound: 'sure', verdict: 'use', byProgram: true })).toBe(200);
    expect(await find('fxdancemv01')).toMatchObject({ verdict: 'use', byProgram: true, sound: 'sure' });
    const before = await offered();
    expect(before.length).toBeGreaterThan(1);
    expect(before.at(-1)).toMatchObject({ videoId: 'fxdancemv01', kind: 'mv', offsetSec: 12.4 });
    expect(before.slice(0, -1).every((item) => item.kind !== 'mv')).toBe(true);
    expect(await put('fxdancecov1', { verdict: 'use', offsetSec: 1 })).toBe(200);
    expect((await offered()).map((item) => [item.videoId, item.kind])).toEqual([['fxdancecov1', 'dance'], ['fxdancemv01', 'mv']]);
    // A change of the start leaves who confirmed it; a person's O or X takes over.
    expect(await put('fxdancemv01', { offsetSec: 12.5 })).toBe(200);
    expect(await find('fxdancemv01')).toMatchObject({ byProgram: true, offsetSec: 12.5 });
    expect(await put('fxdancemv01', { verdict: 'use' })).toBe(200);
    expect(await find('fxdancemv01')).toMatchObject({ byProgram: false });
    expect(await put('fxdancemv01', { verdict: '', sound: 'drift' })).toBe(200);
    expect(await find('fxdancemv01')).toMatchObject({ verdict: '', sound: 'drift' });
    // D-147: matched in parts; another start keeps the parts, and one start for all of it clears them.
    const sections = [{ fromSec: 0, offsetSec: 0 }, { fromSec: 95.4, offsetSec: 25 }];
    expect(await put('fxdancemv01', { offsetSec: 8, sections, sound: 'parts', verdict: 'use' })).toBe(200);
    expect(await put('fxdancemv01', { offsetSec: 8.5 })).toBe(200);
    expect(await find('fxdancemv01')).toMatchObject({ offsetSec: 8.5, sections, sound: 'parts' });
    expect((await offered()).at(-1)).toMatchObject({ videoId: 'fxdancemv01', offsetSec: 8.5, sections });
    expect((await offered())[0]).not.toHaveProperty('sections');
    expect(await put('fxdancemv01', { sections: [], sound: 'sure' })).toBe(200);
    expect((await offered()).at(-1)).not.toHaveProperty('sections');
    // Pasted as a music video.
    const pasted = (await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/videos`, payload: { text: 'https://youtu.be/fxdancemir1', kind: 'mv' } })).json() as Answer;
    expect(pasted.songs[0]!.finds.find((item) => item.danceVideoId === 'fxdancemir1')).toMatchObject({ kind: 'mv' });
  });

  it('[F-M12-47] a karaoke video that does not play here is changed for one of the same song that does, with its dances (D-143)', async () => {
    const s = await start();
    const admin = await s.admin();
    type Song = Answer['songs'][number] & { playable: boolean };
    const list = async () => ((await admin({ method: 'GET', url })).json() as { songs: Song[] }).songs;
    await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, channel_title, duration_sec, added_at, read_at, mv_looked_at, solo_looked_at) VALUES ('tjkaraoke01', '[TJ노래방] Starlit Steps - Neon Comet / TJ Karaoke', 'TJ노래방', 100, now(), now(), now(), now())");
    await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, title, duration_sec, fit, offset_sec, sound, verdict, by_program, reasons) VALUES ('tjkaraoke01', 'fxdancecov1', 'link', 'Starlit Steps Dance Cover by Mina', 216, 'long', 4, 'sure', 'use', true, '{}'), ('tjkaraoke01', 'fxdancepr01', 'link', 'Starlit Steps Dance Practice', 210, 'long', 0, '', 'drop', false, '{picture}')");
    expect((await list()).map((song) => [song.songVideoId, song.playable])).toEqual([['tjkaraoke01', false]]);
    const step = (await admin({ method: 'POST', url: `${url}/auto`, payload: {} })).json() as { step: { songVideoId: string; state: string }; songs: Song[] };
    expect(step.step).toMatchObject({ state: 'more', songVideoId: 'fxdancekar1' });
    expect(step.songs).toHaveLength(1);
    expect(step.songs[0]).toMatchObject({ songVideoId: 'fxdancekar1', playable: true, durationSec: 208, mvLooked: true });
    const find = (id: string) => step.songs[0]!.finds.find((item) => item.danceVideoId === id);
    expect(find('fxdancecov1')).toMatchObject({ verdict: '', offsetSec: 0, sound: '', fit: 'fits', byProgram: false });
    expect(find('fxdancepr01')).toMatchObject({ verdict: 'drop', reasons: ['picture'] });
    expect((await admin({ method: 'POST', url: `${url}/auto`, payload: {} })).json()).toMatchObject({ step: { state: 'done' } });

    // The player on the operator's screen refuses it too: kept apart; no other one is found, a link is taken.
    const refuse = (code: string) => admin({ method: 'POST', url: `${url}/songs/fxdancekar1/refused`, payload: { code } });
    expect((await refuse('NETWORK')).statusCode).toBe(400);
    expect((await refuse('PLAYER_EMBED_BLOCKED')).statusCode).toBe(200);
    expect((await list())[0]).toMatchObject({ songVideoId: 'fxdancekar1', playable: false });
    expect((await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/swap`, payload: {} })).json()).toMatchObject({ swapped: null });
    expect((await list())[0]).toMatchObject({ songVideoId: 'fxdancekar1', playable: false });
    expect((await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/swap`, payload: { link: 'https://youtu.be/LINKsongKY1' } })).json()).toMatchObject({ swapped: 'LINKsongKY1' });
    expect((await list()).map((song) => [song.songVideoId, song.playable, song.finds.length])).toEqual([['LINKsongKY1', true, 2]]);
  });

  describe('stuck songs of the list are put right by the server itself (D-168)', () => {
    const listed = (s: TestServer, id: string, title: string, { at = 'now()', channel = 'TJ노래방' } = {}) =>
      s.db.query(`INSERT INTO dance_find_songs (song_video_id, title, channel_title, duration_sec, added_at, read_at) VALUES ($1, $2, $3, 208, ${at}, now())`, [id, title, channel]);
    const STARLIT = '[TJ노래방] Starlit Steps - Neon Comet / TJ Karaoke';
    const NOBODY = '[TJ노래방] No Such Song - No Such Singer / TJ Karaoke';
    const ids = async (s: TestServer) => (await s.ctx.danceFinds.list()).map((song) => song.songVideoId).sort();
    const units = (s: TestServer) => s.ctx.apiUsage.unitsToday('fixture');

    it('[F-M12-63] a karaoke video that does not play is changed; a song nothing helps is tried each way once and left to the operator; no song is added', async () => {
      const s = await start();
      await listed(s, 'tjkaraoke01', STARLIT);
      await listed(s, 'tjkaraoke02', NOBODY);
      await s.db.query("INSERT INTO song_work (song_video_id, status, reason, searched_at, added_at, updated_at) VALUES ('tjkaraoke02', 'waiting', '', now(), now(), now()), ('tjkaraoke01', 'held', 'no_karaoke', now(), now(), now())");
      // The work list's order: the song waiting there first.
      expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: 'tjkaraoke02', step: 'swap', helped: false });
      expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: 'tjkaraoke02', step: 'swap_words', helped: false });
      expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: 'fxdancekar1', step: 'swap', helped: true });
      expect(await ids(s)).toEqual(['fxdancekar1', 'tjkaraoke02']);
      expect((await s.ctx.songWork.board()).items.find((item) => item.songVideoId === 'fxdancekar1')).toMatchObject({ status: 'waiting', reason: '' });
      // Now it has a karaoke video, its dances are looked for.
      expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: 'fxdancekar1', step: 'find', helped: true });
      const before = units(s);
      expect(await s.ctx.danceRepair.step()).toBeNull();
      expect(await s.ctx.danceRepair.step()).toBeNull();
      expect(units(s)).toBe(before);
      expect(await ids(s)).toEqual(['fxdancekar1', 'tjkaraoke02']);
      expect(await s.ctx.danceRepair.states()).toEqual({ tjkaraoke02: 'given_up' });
      // A week later it is tried again.
      await s.db.query("UPDATE dance_repairs SET again_at = now() - interval '1 second'");
      expect(await s.ctx.danceRepair.states()).toEqual({ tjkaraoke02: 'queued' });
      expect(await s.ctx.danceRepair.step()).toMatchObject({ songVideoId: 'tjkaraoke02', step: 'swap' });
    });

    it('[F-M12-84] the music video of a song visitors dance to is looked for once nothing else is; one that has none is not asked for again (D-193, D-245)', async () => {
      const s = await start();
      await listed(s, 'tjkaraoke01', STARLIT);
      expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: 'fxdancekar1', step: 'swap', helped: true });
      await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage) VALUES ('fxdancecov1', '', '{}', 0, 0)");
      expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: 'fxdancekar1', step: 'find', helped: true });
      expect(await s.ctx.danceRepair.pending()).toBe(false);
      await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, offset_sec, timing_confirmed) VALUES ('fxdancecov1', 'fxdancekar1', 2, true)");
      await s.db.query('UPDATE dance_find_songs SET mv_looked_at = NULL');
      await s.db.query("DELETE FROM dance_finds WHERE kind = 'mv'");
      expect(await s.ctx.danceRepair.pending()).toBe(true);
      // D-199: the shared screen waits for it, and it still gets its search when the rest of the day's share is used up.
      expect(await s.ctx.danceRepair.stuck()).toEqual({ songs: [], looking: 1 });
      await s.ctx.apiUsage.record('fixture', 'search', 7_000, true);
      expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: 'fxdancekar1', step: 'find_mv', helped: true });
      expect((await s.ctx.danceFinds.list())[0]!.finds.filter((find) => find.kind === 'mv').map((find) => find.danceVideoId)).toEqual(['fxdancemv01']);
      expect(await s.ctx.danceRepair.step()).toBeNull();
      // Not one of the states of the dances: the board tells it from the song itself.
      expect(await s.ctx.danceRepair.states()).toEqual({});
    });

    it('[F-M12-73][F-M12-109] the operator gives a link for a song nothing helped, or says that nobody dances to it (D-183)', async () => {
      const s = await start();
      const admin = await s.admin();
      type Stuck = { songs: Array<{ songVideoId: string; title: string; artist: string; need: string }>; looking: number; result?: string };
      const stuck = async () => (await admin({ method: 'GET', url: '/api/admin/dance/stuck' })).json() as Stuck;
      const give = async (id: string, text: string) => admin({ method: 'POST', url: `/api/admin/dance/stuck/${id}/link`, payload: { text } });
      const result = async (id: string, text: string) => ((await give(id, text)).json() as Stuck).result;
      const tried = (id: string, steps: string[]) => Promise.all(steps.map((step) => s.db.query("INSERT INTO dance_repairs (song_video_id, step, failed, tried_at, again_at) VALUES ($1, $2, false, now(), now() + interval '7 days')", [id, step])));
      await listed(s, 'tjkaraoke02', NOBODY);
      expect(await stuck()).toEqual({ songs: [], looking: 1 });
      expect([401, 403]).toContain((await s.app.inject({ method: 'GET', url: '/api/admin/dance/stuck' })).statusCode);
      await tried('tjkaraoke02', ['swap', 'swap_words']);
      expect(await stuck()).toEqual({ songs: [{ songVideoId: 'tjkaraoke02', title: 'No Such Song', artist: 'No Such Singer', need: 'karaoke', otherVersion: false, doubted: false, apart: 0 }], looking: 0 });

      // Its karaoke video: none that does not play, and no dance video.
      expect((await give('tjkaraoke02', 'hello')).statusCode).toBe(400);
      expect(await result('tjkaraoke02', 'https://youtu.be/zzzzzzzzzzz')).toBe('unplayable');
      expect(await result('tjkaraoke02', 'https://youtu.be/fxdancecov1')).toBe('not_karaoke');
      expect(await result('tjkaraoke02', 'https://youtu.be/fxdancekar1')).toBe('taken');
      expect(await ids(s)).toEqual(['fxdancekar1']);
      expect((await s.ctx.songWork.board()).items).toMatchObject([{ songVideoId: 'fxdancekar1', status: 'waiting' }]);

      // Now a dance: the lesson is far longer than the song; the cover does, also when it was left out before.
      await tried('fxdancekar1', ['find', 'find_words']);
      expect((await stuck()).songs).toMatchObject([{ songVideoId: 'fxdancekar1', need: 'dance' }]);
      expect(await result('fxdancekar1', 'https://youtu.be/fxdancetut1')).toBe('unfit');
      await s.ctx.danceFinds.paste('fxdancekar1', ['fxdancecov1']);
      await admin({ method: 'PUT', url: pair('fxdancecov1'), payload: { verdict: 'drop', reasons: ['other'] } });
      expect((await stuck()).songs).toMatchObject([{ need: 'dance', apart: 2 }]);
      const taken = (await give('fxdancekar1', 'https://youtu.be/fxdancecov1')).json() as Stuck;
      expect(taken).toEqual({ result: 'taken', songVideoId: 'fxdancekar1', channels: ['Mina Dance [sample]'], songs: [], looking: 0 });
      // [F-M12-109] Who dances alone in it has more of them: the channel is registered (D-225).
      expect(await s.db.query('SELECT channel_id FROM dance_channels')).toEqual([{ channel_id: 'UCfxminadance' }]);

      // Not a dance song: off the list and the work, until it is put back.
      await admin({ method: 'PUT', url: pair('fxdancecov1'), payload: { verdict: 'drop', reasons: ['other'] } });
      const put = async (on: boolean) => (await admin({ method: 'PUT', url: '/api/admin/dance/stuck/fxdancekar1/listed', payload: { on } })).json() as Stuck;
      expect((await put(false)).songs).toEqual([]);
      expect(await ids(s)).toEqual([]);
      expect((await s.ctx.songWork.board()).items).toEqual([]);
      expect(await s.ctx.danceRepair.pending()).toBe(false);
      expect((await put(true)).songs).toMatchObject([{ songVideoId: 'fxdancekar1' }]);
      expect((await s.ctx.songWork.board()).items).toMatchObject([{ songVideoId: 'fxdancekar1', status: 'waiting' }]);
    });

    it('[F-M12-108] passed over by the operator: more videos of the same song are looked for at once; each way is asked once (D-225)', async () => {
      const s = await start();
      const admin = await s.admin();
      expect((await s.app.inject({ method: 'POST', url: `${url}/songs/fxdancekar1/more`, payload: {} })).statusCode).toBe(401);
      await listed(s, 'fxdancekar1', 'Starlit Steps - Neon Comet (Karaoke Version)', { channel: 'Sample Karaoke Studio' });
      await s.db.query("INSERT INTO song_work (song_video_id, status, reason, priority, added_at, updated_at) VALUES ('fxdancekar1', 'doing', '', 5, now(), now())");
      const more = async (kind: 'dance' | 'mv') => (await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/more`, payload: { kind } })).json() as { state: string; songs: Answer['songs'] };
      const pass = async (id: string) => admin({ method: 'PUT', url: pair(id), payload: { verdict: 'drop', reasons: ['other'], note: '보다가 다음 영상으로 넘김' } });
      const first = await more('dance');
      expect(first.state).toBe('found');
      expect((await s.db.query<{ priority: number }>('SELECT priority FROM song_work'))[0]!.priority).toBe(2);
      // All passed over: nothing else is there, and it is not searched for a third time.
      for (const find of first.songs[0]!.finds) await pass(find.danceVideoId);
      expect((await more('dance')).state).toBe('none');
      const before = units(s);
      expect((await more('dance')).state).toBe('none');
      expect(units(s) - before).toBeLessThanOrEqual(200);
      // The music video it had is not brought again.
      const films = await more('mv');
      expect(films.state).toBe('found');
      for (const find of films.songs[0]!.finds.filter((one) => one.kind === 'mv')) await pass(find.danceVideoId);
      const again = await more('mv');
      expect(again.state).toBe('none');
      expect(again.songs[0]!.finds.filter((find) => find.kind === 'mv').every((find) => find.verdict === 'drop')).toBe(true);
    });

    it('[F-M12-108] called no karaoke video: another one of the same song takes its place, or it is kept apart until there is one (D-225)', async () => {
      const s = await start();
      const admin = await s.admin();
      type Reply = { swapped: string | null; busy: boolean; songs: Array<{ songVideoId: string; playable: boolean; finds: unknown[] }> };
      const wrong = async (id: string) => (await admin({ method: 'POST', url: `${url}/songs/${id}/not-karaoke`, payload: {} })).json() as Reply;
      expect((await s.app.inject({ method: 'POST', url: `${url}/songs/fanmade0001/not-karaoke`, payload: {} })).statusCode).toBe(401);
      await listed(s, 'fanmade0001', '[KARAOKE] Starlit Steps - Neon Comet', { channel: 'Somebody' });
      await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, title, duration_sec, fit, offset_sec, sound, verdict, by_program, reasons) VALUES ('fanmade0001', 'fxdancecov1', 'link', 'Starlit Steps Dance Cover by Mina', 216, 'fits', 4, 'sure', 'use', true, '{}')");
      const answer = await wrong('fanmade0001');
      expect(answer).toMatchObject({ swapped: 'fxdancekar1', busy: false });
      expect(answer.songs.map((song) => [song.songVideoId, song.playable, song.finds.length])).toEqual([['fxdancekar1', true, 1]]);
      // The only one there is: refused too, nothing takes its place, and it does not come back.
      expect(await wrong('fxdancekar1')).toMatchObject({ swapped: null, songs: [{ songVideoId: 'fxdancekar1', playable: false }] });
      // It plays very well: that does not bring it back, nor does a restart.
      for (const reporter of ['a', 'b']) await s.ctx.playback.report({ videoId: 'fxdancekar1', channelId: 'UCfxsamplekar', country: 'KR', outcome: 'ok', reporter, trusted: true });
      await s.ctx.playback.load();
      expect(s.ctx.playback.own('fxdancekar1', 'KR')).toBe('blocked');
    });

    it('[F-M12-108] the wrong ones that were linked are refused, and the server looks for real ones; the scanned dance stays (D-225)', async () => {
      const s = await start();
      await listed(s, 'XlD1VSnp76o', '[KARAOKE] Starlit Steps - Neon Comet', { channel: 'Somebody' });
      await listed(s, 'fxother0001', NOBODY);
      await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, title, duration_sec, fit, offset_sec, sound, verdict, by_program, solo, reasons) VALUES ('XlD1VSnp76o', 'fxdancecov1', 'link', 'Starlit Steps Dance Cover by Mina', 216, 'fits', 4, 'sure', 'use', true, true, '{}')");
      await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage) VALUES ('fxdancecov1', '', '{}', 0, 0)");
      await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, offset_sec, timing_confirmed) VALUES ('fxdancecov1', 'XlD1VSnp76o', 4, true)");
      await s.db.query("INSERT INTO dance_repairs (song_video_id, step, failed, tried_at, again_at) VALUES ('XlD1VSnp76o', 'swap', false, now(), now() + interval '7 days')");
      await s.db.exec(MIGRATIONS.find((one) => one.id === '063_wrong_karaoke_videos_are_not_taken_again')!.sql);
      await s.ctx.playback.load();
      expect((await s.db.query('SELECT video_id FROM playback_reports')).map((row) => row.video_id)).toEqual(['XlD1VSnp76o']);
      // Songs whose dances are there already come first.
      expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: 'fxdancekar1', step: 'swap', helped: true });
      expect((await s.ctx.danceFinds.list()).find((song) => song.songVideoId === 'fxdancekar1')!.finds).toMatchObject([{ danceVideoId: 'fxdancecov1', solo: true, verdict: '', sound: '' }]);
      expect(await s.db.query('SELECT dance_video_id FROM learned_choreography')).toHaveLength(1);
      expect(await s.db.query('SELECT 1 FROM learned_song_links WHERE timing_confirmed')).toEqual([]);
    });

    it('[F-M12-63] what was put off, is worked on or was settled by a person is left alone; switched off, nothing is done', async () => {
      const s = await start();
      await listed(s, 'tjkaraoke01', STARLIT);
      await s.db.query("INSERT INTO song_work (song_video_id, status, reason, added_at, updated_at) VALUES ('tjkaraoke01', 'held', 'operator', now(), now())");
      expect(await s.ctx.danceRepair.step()).toBeNull();
      await s.db.query("UPDATE song_work SET status = 'doing', reason = ''");
      expect(await s.ctx.danceRepair.step()).toBeNull();
      await s.db.query("UPDATE song_work SET status = 'motion'");
      // Its channel is only thought to refuse: a person's O stays, until the player surely refuses it.
      await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, title, duration_sec, fit, verdict, by_program) VALUES ('tjkaraoke01', 'fxdancecov1', 'link', 'x', 208, 'fits', 'use', false)");
      expect(await s.ctx.danceRepair.step()).toBeNull();
      const admin = await s.admin();
      expect((await admin({ method: 'POST', url: `${url}/songs/tjkaraoke01/refused`, payload: { code: 'PLAYER_EMBED_BLOCKED' } })).statusCode).toBe(200);
      expect((await setSetting(s, 'dance.learn', { autoRepair: false })).statusCode).toBe(200);
      expect(await s.ctx.danceRepair.step()).toBeNull();
      expect((await setSetting(s, 'dance.learn', {})).statusCode).toBe(200);
      expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: 'fxdancekar1', step: 'swap', helped: true });
    });

    it('[F-M12-63] the visitors’ part of the day’s searches is kept: past the program’s own only the reviewed channels’ lists are asked, and the rest waits', async () => {
      const s = await start();
      await listed(s, 'tjkaraoke01', STARLIT, { at: "now() - interval '1 hour'" });
      await listed(s, 'tjkaraoke02', '[TJ노래방] Moonlit Road - Paper Kite / TJ Karaoke');
      await s.db.query("INSERT INTO review_videos (video_id, channel_id, title, song_key, version, added_at, checked_at) VALUES ('standard001', 'UCky', 'Moonlit Road - Paper Kite', 'UCky|moonlitroad|paperkite', 'standard', now(), now())");
      const rules = await s.ctx.settings.get('search.rules');
      expect((await setSetting(s, 'search.rules', { ...rules, dailyUnitBudget: 1000 })).statusCode).toBe(200);
      await s.ctx.apiUsage.record('fixture', 'search.list', 790, true);
      expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: 'standard001', step: 'swap', helped: true });
      expect(await s.ctx.danceRepair.step()).toBeNull();
      expect(units(s)).toBeLessThanOrEqual(800);
      expect(await s.db.query('SELECT 1 FROM dance_repairs')).toHaveLength(0);
      // The next day there are searches again.
      expect((await setSetting(s, 'search.rules', { ...rules, dailyUnitBudget: 9000 })).statusCode).toBe(200);
      const steps = [];
      for (let step = await s.ctx.danceRepair.step(); step; step = await s.ctx.danceRepair.step()) steps.push(step);
      expect(steps).toContainEqual({ songVideoId: 'fxdancekar1', step: 'swap', helped: true });
      expect(await ids(s)).toEqual(['fxdancekar1', 'standard001']);
    });

    it('[F-M12-63] while songs of the popularity chart are still to be looked for, half of the day\'s searches are used at most (D-180)', async () => {
      const s = await start();
      await listed(s, 'tjkaraoke01', STARLIT);
      const rules = await s.ctx.settings.get('search.rules');
      expect((await setSetting(s, 'search.rules', { ...rules, dailyUnitBudget: 1000 })).statusCode).toBe(200);
      await s.ctx.apiUsage.record('fixture', 'search.list', 450, true);
      const waiting = vi.spyOn(s.ctx.karaokeChart, 'waiting', 'get').mockReturnValue(true);
      expect(Object.values(await s.ctx.danceRepair.states())).toContain('no_searches');
      waiting.mockReturnValue(false);
      expect(Object.values(await s.ctx.danceRepair.states())).not.toContain('no_searches');
    });

    it('[F-M12-63] karaoke videos are changed before dances are looked for, after what the operator put in; without searches it says so (D-170)', async () => {
      const s = await start();
      const at = "now() - interval '1 hour'";
      // Lacks a dance and was on hold before the others came; one more of these waits because the operator put it in.
      await listed(s, 'nodance0001', '[금영] Quiet Harbor - Paper Lantern', { channel: 'KY', at });
      await listed(s, 'nodance0002', '[금영] Paper Lantern - Quiet Harbor', { channel: 'KY', at });
      await listed(s, 'tjkaraoke01', STARLIT, { at });
      await s.db.query("INSERT INTO song_work (song_video_id, status, reason, priority, searched_at, added_at, updated_at) VALUES ('nodance0001', 'held', 'no_dance', 2, now(), now(), now()), ('nodance0002', 'waiting', '', 1, NULL, now(), now())");
      const songs = new Set<string>();
      for (let step = await s.ctx.danceRepair.step(); step; step = await s.ctx.danceRepair.step()) songs.add(step.songVideoId);
      expect([...songs].slice(0, 3)).toEqual(['nodance0002', 'fxdancekar1', 'nodance0001']);
      await s.db.query('DELETE FROM dance_repairs');
      const rules = await s.ctx.settings.get('search.rules');
      expect((await setSetting(s, 'search.rules', { ...rules, dailyUnitBudget: 100 })).statusCode).toBe(200);
      expect((await s.ctx.danceRepair.states()).nodance0001).toBe('no_searches');
    });

    it('[F-M12-69] while a song is left that the server can put right it visits itself, and not once nothing is left or 500 hours of the month are used (D-175)', async () => {
      const s = await start();
      const visited: string[] = [];
      let answers = [true];
      const waits: number[] = [];
      const awake = new KeepAwakeService({
        url: 'https://sing.example.com',
        needed: () => s.ctx.danceRepair.pending(),
        apiUsage: s.ctx.apiUsage,
        fetch: async (url) => {
          visited.push(String(url));
          if (answers.shift() === false) throw new Error('away');
          return new Response('{}');
        },
        wait: async (ms) => void waits.push(ms),
      });
      expect(await awake.visit()).toBe(false);
      await listed(s, 'tjkaraoke01', NOBODY);
      expect(await awake.visit()).toBe(true);
      expect(visited).toEqual(['https://sing.example.com/api/health']);
      // Without searches it waits for the next day's, awake; a visit that fails is made again soon.
      const rules = await s.ctx.settings.get('search.rules');
      expect((await setSetting(s, 'search.rules', { ...rules, dailyUnitBudget: 100 })).statusCode).toBe(200);
      answers = [false, true];
      expect(await awake.visit()).toBe(true);
      expect(waits).toEqual([60_000]);
      expect(visited).toHaveLength(3);
      // Switched off, or everything was tried: it may sleep.
      expect((await setSetting(s, 'dance.learn', { autoRepair: false })).statusCode).toBe(200);
      expect(await awake.visit()).toBe(false);
      expect((await setSetting(s, 'dance.learn', {})).statusCode).toBe(200);
      await s.db.query("INSERT INTO dance_repairs (song_video_id, step, tried_at, again_at) SELECT 'tjkaraoke01', step, now(), now() + interval '1 day' FROM unnest(ARRAY['swap', 'swap_words']) step");
      expect(await awake.visit()).toBe(false);
      await s.db.query('DELETE FROM dance_repairs');
      expect(await awake.visit()).toBe(true);
      await s.db.query("UPDATE api_usage SET calls = $1 WHERE endpoint = 'keep-awake'", [AWAKE_VISITS_PER_MONTH]);
      expect(await awake.visit()).toBe(false);
      // Last month's do not count.
      await s.db.query("UPDATE api_usage SET day = '2020-01-31' WHERE endpoint = 'keep-awake'");
      expect(await awake.visit()).toBe(true);
      expect(visited).toHaveLength(5);
    });

    it('[F-M12-63] many songs nothing helps are told in the error log, once a day', async () => {
      const s = await start();
      for (let i = 0; i < 5; i += 1) {
        await listed(s, `tjkaraoke1${i}`, NOBODY);
        await s.db.query("INSERT INTO dance_repairs (song_video_id, step, tried_at, again_at) SELECT $1, step, now(), now() + interval '1 day' FROM unnest(ARRAY['swap', 'swap_words']) step", [`tjkaraoke1${i}`]);
      }
      expect(await s.ctx.danceRepair.step()).toBeNull();
      expect(await s.ctx.danceRepair.step()).toBeNull();
      const told = (await s.ctx.errorLog.list()).filter((entry) => entry.code === 'DANCE_REPAIR_STUCK');
      expect(told).toHaveLength(1);
      // D-212: which songs, and what each lacks.
      expect(told[0]!.message).toContain('5 dance songs');
      expect(told[0]!.message.split('No Such Singer - No Such Song (no karaoke video that plays was found)')).toHaveLength(6);
      expect(told[0]!.context).toMatchObject({ songs: expect.arrayContaining([{ songVideoId: 'tjkaraoke10', need: 'karaoke' }]) });
    });

    it('[F-M12-97] a karaoke video in place of another is searched for by the whole name, also when it is a word dance videos share (D-212)', async () => {
      const s = await start();
      await listed(s, 'tjkaraoke01', '[TJ노래방] SOLO - Neon Comet / TJ Karaoke');
      const asked: string[] = [];
      s.ctx.search.karaokeForSong = async (words, suffix = '노래방') => {
        asked.push(`${words} ${suffix}`);
        return [];
      };
      for (let i = 0; i < 2; i += 1) await s.ctx.danceRepair.step();
      expect(asked).toEqual(['neon comet solo 노래방', 'neon comet solo karaoke 반주 MR']);
    });
  });

  const quality = { jitter: 2, switchesPerMin: 0, unclear: 0, dropped: 0, grouped: 0, cutsPerMin: 0 };
  const learnedDance = (id: string) => encodeLearned({ version: 1, fps: LEARNED_FPS, startSec: 0, sourceVideoId: id, quality, frames: Array.from({ length: 60 * LEARNED_FPS }, (_, i) => ({ ...STANCE, armRaiseL: 60 + 50 * Math.sin(i / 8) })) });
  /** A scanned dance of one person on the song's list, timed as given. */
  const scanned = async (s: TestServer, admin: Awaited<ReturnType<TestServer['admin']>>, dance: string, change: object) => {
    await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/videos`, payload: { text: `https://youtu.be/${dance}` } });
    expect((await admin({ method: 'PUT', url: pair(dance), payload: { solo: true, ...change } })).statusCode).toBe(200);
    await rescan(s, admin, dance);
  };
  const rescan = async (s: TestServer, admin: Awaited<ReturnType<TestServer['admin']>>, dance: string) => {
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${dance}`, payload: { document: learnedDance(dance), songVideoIds: ['fxdancekar1'] } })).statusCode).toBe(200);
  };
  const reviewOf = async (s: TestServer, dance: string) => (await s.db.query<{ review: string; timing_confirmed: boolean }>('SELECT review, timing_confirmed FROM learned_song_links WHERE dance_video_id = $1', [dance]))[0];

  it('[F-M12-70] a scanned dance is finished without a press, whatever the program doubts; what a person said or took back is not (D-181)', async () => {
    const s = await start();
    const admin = await s.admin();
    const dance = 'fxdancecov1';
    const at = `/api/admin/dance/learned/${dance}/songs/fxdancekar1`;
    const finish = async () => ((await admin({ method: 'POST', url: `${at}/finish`, payload: {} })).json() as { why: string | null }).why;
    const visitors = async () => (await s.app.inject({ method: 'GET', url: '/api/dance/learned?videoId=fxdancekar1' })).statusCode;
    expect([401, 403]).toContain((await s.app.inject({ method: 'POST', url: `${at}/finish`, payload: {} })).statusCode);
    expect(await finish()).toBe('unknown');
    await scanned(s, admin, dance, {});
    expect(await finish()).toBe('timing');
    // The start is a guess and the arms are doubted: no reason to wait.
    await admin({ method: 'PUT', url: pair(dance), payload: { offsetSec: 2.5, sound: 'guess' } });
    await admin({ method: 'PUT', url: `/api/admin/dance/problems/${dance}`, payload: { songVideoId: 'fxdancekar1', found: ['motion_arm'], looked: ['motion_arm'] } });
    // What a person said is.
    await admin({ method: 'POST', url: `/api/admin/dance/problems/${dance}`, payload: { songVideoId: 'fxdancekar1', problem: 'dance_other' } });
    expect(await finish()).toBe('said');
    await s.db.query("DELETE FROM dance_problems WHERE problem = 'dance_other'");
    expect((await setSetting(s, 'dance.learn', { autoFinish: false })).statusCode).toBe(200);
    expect(await finish()).toBe('off');
    expect(await s.ctx.danceRepair.finishScanned()).toEqual([]);
    expect((await setSetting(s, 'dance.learn', {})).statusCode).toBe(200);
    expect(await visitors()).toBe(404);

    // The server does it by itself; the doubts stay to be seen.
    expect(await s.ctx.danceRepair.finishScanned()).toEqual([{ danceVideoId: dance, songVideoId: 'fxdancekar1' }]);
    expect(await visitors()).toBe(200);
    expect(await reviewOf(s, dance)).toEqual({ review: 'wait', timing_confirmed: true });
    expect((await s.db.query('SELECT verdict, by_program, sound, offset_sec FROM dance_finds WHERE dance_video_id = $1', [dance]))[0]).toEqual({ verdict: 'use', by_program: true, sound: 'guess', offset_sec: 2.5 });
    expect((await s.db.query('SELECT problem FROM dance_problems WHERE fixed_at IS NULL')).length).toBe(1);
    expect(await finish()).toBeNull();
    expect(await s.ctx.danceRepair.finishScanned()).toEqual([]);

    // Taken from visitors in 댄스모션검수: only a person gives it to them again.
    await admin({ method: 'PUT', url: at, payload: { timingConfirmed: false } });
    expect(await s.ctx.danceRepair.finishScanned()).toEqual([]);
    expect(await finish()).toBe('taken_back');
    await admin({ method: 'PUT', url: at, payload: { timingConfirmed: true } });
    expect(await reviewOf(s, dance)).toEqual({ review: '', timing_confirmed: true });
    // A second dance of the song waits.
    await scanned(s, admin, 'fxdancepr01', { offsetSec: 1, verdict: 'use' });
    await s.db.query("UPDATE learned_choreography SET merged_into = ''");
    expect(((await admin({ method: 'POST', url: '/api/admin/dance/learned/fxdancepr01/songs/fxdancekar1/finish', payload: {} })).json() as { why: string }).why).toBe('another');
  });

  it('[F-M12-71] a finished dance is right, or turned down: scanned again, or another video; the same scan never comes back by itself (D-181)', async () => {
    const s = await start();
    const admin = await s.admin();
    const dance = 'fxdancecov1';
    const say = async (answer: string) => admin({ method: 'POST', url: `/api/admin/dance/learned/${dance}/songs/fxdancekar1/review`, payload: { answer } });
    const sweep = () => s.ctx.danceRepair.finishScanned();
    const queue = async () => (await s.db.query<{ status: string }>("SELECT status FROM song_work WHERE song_video_id = 'fxdancekar1'"))[0]?.status;
    const linkView = async () => ((await admin({ method: 'GET', url: '/api/admin/dance/learned-links' })).json() as { links: Record<string, Array<{ review: string }>> }).links[dance]![0]!.review;
    expect((await say('ok')).statusCode).toBe(404);
    await scanned(s, admin, dance, { offsetSec: 2, sound: 'guess' });
    expect(await sweep()).toHaveLength(1);
    expect(await linkView()).toBe('wait');
    expect((await say('ok')).statusCode).toBe(200);
    expect(await reviewOf(s, dance)).toEqual({ review: '', timing_confirmed: true });
    // In use: nothing says that it was read again in vain (D-240).
    await say('poor');
    expect(await reviewOf(s, dance)).toEqual({ review: '', timing_confirmed: true });
    expect((await s.db.query('SELECT by_program FROM dance_finds WHERE dance_video_id = $1', [dance]))[0]).toEqual({ by_program: false });

    // Scan again: off at once, next on the work list, and not finished before there is a new scan.
    expect((await say('scan')).json()).toEqual({ ok: true, listed: true });
    expect(await reviewOf(s, dance)).toEqual({ review: 'scan', timing_confirmed: false });
    expect(await queue()).toBe('waiting');
    expect(await sweep()).toEqual([]);
    await say('poor');
    expect(await linkView()).toBe('poor');
    expect(await sweep()).toEqual([]);
    await rescan(s, admin, dance);
    expect(await linkView()).toBe('');
    expect(await sweep()).toHaveLength(1);
    expect(await linkView()).toBe('wait');

    // Another video: this one is left out for good, also when it is scanned again.
    await s.db.query("UPDATE song_work SET status = 'motion'");
    expect((await say('video')).json()).toEqual({ ok: true, listed: true });
    expect((await s.db.query('SELECT verdict FROM dance_finds WHERE dance_video_id = $1', [dance]))[0]).toEqual({ verdict: 'drop' });
    expect(await queue()).toBe('waiting');
    await rescan(s, admin, dance);
    expect(await sweep()).toEqual([]);
    expect((await s.app.inject({ method: 'GET', url: '/api/dance/learned?videoId=fxdancekar1' })).statusCode).toBe(404);
  });

  it('[F-M12-53] what the sound only guesses does not change a dance visitors have; a sure start and a person do (D-156)', async () => {
    const s = await start();
    const admin = await s.admin();
    await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/videos`, payload: { text: 'https://youtu.be/fxdancecov1' } });
    await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage) VALUES ('fxdancecov1', '', '{}', 0, 0)");
    await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, offset_sec, timing_confirmed) VALUES ('fxdancecov1', 'fxdancekar1', 2, true)");
    const put = async (payload: object) => expect((await admin({ method: 'PUT', url: pair('fxdancecov1'), payload })).statusCode).toBe(200);
    const now = async () => [
      ...(await s.db.query('SELECT offset_sec AS start, sound, verdict FROM dance_finds')),
      ...(await s.db.query('SELECT offset_sec AS start, timing_confirmed AS shown FROM learned_song_links')),
    ];
    // Not confirmed here yet: the guess is filled in, but the moves visitors have keep their start.
    await put({ offsetSec: 9, sound: 'guess' });
    expect(await now()).toEqual([{ start: 9, sound: 'guess', verdict: '' }, { start: 2, shown: true }]);
    await put({ offsetSec: 2, verdict: 'use' });
    for (const sound of ['guess', 'drift', 'none']) await put({ offsetSec: 9, sound });
    expect(await now()).toEqual([{ start: 2, sound: 'guess', verdict: 'use' }, { start: 2, shown: true }]);
    await put({ offsetSec: 3, sound: 'sure' });
    expect(await now()).toEqual([{ start: 3, sound: 'sure', verdict: 'use' }, { start: 3, shown: true }]);
    await put({ offsetSec: 4 });
    expect(await now()).toEqual([{ start: 4, sound: 'sure', verdict: 'use' }, { start: 4, shown: true }]);
  });

  describe('the ordinary backing track first (D-153)', () => {
    const DANCE = 'fxdancecov1';
    const review = (s: TestServer, id: string, version: string, { channel = 'UCky', song = 'noneofmybusiness|itzy', sec = 200 as number | null, more = '' } = {}) =>
      s.db.query(
        `INSERT INTO review_videos (video_id, channel_id, title, song_key, version, duration_sec, added_at, checked_at, gone_at) VALUES ($1, $2, $3, $4, $5, $6, now(), now(), ${more === 'gone' ? 'now()' : 'NULL'})`,
        [id, channel, `${version === 'standard' ? '' : '[멜로디제거] '}None of My Business - ITZY`, `${channel}|${song}`, version, sec],
      );
    /** A song timed, confirmed, scanned and published against the melody-removed video. */
    const worked = async (s: TestServer, { offset = 3.5, verdict = 'use', confirmed = true } = {}) => {
      await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, duration_sec, added_at, read_at, mv_looked_at) VALUES ('nomelody001', 'x', 200, now(), now(), now())");
      await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, title, duration_sec, fit, offset_sec, sound, verdict, solo) VALUES ('nomelody001', $1, 'link', 'Dance', 199, 'fits', $2, 'sure', $3, true)", [DANCE, offset, verdict]);
      await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage) VALUES ($1, '', '{\"kept\":true}', 7, 0.9)", [DANCE]);
      await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, auto, offset_sec, timing_confirmed) VALUES ($1, 'nomelody001', false, $2, $3)", [DANCE, offset, confirmed]);
      await s.db.query("INSERT INTO dance_inbox (dance_video_id, source, title, song_video_id, status, added_at, read_at) VALUES ($1, 'link', '', 'nomelody001', 'ready', now(), now())", [DANCE]);
      await s.db.query("INSERT INTO song_work (song_video_id, status, searched_at, added_at, updated_at) VALUES ('nomelody001', 'motion', now(), now(), now())");
    };
    const state = async (s: TestServer) => ({
      links: await s.db.query('SELECT song_video_id AS song, offset_sec AS start, timing_confirmed AS shown FROM learned_song_links ORDER BY 1'),
      finds: await s.db.query('SELECT song_video_id AS song, offset_sec AS start, verdict, solo FROM dance_finds ORDER BY 1'),
      listed: (await s.db.query<{ id: string }>('SELECT song_video_id AS id FROM dance_find_songs WHERE NOT hidden')).map((row) => row.id),
      inbox: (await s.db.query<{ id: string }>('SELECT song_video_id AS id FROM dance_inbox')).map((row) => row.id),
      work: await s.db.query('SELECT song_video_id AS song, status FROM song_work'),
      scan: await s.db.query('SELECT data, frames FROM learned_choreography'),
    });

    it('[F-M12-51] the same channel’s ordinary version takes over with the start, the confirmation, what visitors see and the scan', async () => {
      const s = await start();
      await review(s, 'nomelody001', 'no_melody');
      await worked(s);
      const before = await state(s);
      expect(await s.ctx.danceFinds.standardFirst()).toBe(0);
      expect(await state(s)).toEqual(before);

      await review(s, 'standard001', 'standard', { sec: 201 });
      expect(await s.ctx.danceFinds.standardFirst()).toBe(1);
      expect(await state(s)).toEqual({
        links: [{ song: 'standard001', start: 3.5, shown: true }],
        finds: [{ song: 'standard001', start: 3.5, verdict: 'use', solo: true }],
        listed: ['standard001'],
        inbox: ['standard001'],
        work: [{ song: 'standard001', status: 'motion' }],
        scan: [{ data: { kept: true }, frames: 7 }],
      });
      // Visitors of either version still get the dance and its start.
      for (const id of ['standard001', 'nomelody001']) {
        expect(await s.ctx.learned.learnedOffset(id), id).toBe(3.5);
        expect([...(await s.ctx.learned.learnedAmong([id]))], id).toEqual([id]);
      }
      expect(await s.ctx.danceFinds.standardFirst()).toBe(0);
    });

    it('[F-M12-54] asked for by a person, another channel’s ordinary version is taken too, to be timed anew; visitors keep what they have meanwhile', async () => {
      const s = await start();
      const admin = await s.admin();
      await review(s, 'nomelody001', 'no_melody');
      await review(s, 'standard002', 'standard', { channel: 'UCtj' });
      await worked(s);
      // Not by itself: its start would have to be set again.
      expect(await s.ctx.danceFinds.standardFirst()).toBe(0);
      await s.ctx.danceProblems.found('nomelody001', DANCE, ['song_no_melody', 'motion_arm'], ['song_no_melody', 'motion_arm']);
      const answer = await admin({ method: 'POST', url: '/api/admin/dance/finds/songs/nomelody001/standard' });
      expect(answer.json(), answer.body).toMatchObject({ swapped: 'standard002', retime: true, others: 0 });
      expect(await state(s)).toMatchObject({
        links: [{ song: 'nomelody001', start: 3.5, shown: true }],
        finds: [{ song: 'standard002', start: 0, verdict: '', solo: true }],
        listed: ['standard002'],
      });
      expect((await s.ctx.danceProblems.board()).open).toEqual([expect.objectContaining({ songVideoId: 'standard002', problem: 'motion_arm' })]);
    });

    it('[F-M12-51] a song on both lists keeps what was decided, whichever video it was decided for', async () => {
      const s = await start();
      await review(s, 'nomelody001', 'no_melody');
      await review(s, 'standard001', 'standard');
      await worked(s);
      await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, duration_sec, added_at, read_at) VALUES ('standard001', 'y', 200, now(), now())");
      await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, fit) VALUES ('standard001', $1, 'search', 'fits')", [DANCE]);
      await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, auto) VALUES ($1, 'standard001', true)", [DANCE]);
      await s.db.query("INSERT INTO song_work (song_video_id, status, added_at, updated_at) VALUES ('standard001', 'waiting', now(), now())");
      expect(await s.ctx.danceFinds.standardFirst()).toBe(1);
      expect(await state(s)).toMatchObject({
        links: [{ song: 'standard001', start: 3.5, shown: true }],
        finds: [{ song: 'standard001', start: 3.5, verdict: 'use' }],
        work: [{ song: 'standard001', status: 'motion' }],
      });
      // Both timed: the ordinary version's own start stays.
      await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, offset_sec, timing_confirmed) VALUES ($1, 'nomelody001', 9, true)", [DANCE]);
      expect(await s.ctx.danceFinds.standardFirst()).toBe(1);
      expect((await state(s)).links).toEqual([{ song: 'standard001', start: 3.5, shown: true }]);
    });

    it('[F-M12-51] a backing track that needs a new start only takes over a song without one', async () => {
      const s = await start();
      await review(s, 'nomelody001', 'no_melody');
      await review(s, 'otherchan01', 'standard', { channel: 'UCother' });
      await review(s, 'otherlength', 'standard', { sec: 230 });
      await worked(s);
      const before = await state(s);
      expect(await s.ctx.danceFinds.standardFirst()).toBe(0);
      expect(await state(s)).toEqual(before);
      await s.db.query("UPDATE dance_finds SET verdict = '', offset_sec = 0");
      await s.db.query('UPDATE learned_song_links SET timing_confirmed = false, offset_sec = 0');
      expect(await s.ctx.danceFinds.standardFirst()).toBe(1);
      expect(await state(s)).toMatchObject({ links: [{ song: 'otherlength', start: 0, shown: false }], finds: [{ song: 'otherlength', verdict: '' }], scan: before.scan });
      expect((await s.db.query<{ sound: string; fit: string }>('SELECT sound, fit FROM dance_finds'))[0]!.sound).toBe('');
    });

    it('[F-M12-51] an ordinary version that is gone, refused or of another song is not taken', async () => {
      const s = await start();
      await review(s, 'nomelody001', 'no_melody');
      await review(s, 'gonevideo01', 'standard', { more: 'gone' });
      await review(s, 'refusedvid1', 'standard');
      await s.db.query("INSERT INTO review_results (video_id, country, verdict, source, at) VALUES ('refusedvid1', 'KR', 'refused', 'operator', now())");
      await review(s, 'othersinger', 'standard', { channel: 'UCother', song: 'noneofmybusiness|someoneelse' });
      await worked(s, { offset: 0, verdict: '', confirmed: false });
      expect(await s.ctx.danceFinds.standardFirst()).toBe(0);
    });

    it('[F-M12-51] a new dance video: the ordinary version of the lists, else one search for it; never another version (D-194)', async () => {
      const s = await start();
      const TITLE = 'Neon Comet - Starlit Steps dance cover';
      const inbox = (id: string) => s.db.query("INSERT INTO dance_inbox (dance_video_id, source, title, status, added_at, read_at) VALUES ($1, 'link', $2, 'no_song', now(), now())", [id, TITLE]);
      const song = async (id: string) => (await s.db.query<{ song_video_id: string; status: string }>('SELECT song_video_id, status FROM dance_inbox WHERE dance_video_id = $1', [id]))[0];
      await s.db.query("INSERT INTO review_videos (video_id, channel_id, title, song_key, version, added_at, checked_at) VALUES ('nomelody001', 'UCky', '[멜로디제거] Starlit Steps - Neon Comet', 'UCky|starlitsteps|neoncomet', 'no_melody', now(), now())");
      // The search's ordinary one is taken, though from a channel nobody vouched for.
      await inbox('fxstandard1');
      expect(await s.ctx.danceInbox.rematch()).toBe(1);
      expect(await song('fxstandard1')).toEqual({ song_video_id: 'fxdancekar1', status: 'ready' });
      expect((await s.db.query("SELECT 1 FROM dance_inbox WHERE dance_video_id = 'fxstandard1' AND song_searches = 1")).length).toBe(1);
      // None anywhere: it stays without a song, and says why.
      await s.db.query("UPDATE dance_inbox SET status = 'skipped'");
      const search = s.ctx.search.karaokeForSong.bind(s.ctx.search);
      s.ctx.search.karaokeForSong = async () => [];
      await inbox('fxstandard2');
      expect(await s.ctx.danceInbox.rematch()).toBe(0);
      expect(await song('fxstandard2')).toEqual({ song_video_id: '', status: 'no_song' });
      expect((await s.db.query<{ song_miss: string }>("SELECT song_miss FROM dance_inbox WHERE dance_video_id = 'fxstandard2'"))[0]!.song_miss).toBe('no_ordinary');
      await s.db.query("DELETE FROM dance_inbox WHERE dance_video_id = 'fxstandard2'");
      s.ctx.search.karaokeForSong = search;
      // On the lists: no search.
      await s.db.query("INSERT INTO review_videos (video_id, channel_id, title, song_key, version, added_at, checked_at) VALUES ('standard001', 'UCky', 'Starlit Steps - Neon Comet', 'UCky|starlitsteps|neoncomet', 'standard', now(), now())");
      await inbox('fxstandard3');
      expect(await s.ctx.danceInbox.rematch()).toBe(1);
      expect(await song('fxstandard3')).toEqual({ song_video_id: 'standard001', status: 'ready' });
      expect((await s.db.query("SELECT 1 FROM dance_inbox WHERE dance_video_id = 'fxstandard3' AND song_searched_at IS NULL")).length).toBe(1);
    });

    it('[F-M12-51] a song linked to another version is not gone on with: the server finds its ordinary one by itself, also where that needs a new start; what visitors have stays (D-194)', async () => {
      const s = await start();
      await review(s, 'nomelody001', 'no_melody');
      await worked(s);
      await s.db.query("UPDATE dance_find_songs SET title = ''");
      const mine = async () => (await s.ctx.danceFinds.list()).map((song) => [song.songVideoId, song.playable, song.ordinary]);
      expect(await mine()).toEqual([['nomelody001', true, false]]);
      expect(await s.ctx.danceFinds.plays('nomelody001')).toBe(false);
      // Nothing anywhere: said so, for the operator to find one.
      s.ctx.search.karaokeForSong = async () => [];
      expect(await s.ctx.danceRepair.step()).toMatchObject({ songVideoId: 'nomelody001', step: 'swap', helped: false });
      expect(await s.ctx.danceRepair.step()).toMatchObject({ step: 'swap_words', helped: false });
      expect((await s.ctx.danceRepair.stuck()).songs).toMatchObject([{ songVideoId: 'nomelody001', need: 'karaoke', otherVersion: true }]);
      // Another channel has it by now.
      await review(s, 'otherchan01', 'standard', { channel: 'UCtj' });
      await s.db.query('DELETE FROM dance_repairs');
      expect(await s.ctx.danceFinds.standardFirst()).toBe(0);
      expect(await s.ctx.danceRepair.step()).toEqual({ songVideoId: 'otherchan01', step: 'swap', helped: true });
      expect(await mine()).toEqual([['otherchan01', true, true]]);
      const now = await state(s);
      expect(now.links).toEqual([{ song: 'nomelody001', start: 3.5, shown: true }]);
      expect(now.finds).toEqual([{ song: 'otherchan01', start: 0, verdict: '', solo: true }]);
      // Not taken for a second song beside the finished one.
      expect((await s.ctx.danceSongs.list()).again).toEqual([]);
    });

    it('[F-M12-51] a song whose turn comes is worked on with its ordinary version', async () => {
      const s = await start();
      const admin = await s.admin();
      await review(s, 'nomelody001', 'no_melody');
      await review(s, 'standard001', 'standard');
      await s.db.query("INSERT INTO song_work (song_video_id, status, searched_at, added_at, updated_at) VALUES ('nomelody001', 'waiting', now(), now(), now())");
      const answer = (await admin({ method: 'POST', url: '/api/admin/dance/work/step', payload: {} })).json() as { step: { item: { songVideoId: string } } };
      expect(answer.step).toMatchObject({ state: 'ready', item: { songVideoId: 'standard001', status: 'doing' } });
    });
  });

  describe('one song after another (D-144)', () => {
    const work = '/api/admin/dance/work';
    interface Item { id: number; songVideoId: string; name: string; sourceVideoId: string; priority: number; status: string; reason: string; searched: boolean; scanned: boolean; done: boolean }
    interface Work { work: { items: Item[]; later: Array<{ songVideoId: string; videos: number }> }; intake: Record<string, unknown>; step: { item: Item | null; state: string; added: number }; item: Item }

    it('[F-M12-47] a pasted dance names its song and comes first, its channel comes last; the song goes on hold without a dance of one person and to the motion review with one, also when its start is only guessed but it was scanned [F-M12-62]', async () => {
      const s = await start();
      const admin = await s.admin();
      const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path = '', payload: object = {}) => (await admin({ method, url: `${work}${path}`, ...(method === 'GET' || method === 'DELETE' ? {} : { payload }) })).json() as Work;
      expect((await call('POST', '', { text: '1. No Such Singer - No Such Song\nzzz unknown' })).intake).toMatchObject({ songs: 2 });
      const added = await call('POST', '', { text: 'https://youtu.be/fxdancecov1' });
      expect(added.intake).toMatchObject({ songs: 1, unknown: 0, unusable: 0 });
      expect((added.intake.channels as string[]).length).toBe(1);
      expect(added.work.items.map((item) => [item.priority, item.status])).toEqual([[1, 'waiting'], [2, 'waiting'], [2, 'waiting']]);
      expect(added.work.items[0]).toMatchObject({ songVideoId: 'fxdancekar1', sourceVideoId: 'fxdancecov1' });
      expect(added.work.later.some((song) => song.songVideoId === 'fxdancekar1')).toBe(false);

      const step = await call('POST', '/step');
      expect(step.step).toMatchObject({ state: 'ready', item: { songVideoId: 'fxdancekar1', status: 'doing', searched: true } });
      const finds = ((await admin({ method: 'GET', url })).json() as Answer).songs[0]!.finds;
      expect(finds.map((find) => find.danceVideoId)).toEqual(expect.arrayContaining(['fxdancecov1', 'fxdancepr01']));
      const id = step.step.item!.id;
      // The same song again is the same row.
      expect((await call('POST', '', { text: 'https://youtu.be/fxdancekar1' })).work.items).toHaveLength(3);

      expect((await call('POST', `/${id}/finish`)).item).toMatchObject({ status: 'held', reason: 'no_solo' });
      const put = async (payload: object) => expect((await admin({ method: 'PUT', url: pair('fxdancecov1'), payload })).statusCode).toBe(200);
      await put({ solo: true });
      expect((await call('POST', `/${id}/finish`)).item).toMatchObject({ status: 'held', reason: 'no_solo' });
      // D-167: scanned with a start the sound guessed: heard at the end, not on hold.
      await put({ sound: 'guess', offsetSec: -0.6 });
      expect((await call('POST', `/${id}/finish`)).item).toMatchObject({ status: 'held', reason: 'no_solo' });
      await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage) VALUES ('fxdancecov1', '', '{}', 0, 0)");
      await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, auto, offset_sec, timing_confirmed) VALUES ('fxdancecov1', 'fxdancekar1', false, 0, false)");
      expect((await call('POST', `/${id}/finish`)).item).toMatchObject({ status: 'motion', scanned: true, done: false });
      await s.db.query('DELETE FROM learned_song_links');
      await s.db.query('DELETE FROM learned_choreography');
      await put({ verdict: 'use', solo: false });
      expect((await call('POST', `/${id}/finish`)).item).toMatchObject({ status: 'held', reason: 'no_solo' });
      await put({ solo: true });
      expect((await call('POST', `/${id}/finish`)).item).toMatchObject({ status: 'motion', scanned: false, done: false });
      // D-165: scanned, but nothing good enough came out.
      expect((await call('POST', `/${id}/finish`, { noMoves: true })).item).toMatchObject({ status: 'held', reason: 'no_moves' });
      expect((await call('POST', `/${id}/finish`)).item).toMatchObject({ status: 'motion' });
      await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage) VALUES ('fxdancecov1', '', '{}', 0, 0)");
      await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, auto, offset_sec, timing_confirmed) VALUES ('fxdancecov1', 'fxdancekar1', false, 0, true)");
      expect((await call('GET')).work.items.find((item) => item.id === id)).toMatchObject({ scanned: true, done: true });

      // The next song has no karaoke video: on hold; named by hand it waits again.
      const next = await call('POST', '/step');
      expect(next.step).toMatchObject({ state: 'held', item: { reason: 'no_karaoke' } });
      const named = await call('PUT', `/${next.step.item!.id}`, { name: 'Neon Comet - Starlit Steps' });
      expect(named.work.items.find((item) => item.id === next.step.item!.id)).toMatchObject({ status: 'waiting', reason: '', name: 'Neon Comet - Starlit Steps' });
      // A finished song is opened again by a new link.
      expect((await call('POST', '', { text: 'https://youtu.be/fxdancekar1' })).work.items.find((item) => item.id === id)).toMatchObject({ status: 'waiting' });
      expect((await call('DELETE', `/${id}`)).work.items.some((item) => item.id === id)).toBe(false);
      expect((await admin({ method: 'DELETE', url: `${work}/${id}` })).statusCode).toBe(404);
    });

    it('[F-M12-47] a video that is gone is said to be unusable; a karaoke video that does not play is changed when its turn comes', async () => {
      const s = await start();
      const admin = await s.admin();
      const add = async (text: string) => (await admin({ method: 'POST', url: work, payload: { text } })).json() as Work;
      expect((await add('https://youtu.be/nosuchvide0')).intake).toMatchObject({ songs: 0, unusable: 1 });
      await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, channel_title, duration_sec, added_at, read_at) VALUES ('tjkaraoke01', '[TJ노래방] Starlit Steps - Neon Comet / TJ Karaoke', 'TJ노래방', 100, now(), now())");
      expect(((await admin({ method: 'POST', url: work, payload: { text: 'tjkaraoke01', song: true } })).json() as Work).work.items[0]).toMatchObject({ songVideoId: 'tjkaraoke01', priority: 1 });
      const step = ((await admin({ method: 'POST', url: `${work}/step`, payload: {} })).json() as Work).step;
      expect(step).toMatchObject({ state: 'ready', item: { songVideoId: 'fxdancekar1', status: 'doing' } });
    });

    it('[F-M12-64] a length that was not known is asked for again, and a short video is then left out; a link the operator gave is told from a channel\'s (D-169)', async () => {
      const s = await start();
      await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, duration_sec, added_at, read_at, mv_looked_at, solo_looked_at) VALUES ('fxdancekar1', 'Starlit Steps - Neon Comet (Karaoke Version)', NULL, now(), now() - interval '7 hours', now(), now())");
      await s.db.query("INSERT INTO dance_inbox (dance_video_id, source, title, song_video_id, status, added_at, read_at) VALUES ('fxchannel01', 'channel', '', 'fxdancekar1', 'ready', now(), now())");
      await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, title, duration_sec, fit, read_at) VALUES ('fxdancekar1', 'fxverse0001', 'search', 'Starlit Steps dance', 90, 'unknown', now()), ('fxdancekar1', 'fxchannel01', 'link', 'Starlit Steps dance', 206, 'unknown', now()), ('fxdancekar1', 'fxdancecov1', 'link', 'Starlit Steps dance', NULL, 'unknown', now() - interval '7 hours')");
      const seen = async () => Object.fromEntries((await s.ctx.danceFinds.list())[0]!.finds.map((find) => [find.danceVideoId, [find.fit, find.given]]));
      expect(await seen()).toEqual({ fxverse0001: ['unknown', false], fxchannel01: ['unknown', false], fxdancecov1: ['unknown', true] });
      await s.ctx.danceFinds.refresh();
      expect(await seen()).toEqual({ fxverse0001: ['short', false], fxchannel01: ['fits', false], fxdancecov1: ['fits', true] });
    });

    it('[F-M12-63] a listed song taken up by the run through all comes after those put in, and costs no search (D-168)', async () => {
      const s = await start();
      const admin = await s.admin();
      await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/videos`, payload: { text: 'https://youtu.be/fxdancecov1' } });
      const takeUp = async (id: string) => (await admin({ method: 'POST', url: `${work}/listed`, payload: { songVideoId: id } })) as { statusCode: number; json: () => Work & { id: number } };
      const first = (await takeUp('fxdancekar1')).json();
      expect(first.work.items).toEqual([expect.objectContaining({ id: first.id, songVideoId: 'fxdancekar1', priority: 3, status: 'waiting', searched: true })]);
      const before = s.ctx.apiUsage.unitsToday('fixture');
      expect(((await admin({ method: 'POST', url: `${work}/step`, payload: { id: first.id } })).json() as Work).step).toMatchObject({ state: 'ready', added: 0 });
      expect(s.ctx.apiUsage.unitsToday('fixture')).toBe(before);
      // On hold: taken up again as it is; put off by the operator or not on the list: never.
      await s.db.query("UPDATE song_work SET status = 'held', reason = 'no_solo'");
      expect((await takeUp('fxdancekar1')).json().work.items).toEqual([expect.objectContaining({ status: 'waiting', reason: '' })]);
      await s.db.query("UPDATE song_work SET status = 'held', reason = 'operator'");
      expect((await takeUp('fxdancekar1')).statusCode).toBe(404);
      expect((await takeUp('fxdancekar9')).statusCode).toBe(404);
    });

    it('[F-M12-100] with nothing left on the list a channel song with a dance as long as the song is taken up, without a search (D-217)', async () => {
      const s = await start();
      const admin = await s.admin();
      const take = async () => ((await admin({ method: 'POST', url: `${work}/channel` })).json() as { id: number | null }).id;
      expect(await take()).toBeNull();
      const song = (id: string, key: string) => s.db.query("INSERT INTO review_videos (video_id, channel_id, title, song_key, version, duration_sec, added_at, checked_at, rank) VALUES ($1, 'UCk', $1, $2, 'standard', 206, now(), now(), 0) ON CONFLICT (video_id) DO UPDATE SET song_key = EXCLUDED.song_key, duration_sec = 206", [id, key]);
      const video = (id: string, songId: string, title: string, seconds: number | null, order: number, mirrored = false) => s.db.query("INSERT INTO dance_inbox (dance_video_id, source, title, song_video_id, status, added_at, read_at, duration_sec, mirrored) VALUES ($1, 'channel', $2, $3, 'ready', now() + $4 * interval '1 second', now(), $5, $6)", [id, title, songId, order, seconds, mirrored]);
      await song('chankar0001', 'UCk|onesong|singer');
      await song('chankar0002', 'UCk|twosong|singer');
      await song('chankar0003', 'UCk|offsong|singer');
      await song('chankar0004', 'UCx|offsong|singer');
      await song('fxdancekar1', 'UCk|starlitsteps|neoncomet');
      // A clip of a minute, a group, and a song the operator took off the list in another karaoke video.
      await video('chanclip001', 'chankar0001', 'One Song dance cover', 61, 0);
      await video('changroup01', 'chankar0002', 'Two Song dance practice 4인', 205, 1);
      await video('chanoff0001', 'chankar0003', 'Off Song dance cover', 205, 2);
      await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, added_at, read_at, hidden) VALUES ('chankar0004', 'Off Song', now(), now(), true)");
      expect(await take()).toBeNull();
      // Put in before lengths were kept: read now.
      await video('fxdancecov1', 'fxdancekar1', 'Starlit Steps dance cover', null, 3);
      const searches = () => s.db.query("SELECT 1 FROM api_usage WHERE endpoint = 'search'");
      const before = (await searches()).length;
      const id = await take();
      expect(id).not.toBeNull();
      expect(await s.db.query('SELECT song_video_id, source_video_id, priority, status, from_channel FROM song_work')).toEqual([{ song_video_id: 'fxdancekar1', source_video_id: 'fxdancecov1', priority: 3, status: 'waiting', from_channel: true }]);
      expect(((await admin({ method: 'POST', url: `${work}/step`, payload: { id } })).json() as Work).step).toMatchObject({ state: 'ready', added: 1 });
      expect((await searches()).length).toBe(before);
      // Never the same one again.
      expect(await take()).toBeNull();
    });
  });

  it('[F-M12-47] the reviewed songs are taken with a video seen playing first, never one that was refused (D-143)', async () => {
    const s = await start();
    const admin = await s.admin();
    expect((await setSetting(s, 'dance.learn', { priorityArtists: ['Neon Comet'] })).statusCode).toBe(200);
    await s.db.query("INSERT INTO review_videos (video_id, channel_id, title, song_key, version, added_at, checked_at, rank) VALUES ('refusedsong', 'UCone', 'Starlit Steps', 'UCone|starlitsteps|neoncomet', 'standard', now(), now(), 0), ('unknownsong', 'UCtwo', 'Starlit Steps', 'UCtwo|starlitsteps|neoncomet', 'standard', now(), now(), 1), ('fxdancekar1', 'UCfxsamplekar', 'Starlit Steps', 'UCfxsamplekar|starlitsteps|neoncomet', 'standard', now(), now(), 9)");
    await s.db.query("INSERT INTO review_results (video_id, country, verdict, source, at) VALUES ('refusedsong', 'KR', 'refused', 'operator', now()), ('fxdancekar1', 'KR', 'verified', 'operator', now())");
    expect((await admin({ method: 'POST', url: `${url}/auto`, payload: {} })).json()).toMatchObject({ step: { songVideoId: 'fxdancekar1' } });
  });

  it('[F-M12-47] of the same video uploaded twice one is kept, a person may keep both; a reason can be written; one person comes first', async () => {
    const s = await start();
    const admin = await s.admin();
    await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/videos`, payload: { text: 'https://youtu.be/fxdancepr01 https://youtu.be/fxdancecov1 https://youtu.be/fxdancemir1' } });
    const put = async (id: string, payload: object) => expect((await admin({ method: 'PUT', url: pair(id), payload })).statusCode).toBe(200);
    type More = Find & { duplicate: boolean; note: string };
    const find = async (id: string) => (((await admin({ method: 'GET', url })).json() as Answer).songs[0]!.finds as More[]).find((item) => item.danceVideoId === id)!;
    const offered = async () => ((await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=fxdancekar1' })).json() as { candidates: Array<{ videoId: string }> }).candidates.map((item) => item.videoId);
    await s.db.query("UPDATE dance_finds SET title = 'Starlit Steps Dance Practice', mirrored = false, duration_sec = CASE dance_video_id WHEN 'fxdancepr01' THEN 210 ELSE 211 END WHERE dance_video_id IN ('fxdancepr01', 'fxdancemir1')");
    // D-231: the program lets nothing through that nobody looked at.
    await put('fxdancepr01', { verdict: 'use', byProgram: true });
    expect(await find('fxdancepr01')).toMatchObject({ verdict: '', byProgram: false });
    for (const id of ['fxdancepr01', 'fxdancemir1', 'fxdancecov1']) {
      await put(id, { look: '', checks: ONE_SEEN });
      await put(id, { verdict: 'use', byProgram: true });
    }
    expect([(await find('fxdancepr01')).duplicate, (await find('fxdancemir1')).duplicate, (await find('fxdancecov1')).duplicate]).toEqual([false, true, false]);
    expect(await find('fxdancemir1')).toMatchObject({ verdict: '', byProgram: false });
    expect(await offered()).toEqual(['fxdancepr01', 'fxdancecov1']);
    await put('fxdancecov1', { solo: true });
    expect(await offered()).toEqual(['fxdancecov1', 'fxdancepr01']);
    await put('fxdancemir1', { verdict: 'use' });
    expect((await find('fxdancemir1')).duplicate).toBe(false);
    await put('fxdancemir1', { verdict: 'drop', reasons: ['other'], note: ' 자막이 가림 ' });
    expect(await find('fxdancemir1')).toMatchObject({ verdict: 'drop', reasons: ['other'], note: '자막이 가림' });
    await put('fxdancemir1', { verdict: '' });
    expect(await find('fxdancemir1')).toMatchObject({ reasons: [], note: '' });
  });

  it('[F-M12-47] a dance that is a piece or an angle by its title is taken back when the program let it in, and kept when a person chose it', async () => {
    const s = await start();
    const admin = await s.admin();
    await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/videos`, payload: { text: 'https://youtu.be/fxdancecov1' } });
    const put = (payload: object) => admin({ method: 'PUT', url: pair('fxdancecov1'), payload });
    await put({ look: '', checks: ONE_SEEN });
    await put({ verdict: 'use', offsetSec: 1, byProgram: true });
    const now = async () => ((await admin({ method: 'GET', url })).json() as Answer).songs[0]!.finds[0]!;
    const offered = async () => ((await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=fxdancekar1' })).json() as { candidates: Array<{ videoId: string; offsetSec?: number }> }).candidates.some((item) => item.videoId === 'fxdancecov1' && item.offsetSec === 1);
    expect(await now()).toMatchObject({ partial: false, verdict: 'use' });
    expect(await offered()).toBe(true);
    await s.db.query("UPDATE dance_finds SET title = 'Neon Comet - Starlit Steps 1인안무 1절' WHERE dance_video_id = 'fxdancecov1'");
    expect(await now()).toMatchObject({ partial: true, verdict: '', byProgram: false });
    expect(await offered()).toBe(false);
    await put({ verdict: 'use' });
    expect(await now()).toMatchObject({ partial: true, verdict: 'use' });
    expect(await offered()).toBe(true);
  });

  it('[F-M12-48] the moves read from a matched dance follow its start, and are no longer used once it is left out or not of one person', async () => {
    const s = await start();
    const admin = await s.admin();
    await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/videos`, payload: { text: 'https://youtu.be/fxdancecov1' } });
    const put = async (payload: object) => expect((await admin({ method: 'PUT', url: pair('fxdancecov1'), payload })).statusCode).toBe(200);
    const link = async () => (await s.db.query<{ offset_sec: number; timing_confirmed: boolean }>("SELECT offset_sec, timing_confirmed FROM learned_song_links WHERE dance_video_id = 'fxdancecov1'"))[0];
    const use = () => s.db.query("UPDATE learned_song_links SET timing_confirmed = true WHERE dance_video_id = 'fxdancecov1'");
    await put({ verdict: 'use', solo: true, offsetSec: 2 });
    await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage) VALUES ('fxdancecov1', '', '{}', 0, 0)");
    await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, auto, offset_sec, timing_confirmed) VALUES ('fxdancecov1', 'fxdancekar1', false, 2, true)");
    await put({ offsetSec: 2.5 });
    expect(await link()).toEqual({ offset_sec: 2.5, timing_confirmed: true });
    await put({ solo: null });
    expect(await link()).toMatchObject({ timing_confirmed: false });
    await use();
    await put({ verdict: 'drop', reasons: ['drifts'] });
    expect(await link()).toMatchObject({ timing_confirmed: false });
  });

  it('[F-M12-47] what YouTube told is read again before it is too old, and cleared when that fails; ours stays', async () => {
    const s = await start();
    const admin = await s.admin();
    await admin({ method: 'POST', url: `${url}/songs/fxdancekar1/videos`, payload: { text: 'https://youtu.be/fxdancecov1' } });
    await admin({ method: 'PUT', url: pair('fxdancecov1'), payload: { verdict: 'use', offsetSec: 2 } });
    const row = async () => (await s.db.query<{ title: string; verdict: string; offset_sec: number; fit: string; fresh: boolean }>("SELECT title, verdict, offset_sec, fit, read_at > now() - interval '1 day' AS fresh FROM dance_finds WHERE dance_video_id = 'fxdancecov1'"))[0];
    await s.db.query("UPDATE dance_finds SET read_at = now() - interval '26 days', title = 'old'");
    await s.ctx.danceFinds.refresh();
    expect(await row()).toMatchObject({ title: 'Neon Comet - Starlit Steps Dance Cover by Mina', verdict: 'use', fresh: true });
    // The provider no longer knows it: cleared.
    await s.db.query("UPDATE dance_finds SET read_at = now() - interval '30 days', dance_video_id = 'zzzzzzzzzzz'");
    await s.ctx.danceFinds.refresh();
    expect((await s.db.query('SELECT title, duration_sec, region, verdict, offset_sec, fit FROM dance_finds'))[0]).toEqual({ title: '', duration_sec: null, region: null, verdict: 'use', offset_sec: 2, fit: 'fits' });
  });

  it('[F-M12-47] matched automatically: videos already paired with a song first, then the reviewed songs one by one, within the day\'s limit', async () => {
    const s = await start();
    const admin = await s.admin();
    await s.db.query("INSERT INTO dance_inbox (dance_video_id, song_video_id, status, source) VALUES ('fxdancecov1', 'fxdancekar1', 'ready', 'link')");
    const step = async () => {
      const answer = await admin({ method: 'POST', url: `${url}/auto`, payload: {} });
      expect(answer.statusCode, answer.body).toBe(200);
      return answer.json() as Answer;
    };
    const first = await step();
    expect(first.step).toMatchObject({ state: 'more', added: 1, songVideoId: '' });
    expect(first.songs[0]).toMatchObject({ songVideoId: 'fxdancekar1', finds: [{ danceVideoId: 'fxdancecov1', fit: 'fits' }] });
    // Taken in once; then one person dancing the listed song (D-142: that search brings three more dances
    // here), but not its music video, which waits for a finished dance (D-199); no reviewed song is left.
    const music = await step();
    expect(music.step).toMatchObject({ state: 'more', added: 3, songVideoId: 'fxdancekar1' });
    const kinds = music.songs[0]!.finds.map((find) => [find.danceVideoId, find.kind]);
    expect(kinds).toHaveLength(4);
    expect(kinds).toEqual(expect.arrayContaining([['fxdancecov1', 'dance'], ['fxdancepr01', 'dance']]));
    expect(kinds.some(([, kind]) => kind === 'mv')).toBe(false);
    expect((await step()).step).toMatchObject({ state: 'done', added: 0 });
    await s.db.query("DELETE FROM dance_finds");
    await s.db.query("DELETE FROM dance_find_songs");
    await s.db.query("INSERT INTO review_videos (video_id, channel_id, title, song_key, version, added_at, checked_at, rank) VALUES ('fxdancekar1', 'UCfxsamplekar', 'Starlit Steps', 'UCfxsamplekar|starlitsteps|neoncomet', 'standard', now(), now(), 1), ('fxdancekarB', 'UCother', 'Starlit Steps', 'UCother|starlitsteps|neoncomet', 'standard', now(), now(), 2)");
    // Nobody sang it and its singer is no listed dance singer: it is not worth the day's budget.
    expect((await step()).step).toMatchObject({ state: 'done' });
    expect((await setSetting(s, 'dance.learn', { priorityArtists: ['Neon Comet'] })).statusCode).toBe(200);
    // Not songs: no singer in the title, too long, no number in a channel that numbers its songs.
    await s.db.query("INSERT INTO review_videos (video_id, channel_id, title, song_key, version, added_at, checked_at, rank, duration_sec, catalog) VALUES ('notsong0001', 'UCother', 'x', 'UCother|sing with us|', 'standard', now(), now(), 0, 200, ''), ('notsong0002', 'UCother', 'x', 'UCother|medley|neoncomet', 'standard', now(), now(), 0, 1200, ''), ('notsong0003', 'UCky', 'x', 'UCky|challenge|neoncomet', 'standard', now(), now(), 0, 200, ''), ('kysong00001', 'UCky', 'x', 'UCky|ballad|nell', 'standard', now(), now(), 0, 200, 'KY.1'), ('kysong00002', 'UCky', 'x', 'UCky|ballad 2|nell', 'standard', now(), now(), 0, 200, 'KY.2')");
    const song = await step();
    expect(song.step).toMatchObject({ state: 'more', songVideoId: 'fxdancekar1' });
    expect(song.step!.added).toBeGreaterThanOrEqual(2);
    // The same song of another channel is not looked for again, but gets the confirmed dances, not as synced.
    expect((await step()).step).toMatchObject({ state: 'done' });
    await admin({ method: 'PUT', url: pair('fxdancecov1'), payload: { verdict: 'use', offsetSec: 2 } });
    const other = (await s.app.inject({ method: 'GET', url: '/api/dance/video?videoId=fxdancekarB' })).json() as { candidates: unknown[] };
    expect(other.candidates).toEqual([expect.objectContaining({ videoId: 'fxdancecov1', offsetSec: 2, synced: false })]);
  });
});

describe('Scan report read from outside (D-182) [M12]', () => {
  const KEY = 'report-key-for-tests-0123456789';
  const read = (s: TestServer, url: string, key?: string) => s.app.inject({ method: 'GET', url, headers: key === undefined ? {} : { authorization: `Bearer ${key}` } });
  const open = async (REPORT_KEY?: string) => {
    const server = await createTestServer({ env: { REPORT_KEY } });
    servers.push(server);
    return server;
  };

  it('its own key opens what the scans found, and nothing else [F-M12-72][F-M12-87]', async () => {
    const s = await open(KEY);
    const recorder = new DanceRecorder();
    for (let i = 0; i <= 8 * LEARNED_FPS; i += 1) recorder.add(i / LEARNED_FPS, [landmarksFromRig(solvePose({ ...STANCE, armRaiseL: 60 + 40 * Math.sin(i / 8) }), { aspect: 16 / 9, scale: 0.4 })], 16 / 9);
    const admin = await s.admin();
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/learned/${OTHER_VIDEO}`, payload: { document: encodeLearned(recorder.finish(OTHER_VIDEO)!), title: 'Song (Dance Practice)' } })).statusCode).toBe(200);
    await admin({ method: 'PUT', url: '/api/admin/dance/learn-attempts/danceAAAA01', payload: { songVideoId: 'songAAAAA01', title: 'Dance A', status: 'review', reason: 'low_coverage', coverage: 0.42 } });

    // D-189 [F-M12-78]: a scan is on the list from its start; how it ended comes later, or never.
    const started = await admin({ method: 'POST', url: '/api/admin/dance/scans', payload: { songVideoId: 'songAAAAA01', danceVideoId: 'danceAAAA01', title: 'Dance A' } });
    const scan = (started.json() as { id: number }).id;
    expect((await admin({ method: 'GET', url: '/api/admin/dance/scans' })).json()).toMatchObject({ scans: [{ id: scan, result: 'running', score: null, pass: 1, seconds: 0, scores: [] }] });
    await admin({ method: 'PUT', url: `/api/admin/dance/scans/${scan}`, payload: { pass: 2, seconds: 42, scores: [88] } });
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/scans/${scan}`, payload: { result: 'stopped', score: 88 } })).statusCode).toBe(200);
    expect((await admin({ method: 'PUT', url: '/api/admin/dance/scans/999999', payload: { result: 'stopped' } })).statusCode).toBe(404);
    expect((await admin({ method: 'PUT', url: `/api/admin/dance/scans/${scan}`, payload: { result: 'other' } })).statusCode).toBe(400);

    // D-198 [F-M12-87]: when the work began and why it ended, in the words of the screen.
    const log = (payload: object) => admin({ method: 'POST', url: '/api/admin/running/log', payload });
    expect((await log({ window: 'w1', event: 'start' })).statusCode).toBe(200);
    expect((await log({ window: 'w1', event: 'end', why: 'sharing', text: 'Stopped.' })).statusCode).toBe(200);
    expect((await log({ window: 'w1', event: 'end', why: 'other' })).statusCode).toBe(400);

    const report = await read(s, '/api/report/dance', KEY);
    expect((report.json() as { runs: unknown[] }).runs).toMatchObject([{ event: 'end', window: 'w1', why: 'sharing', text: 'Stopped.' }, { event: 'start', window: 'w1', why: '', text: '' }]);
    // D-234: what keeps the server from answering, with the same key only.
    expect((await read(s, '/api/report/stops?seconds=1')).statusCode).toBe(401);
    expect((await read(s, '/api/report/stops?seconds=1', KEY)).json()).toMatchObject({ seconds: 1, stops: expect.any(Array) });
    expect(report.statusCode).toBe(200);
    expect(report.headers['cache-control']).toBe('no-store');
    // D-216: the whole sets as the operator's screen counts them.
    const { line } = report.json() as { line: { products: unknown[]; review: unknown[]; held: unknown[] } };
    expect([line.products, line.review, line.held].every(Array.isArray)).toBe(true);
    // D-199: the errors of the last day, without what came with them, and what used the searches.
    await s.ctx.errorLog.record({ source: 'server', level: 'warn', module: 'M12', code: 'SOMETHING_FAILED', message: 'It failed', context: { detail: 'kept inside' } });
    await s.ctx.apiUsage.record('fixture', 'search', 101, true);
    const later = (await read(s, '/api/report/dance', KEY)).json() as { errors: unknown[]; usage: unknown[] };
    expect(later.errors[0]).toEqual({ at: expect.any(String), source: 'server', level: 'warn', module: 'M12', code: 'SOMETHING_FAILED', message: 'It failed', version: expect.any(String) });
    expect(later.usage).toContainEqual(expect.objectContaining({ endpoint: 'search', units: 101 }));
    expect(report.json()).toMatchObject({ learned: [{ danceVideoId: OTHER_VIDEO }], attempts: [{ danceVideoId: 'danceAAAA01', reason: 'low_coverage' }], songs: [], problems: { open: [] }, scans: [{ danceVideoId: 'danceAAAA01', result: 'stopped', score: 88, pass: 2, seconds: 42, scores: [88] }] });
    const one = await read(s, `/api/report/dance/${OTHER_VIDEO}`, KEY);
    expect(one.statusCode).toBe(200);
    expect(decodeLearned((one.json() as { document: unknown }).document)?.frames.length).toBeGreaterThan(0);
    expect(Array.isArray((one.json() as { review: { stretches: unknown[] } }).review.stretches)).toBe(true);
    expect((await read(s, '/api/report/dance/nothingHere', KEY)).statusCode).toBe(404);

    for (const wrong of [undefined, '', 'x', `${KEY}x`]) for (const url of ['/api/report/dance', `/api/report/dance/${OTHER_VIDEO}`]) expect((await read(s, url, wrong)).statusCode).toBe(401);
    // It is no way into the dashboard, and changes nothing.
    expect((await read(s, '/api/admin/dance/learned', KEY)).statusCode).toBe(401);
    expect((await s.app.inject({ method: 'DELETE', url: `/api/report/dance/${OTHER_VIDEO}`, headers: { authorization: `Bearer ${KEY}` } })).statusCode).toBe(404);
  });

  it('without a key, or with one too short, there is no report [F-M12-72]', async () => {
    for (const key of [undefined, 'short']) {
      const s = await open(key);
      expect((await read(s, '/api/report/dance', key ?? '')).statusCode).toBe(404);
    }
  });

  it('[F-M12-103] what visitors have is kept from a scan that scores much less, also when a window of an earlier version sends it (D-221)', async () => {
    const s = await start();
    const admin = await s.admin();
    const id = 'keepdance01';
    const doc = (jitter: number, extra: Record<string, unknown> = {}) =>
      encodeLearned({ version: 1, fps: LEARNED_FPS, startSec: 0, frames: Array.from({ length: 60 }, () => ({ ...STANCE })), sourceVideoId: id, quality: { jitter, switchesPerMin: 0, unclear: 0, dropped: 0, grouped: 0, cutsPerMin: 0, ...extra } });
    const put = async (document: unknown) => (await admin({ method: 'PUT', url: `/api/admin/dance/learned/${id}`, payload: { document, songVideoIds: ['fxdancekar1'] } })).json() as { kept?: boolean; quality: { jitter: number } };
    // Not given to visitors yet: any scan is stored.
    await put(doc(9));
    expect(await put(doc(10))).toMatchObject({ quality: { jitter: 10 } });
    await put(doc(3, { reader: LEARNED_READER - 1 }));
    await s.db.query('UPDATE learned_song_links SET timing_confirmed = true WHERE dance_video_id = $1', [id]);
    // 100 points stay when 87 come, and give way to 98.
    expect(await put(doc(9, { reader: LEARNED_READER }))).toMatchObject({ kept: true, quality: { jitter: 3 } });
    expect((await s.db.query<{ jitter: string }>("SELECT data->'quality'->>'jitter' AS jitter FROM learned_choreography WHERE dance_video_id = $1", [id]))[0]!.jitter).toBe('3');
    const nearly = await put(doc(4, { reader: LEARNED_READER }));
    expect([nearly.kept, nearly.quality.jitter]).toEqual([undefined, 4]);
    // The person the operator pressed is what the operator wants.
    await s.db.query("UPDATE learned_choreography SET data = data #- '{quality,reader}' WHERE dance_video_id = $1", [id]);
    expect((await put(doc(9, { reader: LEARNED_READER, picked: 1 }))).kept).toBeUndefined();
  });

  it('[F-M12-104] two windows never work at the same song, and the song of a window that is gone is free again (D-222)', async () => {
    const NOW = Date.now();
    let clock = NOW;
    const s = await createTestServer({ app: { now: () => clock } });
    const admin = await s.admin();
    const SONGS = ['twowindow01', 'twowindow02', 'twowindow03'];
    for (const song of SONGS) await s.db.query("INSERT INTO song_work (song_video_id, name, priority, status, reason, added_at, updated_at) VALUES ($1, $1, 2, 'waiting', '', $2, $2)", [song, new Date(NOW).toISOString()]);
    const from = (window: string | null) => (window === null ? {} : { headers: { 'x-gk-window': window } });
    const step = async (window: string | null, id?: number) => ((await admin({ method: 'POST', url: '/api/admin/dance/work/step', ...from(window), payload: id ? { id } : {} })).json() as { step: { item: { id: number; songVideoId: string }; state: string; elsewhere?: true }; work: { elsewhere: string[]; items: Array<{ songVideoId: string; status: string }> } });
    const claim = async (window: string, songVideoId: string) => ((await admin({ method: 'POST', url: '/api/admin/dance/work/claim', ...from(window), payload: { songVideoId } })).json() as { mine: boolean }).mine;
    const elsewhere = async (window: string) => ((await admin({ method: 'GET', url: '/api/admin/dance/work', ...from(window) })).json() as { work: { elsewhere: string[] } }).work.elsewhere;
    const alive = (window: string, song?: string) => admin({ method: 'PUT', url: '/api/admin/running', payload: { id: `s${window}`, window, step: 'scan', name: 'x', ...(song === undefined ? {} : { song }) } });
    const own = (answer: Awaited<ReturnType<typeof step>>) => answer.step.item.songVideoId;

    // Each gets another song, and the second does not send the first's back to the waiting ones.
    const [a, b, c] = [await step('home'), await step('office'), await step('third')];
    expect(new Set([own(a), own(b), own(c)]).size).toBe(3);
    expect((await elsewhere('home')).sort()).toEqual([own(b), own(c)].sort());
    // Asked for by name, by another window.
    const refused = await step('office', a.step.item.id);
    expect([refused.step.state, refused.step.elsewhere]).toEqual(['busy', true]);
    expect([await claim('office', own(a)), await claim('home', own(a))]).toEqual([false, true]);
    // The list may not open it anew either.
    expect((await admin({ method: 'POST', url: '/api/admin/dance/work/listed', ...from('office'), payload: { songVideoId: own(a) } })).statusCode).toBe(404);

    // A window that goes on speaking keeps its song for hours; one that is silent loses it.
    for (let i = 0; i < 4; i += 1) {
      clock += 60_000;
      await alive('home', own(a));
    }
    expect(await elsewhere('office')).toEqual([own(a)]);
    expect(await claim('home', own(b))).toBe(true);
    // Let go of, or the run ended.
    await claim('home', '');
    expect(await elsewhere('office')).toEqual([]);
    await claim('home', own(a));
    await admin({ method: 'POST', url: '/api/admin/running/log', payload: { window: 'home', event: 'end', why: 'stopped' } });
    expect(await elsewhere('office')).toEqual([]);
    // After a restart of the server a window says again what it is at.
    await alive('home', own(a));
    expect(await elsewhere('office')).toEqual([own(a)]);

    // A window of before the rule sends no name: refused all the same, and its own song is kept while it is heard from.
    expect((await step(null, a.step.item.id)).step.state).toBe('busy');
    await alive('oldwindow');
    await step(null, b.step.item.id);
    expect(await elsewhere('home')).toEqual([own(b)]);
  });

  it('[F-M12-105] one window is switched off without the others; without a name all are (D-223)', async () => {
    const s = await start();
    const admin = await s.admin();
    const say = async (window: string) => ((await admin({ method: 'PUT', url: '/api/admin/running', payload: { id: `s${window}`, window, step: 'scan', name: 'x', song: '' } })).json() as { stop: boolean }).stop;
    const stop = async (payload: object) => (await admin({ method: 'POST', url: '/api/admin/running/stop', payload })).json();
    await say('home');
    await say('office');
    expect(await stop({ window: 'office' })).toEqual({ windows: 1 });
    expect([await say('home'), await say('office')]).toEqual([false, true]);
    expect(await stop({})).toEqual({ windows: 2 });
    expect([await say('home'), await say('office')]).toEqual([true, true]);
  });

  it('[F-M12-106] what the lists tell of a dance is stored beside its moves and changes with them (D-224)', async () => {
    const s = await start();
    const admin = await s.admin();
    const id = 'besidemoves';
    const put = (jitter: number, frames: number) =>
      admin({ method: 'PUT', url: `/api/admin/dance/learned/${id}`, payload: { songVideoIds: ['fxdancekar1'], document: encodeLearned({ version: 1, fps: LEARNED_FPS, startSec: 0, frames: Array.from({ length: frames }, () => ({ ...STANCE })), sourceVideoId: id, quality: { jitter, switchesPerMin: 0, unclear: 0, dropped: 0, grouped: 0, cutsPerMin: 0 } }) } });
    const listed = async () => ((await admin({ method: 'GET', url: '/api/admin/dance/learned' })).json() as { learned: Array<{ danceVideoId: string; seconds: number; quality: { jitter: number } }> }).learned.find((one) => one.danceVideoId === id)!;
    await put(5, 60);
    expect(await listed()).toMatchObject({ seconds: 60 / LEARNED_FPS, quality: { jitter: 5 } });
    await put(3, 90);
    expect(await listed()).toMatchObject({ seconds: 90 / LEARNED_FPS, quality: { jitter: 3 } });
    // The list never reads the moves themselves: as large as they are, that made every step of the factory slow.
    const read = vi.spyOn(s.db, 'query');
    await s.ctx.learned.learnedList();
    expect(read.mock.calls.map(([sql]) => sql).filter((sql) => /\bdata\b/.test(sql))).toEqual([]);
  });
});
