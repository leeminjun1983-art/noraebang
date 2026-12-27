import { afterEach, describe, expect, it, vi } from 'vitest';
import { factoryLine, factorySummary, type BoardSources, type FactorySummary } from '@gk/dance-board';
import { createTestServer, type TestServer } from '../support/server';

const KEY = 'status-key-for-tests-0123456789';
const REPORT = 'report-key-for-tests-0123456789';
const servers: TestServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});
const open = async (env: Record<string, string | undefined> = { STATUS_KEY: KEY, REPORT_KEY: REPORT }, now?: () => number) => {
  const server = await createTestServer({ env, app: now ? { now } : {} });
  servers.push(server);
  return server;
};
const URL = '/api/status/factory';
const read = (s: TestServer, key?: string, url = URL) => s.app.inject({ method: 'GET', url, headers: key === undefined ? {} : { authorization: `Bearer ${key}` } });
type Status = FactorySummary & { now: string; countedAt: string };

describe('Factory status read by another site (D-195) [F-M14-16]', () => {
  it('its key opens the status, and nothing else; no other key opens it [F-M14-16]', async () => {
    const s = await open();
    const answer = await read(s, KEY);
    expect(answer.statusCode).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.headers['access-control-allow-origin']).toBeUndefined();
    expect(answer.json()).toMatchObject({ running: false, working: [], songs: { total: 0, waiting: 0, products: 0, review: 0 }, reviewReasons: [] });
    expect((answer.json() as Status).stations.map(({ id, state }) => `${id} ${state}`)).toEqual(['karaoke idle', 'dance idle', 'timing idle', 'scan idle', 'check idle', 'mv idle']);
    for (const wrong of [undefined, '', 'x', `${KEY}x`, REPORT]) expect((await read(s, wrong)).statusCode).toBe(401);
    for (const url of ['/api/report/dance', '/api/admin/map', '/api/admin/running']) expect((await read(s, KEY, url)).statusCode).toBe(401);
    for (const method of ['POST', 'PUT', 'DELETE'] as const) expect((await s.app.inject({ method, url: URL, headers: { authorization: `Bearer ${KEY}` }, payload: {} })).statusCode).toBe(404);
    const stop = await s.app.inject({ method: 'POST', url: '/api/admin/running/stop', headers: { authorization: `Bearer ${KEY}` }, payload: {} });
    expect(stop.statusCode).toBe(401);
  });

  it('without a key, with one too short, or one that opens more, it does not exist [F-M14-16]', async () => {
    for (const env of [{}, { STATUS_KEY: 'short' }, { STATUS_KEY: REPORT, REPORT_KEY: REPORT }]) {
      const s = await open(env);
      expect((await read(s, (env as { STATUS_KEY?: string }).STATUS_KEY ?? '')).statusCode).toBe(404);
    }
  });

  it('says the same as the live board, and who works right now [F-M14-16]', async () => {
    const s = await open();
    const admin = await s.admin();
    // The song and its dance videos, as the search of the tests finds them.
    expect((await admin({ method: 'POST', url: '/api/admin/dance/finds/songs/fxdancekar1/search', payload: {} })).statusCode).toBe(200);
    await admin({ method: 'PUT', url: '/api/admin/running', payload: { id: 'w1', step: 'scan', name: 'Song A' } });
    const status = (await read(s, KEY)).json() as Status;
    expect(status.songs.total).toBe(1);
    expect(status).toMatchObject({ running: true, working: [{ step: 'scan', song: 'Song A' }] });
    expect(status.stations.find((station) => station.id === 'scan')).toMatchObject({ title: '모션 스캔', state: 'running', song: 'Song A' });
    const sources = (await admin({ method: 'GET', url: '/api/admin/map' })).json() as BoardSources;
    expect(status).toMatchObject({ ...factorySummary(factoryLine(sources)!, sources.running!) });
    await admin({ method: 'PUT', url: '/api/admin/running', payload: { id: 'w1', step: null } });
    // At once, although the songs are not counted again yet.
    expect((await read(s, KEY)).json()).toMatchObject({ running: false, countedAt: status.countedAt });
  });

  it('asked again and again, by many at once, it reads the database seldom; a failure is said and tried again [F-M14-16]', async () => {
    let now = Date.parse('2026-12-27T00:00:00Z');
    const s = await open(undefined, () => now);
    const list = vi.spyOn(s.ctx.learnQueue, 'learnAttempts');
    await Promise.all(Array.from({ length: 8 }, () => read(s, KEY)));
    now += 29_000;
    await read(s, KEY);
    expect(list).toHaveBeenCalledTimes(1);
    now += 1_000;
    await read(s, KEY);
    expect(list).toHaveBeenCalledTimes(2);
    // Another song is worked at: counted again sooner, but not at once.
    s.ctx.running.say('w1', { step: 'scan', name: 'B' });
    now += 4_000;
    await read(s, KEY);
    expect(list).toHaveBeenCalledTimes(2);
    now += 1_000;
    await read(s, KEY);
    expect(list).toHaveBeenCalledTimes(3);
    now += 30_000;
    list.mockRejectedValueOnce(new Error('secret detail'));
    const failed = await read(s, KEY);
    expect(failed.statusCode).toBe(503);
    expect(failed.body).not.toContain('secret detail');
    expect((await read(s, KEY)).statusCode).toBe(503);
    now += 5_000;
    expect((await read(s, KEY)).statusCode).toBe(200);
  });
});

describe('The sign-in of a window that works (D-198) [F-M12-87]', () => {
  const HOUR = 3_600_000;
  it('goes on while it works and ends after 12 idle hours [F-M12-87]', async () => {
    let now = Date.parse('2026-12-27T00:00:00Z');
    const s = await open({}, () => now);
    const admin = await s.admin();
    const say = (step: string | null) => admin({ method: 'PUT', url: '/api/admin/running', payload: { id: 'w1', step } });
    const inside = async () => (await admin({ method: 'GET', url: '/api/admin/running' })).statusCode;
    // Not at every sign, only once an hour.
    expect((await say('scan')).headers['set-cookie']).toBeUndefined();
    now += 11 * HOUR;
    // The end of a stretch is no work.
    expect((await say(null)).headers['set-cookie']).toBeUndefined();
    const renewed = String((await say('scan')).headers['set-cookie']);
    expect(renewed).toContain('gk_admin=');
    expect(renewed).toContain('HttpOnly');
    expect(renewed).toContain('SameSite=Strict');
    now += 11 * HOUR;
    expect(await inside()).toBe(200);
    now += 2 * HOUR;
    // Idle for more than 12 hours: over, and work does not bring it back.
    expect((await say('scan')).statusCode).toBe(401);
  });

  it('is over seven days after the password was typed, although it works [F-M12-87]', async () => {
    let now = Date.parse('2026-12-27T00:00:00Z');
    const again = await (await open({}, () => now)).admin();
    const from = now;
    let status = 200;
    for (let hours = 0; hours < 200 && status === 200; hours += 6) {
      now += 6 * HOUR;
      status = (await again({ method: 'PUT', url: '/api/admin/running', payload: { id: 'w2', step: 'scan' } })).statusCode;
    }
    expect(status).toBe(401);
    expect(now - from).toBe(7 * 24 * HOUR);
  });
});
