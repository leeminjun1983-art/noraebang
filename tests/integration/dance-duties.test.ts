import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEARNED_READER } from '@gk/dance-coach';
import { MIGRATIONS } from '../../apps/server/src/db/migrations';
import { asWork } from '../../apps/server/src/services/api-usage';
import { createTestServer, type TestServer } from '../support/server';

const servers: TestServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Two dances of one person, the first one next to be scanned. */
async function open() {
  const clock = { now: Date.parse('2026-12-28T00:00:00Z') };
  const s = await createTestServer({ app: { now: () => clock.now } });
  servers.push(s);
  const song = 'kykaraoke01';
  await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, channel_title, duration_sec, added_at, read_at, mv_looked_at) VALUES ($1, 'Starlit Steps - Neon Comet (KY.10001) / KY KARAOKE', 'KY KARAOKE', 200, now(), now(), now())", [song]);
  const find = (id: string, more: { sound?: string; verdict?: string; solo?: boolean | null; position?: number } = {}) =>
    s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, kind, title, channel_title, duration_sec, fit, sound, verdict, by_program, solo, position) VALUES ($1, $2, 'search', 'dance', $5, 'c', 200, 'fits', $3, $4, true, $6, $7)", [song, id, more.sound ?? 'sure', more.verdict ?? 'use', `Dance of ${id}`, more.solo ?? null, more.position ?? 0]);
  /** The server looks every two minutes. */
  const pass = async (minutes: number, works?: { step: 'dance' | 'scan'; name: string }) => {
    const late: Array<{ step: string; videoId: string }> = [];
    for (let at = 0; at < minutes; at += 2) {
      clock.now += 2 * MINUTE;
      if (works) s.ctx.running.say('w1', works);
      for (const { step, videoId } of await s.ctx.danceDuties.watch()) late.push({ step, videoId });
    }
    return late;
  };
  const errors = async () => (await s.ctx.errorLog.list()).filter((entry) => entry.code === 'DANCE_DUTY_LATE').length;
  const begun = (step: string, videoId: string) => s.ctx.danceDuties.begun(song, step as 'scan', videoId);
  return { s, song, clock, find, pass, errors, begun };
}

describe('every dance song has somebody who takes it on, and a deadline (D-200)', () => {
  it('[F-M12-91] the laptop that began twice with a video and never said how it ended: the song goes on with the next one; switched off, or busy with other songs, it is not late', async () => {
    const { s, song, find, pass, errors, clock, begun } = await open();
    await find('soloscan001', { solo: true });
    await find('soloscan002', { solo: true, position: 1 });
    expect(await pass(2)).toEqual([]);
    expect(await s.ctx.danceDuties.records()).toMatchObject([{ songVideoId: song, who: 'laptop', step: 'scan', videoId: 'soloscan001', ran: 0 }]);
    expect(await begun('scan', 'soloscan001')).toBe(true);
    expect(await begun('scan', 'soloscan002')).toBe(false);
    expect(await begun('scan', 'soloscan001')).toBe(true);
    // Switched off for two days.
    clock.now += 2 * DAY;
    expect(await pass(60)).toEqual([]);
    // Busy with others for two hours.
    expect(await pass(120, { step: 'scan', name: 'Another song' })).toEqual([]);
    // It says that it has nothing to do, and this song still waits.
    await s.db.query("INSERT INTO song_work (song_video_id, status, reason, searched_at, added_at, updated_at) VALUES ($1, 'held', 'no_moves', now(), now(), now())", [song]);
    const late = await pass(12, { step: 'dance', name: '' });
    expect(late).toEqual([{ step: 'scan', videoId: 'soloscan001' }]);
    expect(await errors()).toBe(1);
    expect(await s.ctx.danceDuties.of(song)).toEqual([{ who: 'laptop', step: 'scan', videoId: 'soloscan002' }]);
    expect((await s.ctx.songWork.board()).items[0]).toMatchObject({ status: 'waiting', reason: '' });
    // Two weeks later the program may do better with it.
    clock.now += 15 * DAY;
    expect((await s.ctx.danceDuties.of(song))[0]).toMatchObject({ videoId: 'soloscan001' });
  });

  it('[F-M12-93] a laptop that is on all day and begins with nothing: told once, and no video is lost (28 Dec 2026: five videos of a song were laid aside that nobody had looked at)', async () => {
    const { s, song, find, pass, errors, begun } = await open();
    for (let i = 0; i < 5; i += 1) await find(`unlooked00${i}`, { sound: '', verdict: '', position: i });
    expect(await s.ctx.danceDuties.of(song)).toMatchObject([{ who: 'laptop', step: 'look', videoId: 'unlooked000' }]);
    expect(await pass(24 * 60, { step: 'dance', name: '' })).toEqual([{ step: 'look', videoId: 'unlooked000' }]);
    expect(await errors()).toBe(1);
    expect(await s.ctx.danceDuties.asides()).toEqual([]);
    expect(await s.ctx.danceDuties.of(song)).toMatchObject([{ who: 'laptop', step: 'look', videoId: 'unlooked000' }]);
    // Begun once and broken off: perhaps the network. It is only told again.
    expect(await begun('look', 'unlooked000')).toBe(true);
    expect(await pass(60, { step: 'dance', name: '' })).toHaveLength(1);
    expect(await s.ctx.danceDuties.asides()).toEqual([]);
  });

  it('[F-M12-93] a window opened before the last change of the program is known, and its time does not count', async () => {
    const clock = { now: Date.parse('2026-12-28T00:00:00Z') };
    const s = await createTestServer({ app: { now: () => clock.now }, env: { SOURCE_FINGERPRINT: 'newbuild00000001' } });
    servers.push(s);
    const admin = await s.admin();
    const say = async (build?: string) => {
      await admin({ method: 'PUT', url: '/api/admin/running', payload: { id: 'w1', step: 'dance', name: '', ...(build ? { build } : {}) } });
      return ((await admin({ method: 'GET', url: '/api/admin/running' })).json() as { running: unknown[] }).running;
    };
    expect(await say('newbuild00000001')).toEqual([{ step: 'dance', name: '' }]);
    expect(await say('oldbuild00000001')).toEqual([{ step: 'dance', name: '', old: true }]);
    // Pages of before D-201 do not say it.
    expect(await say()).toEqual([{ step: 'dance', name: '', old: true }]);
    // D-219: a window is told what runs here now, and says that it takes that up by itself.
    const told = await admin({ method: 'PUT', url: '/api/admin/running', payload: { id: 'w1', step: 'dance', name: '', build: 'oldbuild00000001', renews: true } });
    expect(told.json()).toMatchObject({ build: 'newbuild00000001', stop: false });
    expect(((await admin({ method: 'GET', url: '/api/admin/running' })).json() as { running: unknown[] }).running).toEqual([{ step: 'dance', name: '', old: true, renews: true }]);
    expect((await admin({ method: 'POST', url: '/api/admin/running/log', payload: { window: 'w1', event: 'end', why: 'renewed' } })).statusCode).toBe(200);
    await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, channel_title, duration_sec, added_at, read_at) VALUES ('kykaraoke01', 'Starlit Steps - Neon Comet', 'KY KARAOKE', 200, now(), now())");
    await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, kind, title, duration_sec, fit) VALUES ('kykaraoke01', 'unlooked001', 'search', 'dance', 'Dance', 200, 'fits')");
    for (let i = 0; i < 20; i += 1) {
      clock.now += 2 * MINUTE;
      s.ctx.running.say('w1', { step: 'dance', name: '' }, 'w1', 'oldbuild00000001');
      expect(await s.ctx.danceDuties.watch()).toEqual([]);
    }
    expect((await s.ctx.danceDuties.records())[0]).toMatchObject({ step: 'look', ran: 0, idle: 0, begun: 0 });
  });

  it('[F-M12-93] the migration brings back what was laid aside unseen, and leaves what was looked at', async () => {
    const { s, song, find } = await open();
    await find('unlooked001', { sound: '', verdict: '' });
    await find('lookedat001', { sound: '', verdict: '' });
    await s.db.query("UPDATE dance_finds SET look = 'not_solo' WHERE dance_video_id = 'lookedat001'");
    for (const id of ['unlooked001', 'lookedat001']) await s.db.query("INSERT INTO dance_aside (song_video_id, dance_video_id, step, at, until) VALUES ($1, $2, 'look', now(), now() + interval '14 days')", [song, id]);
    await s.db.exec(MIGRATIONS.find((one) => one.id === '053_dance_duties_begun')!.sql);
    expect((await s.db.query<{ id: string }>('SELECT dance_video_id AS id FROM dance_aside')).map((row) => row.id)).toEqual(['lookedat001']);
  });

  it('[F-M12-95] what was searched for in vain with a wrong name is searched for once more; what was found is not (D-206)', async () => {
    const { s, song, find } = await open();
    const again = async () => {
      await s.db.query('UPDATE dance_find_songs SET mv_looked_at = now(), solo_looked_at = now()');
      for (const step of ['find', 'find_mv', 'swap']) await s.db.query("INSERT INTO dance_repairs (song_video_id, step, tried_at, again_at) VALUES ($1, $2, now(), now() + interval '30 days') ON CONFLICT DO NOTHING", [song, step]);
      await s.db.exec(MIGRATIONS.find((one) => one.id === '055_dance_search_again_with_right_names')!.sql);
      const row = (await s.db.query<{ mv: boolean; solo: boolean }>('SELECT mv_looked_at IS NULL AS mv, solo_looked_at IS NULL AS solo FROM dance_find_songs'))[0]!;
      return [row.mv, row.solo, (await s.db.query<{ step: string }>('SELECT step FROM dance_repairs ORDER BY step')).map((one) => one.step).join(' ')];
    };
    expect(await again()).toEqual([true, true, 'swap']);
    await find('founddance1');
    expect(await again()).toEqual([true, false, 'find swap']);
    await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, kind, title, channel_title, duration_sec, fit) VALUES ($1, 'foundvideo1', 'search', 'mv', 'MV', 'c', 200, 'fits')", [song]);
    expect(await again()).toEqual([false, false, 'find find_mv swap']);
  });

  it('[F-M12-96] while songs of the list wait for a search, what a channel uploaded is only searched for at the end of the day; what the operator pasted at once (D-211)', async () => {
    const { s, clock } = await open();
    const inbox = (id: string, source: string) => s.db.query("INSERT INTO dance_inbox (dance_video_id, source, channel_id, title, song_video_id, status, reason, added_at, read_at) VALUES ($1, $2, '', 'Neon Comet - Starlit Steps cover', '', 'no_song', '', $3, $3)", [id, source, new Date(clock.now).toISOString()]);
    const round = async () => {
      await s.ctx.danceInbox.round();
      return (await s.db.query<{ id: string }>("SELECT dance_video_id AS id FROM dance_inbox WHERE song_searched_at IS NOT NULL ORDER BY 1")).map((row) => row.id);
    };
    // The round the server makes when it starts is over.
    await round();
    await inbox('fromchannel', 'channel');
    await inbox('pastedvideo', 'link');
    expect(await s.ctx.danceRepair.pending()).toBe(true);
    expect(await round()).toEqual(['pastedvideo']);
    // The provider's day ends at 17:00 in Korea (winter): from 15:00 on what is left is used up.
    clock.now = Date.parse('2026-12-28T05:59:00Z');
    expect(await round()).toEqual(['pastedvideo']);
    clock.now = Date.parse('2026-12-28T06:01:00Z');
    expect(await round()).toEqual(['fromchannel', 'pastedvideo']);
    // Nothing waits: any time of the day.
    clock.now = Date.parse('2026-12-28T10:00:00Z');
    await inbox('fromchanne2', 'channel');
    await s.db.query('UPDATE dance_find_songs SET hidden = true');
    expect(await s.ctx.danceRepair.pending()).toBe(false);
    expect(await round()).toEqual(['fromchanne2', 'fromchannel', 'pastedvideo']);
  });

  it('[F-M12-84] searches are left for the music videos of dances that will be finished later in the day; what is over goes to the other songs in its last hours (D-243)', async () => {
    const { s, song, clock, find } = await open();
    await s.ctx.settings.set('search.rules', { ...(await s.ctx.settings.get('search.rules')), dailyUnitBudget: 9000 }, 'test');
    const spend = async (work: string, searches: number) => {
      for (let i = 0; i < searches; i += 1) await asWork(work, () => s.ctx.apiUsage.record('fixture', 'search.list', 100, true));
    };
    // One song whose karaoke video is to be changed, and a day on which 24 dances were finished.
    await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, channel_title, duration_sec, added_at, read_at) VALUES ('otherkara01', '[멜로디제거] Paper Lantern - Moon Parade 노래방', 'Another Karaoke', 200, now(), now())");
    await s.db.query('UPDATE dance_find_songs SET hidden = true WHERE song_video_id = $1', [song]);
    clock.now = Date.parse('2026-12-28T07:59:00Z');
    await spend('dance_find_mv', 24);
    // 17:05 in Korea: a new day of the provider, nothing is finished yet.
    clock.now = Date.parse('2026-12-28T08:05:00Z');
    vi.spyOn(s.ctx.danceFinds, 'swap').mockResolvedValue('busy');
    const state = async () => {
      await s.db.query('DELETE FROM dance_repairs');
      await s.ctx.danceRepair.step();
      return (await s.ctx.danceRepair.states())['otherkara01'];
    };
    expect(await state()).toBe('queued');
    // 60 are the program's; one dance an hour is finished: about 22 are left for these.
    await spend('dance_swap', 36);
    expect(await state()).toBe('queued');
    await spend('dance_swap', 3);
    expect(await state()).toBe('no_searches');
    // A dance is finished in the evening: its music video is looked for, though the others wait.
    clock.now = Date.parse('2026-12-28T12:00:00Z');
    await s.db.query('UPDATE dance_find_songs SET hidden = false, mv_looked_at = NULL WHERE song_video_id = $1', [song]);
    await find('scanned0001', { solo: true });
    await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage) VALUES ('scanned0001', '', '{}', 100, 1)");
    await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, offset_sec, timing_confirmed) VALUES ('scanned0001', $1, 2, true)", [song]);
    const looked = vi.spyOn(s.ctx.danceFinds, 'findMusicVideo');
    expect(await s.ctx.danceRepair.step()).toMatchObject({ songVideoId: song, step: 'find_mv' });
    expect(looked).toHaveBeenCalledTimes(1);
    // From 15:00 in Korea on, what is over is for all.
    clock.now = Date.parse('2026-12-29T06:01:00Z');
    expect(await state()).toBe('queued');
  });

  it('[F-M12-91] the laptop says when it tried in vain: the next video at once; what has changed meanwhile is left alone', async () => {
    const { s, song, find } = await open();
    const admin = await s.admin();
    await find('soloscan001', { solo: true });
    const url = '/api/admin/dance/duties/tried';
    const tried = async (step: string, videoId: string) => (await admin({ method: 'POST', url, payload: { songVideoId: song, step, videoId } })).json() as { aside: boolean };
    expect([401, 403]).toContain((await s.app.inject({ method: 'POST', url, payload: {} })).statusCode);
    expect(await tried('time', 'soloscan001')).toEqual({ aside: false });
    expect(await tried('scan', 'soloscan001')).toEqual({ aside: true });
    // Nothing is left on the laptop: the server looks for another one.
    expect(await s.ctx.danceDuties.of(song)).toEqual([{ who: 'server', step: 'dance', videoId: '' }]);
    expect(await s.ctx.danceDuties.asides()).toMatchObject([{ songVideoId: song, danceVideoId: 'soloscan001', step: 'scan' }]);
    expect(Object.keys(await s.ctx.danceRepair.states())).toEqual([song]);
  });

  it('[F-M12-91] a scanned dance that is not finished in half an hour, and a search that takes a week, are told; the song put off by the operator is not', async () => {
    const { s, song, find, pass, errors, clock } = await open();
    const late: unknown[] = await pass(2);
    expect(await s.ctx.danceDuties.records()).toMatchObject([{ who: 'server', step: 'dance', videoId: '' }]);
    clock.now += 8 * DAY;
    late.push(...(await pass(4)));
    expect(late).toEqual([{ step: 'dance', videoId: '' }]);
    await find('scanned0001', { solo: true });
    await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage) VALUES ('scanned0001', '', $1, 100, 1)", [JSON.stringify({ quality: { jitter: 2, switchesPerMin: 0, unclear: 0, dropped: 0, grouped: 0, cutsPerMin: 0 } })]);
    await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, auto) VALUES ('scanned0001', $1, true)", [song]);
    await pass(2);
    expect(await s.ctx.danceDuties.records()).toMatchObject([{ who: 'server', step: 'finish', videoId: 'scanned0001' }]);
    expect(await pass(40)).toEqual([{ step: 'finish', videoId: 'scanned0001' }]);
    expect(await errors()).toBe(2);
    await s.db.query("INSERT INTO song_work (song_video_id, status, reason, added_at, updated_at) VALUES ($1, 'held', 'operator', now(), now())", [song]);
    clock.now += 30 * DAY;
    expect(await pass(4)).toEqual([]);
    expect(await s.ctx.danceDuties.records()).toMatchObject([{ who: 'person', step: 'put_off' }]);
  });

  it('[F-M12-89] a dance scanned for another karaoke video of the song is finished here too; one taken off the motion review is not, and another is searched for', async () => {
    const { s, song, find } = await open();
    await find('scanned0001', { solo: null });
    await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage) VALUES ('scanned0001', '', $1, 100, 1)", [JSON.stringify({ quality: { jitter: 2, switchesPerMin: 0, unclear: 0, dropped: 0, grouped: 0, cutsPerMin: 0 } })]);
    await s.db.query("UPDATE dance_finds SET solo = false WHERE dance_video_id = 'scanned0001'");
    expect(await s.ctx.danceDuties.of(song)).toEqual([{ who: 'server', step: 'solo', videoId: '' }]);
    expect(await s.ctx.danceRepair.finishScanned()).toEqual([]);
    await s.db.query("UPDATE dance_finds SET solo = true WHERE dance_video_id = 'scanned0001'");
    expect((await s.ctx.danceDuties.of(song))[0]).toMatchObject({ who: 'server', step: 'finish' });
    expect(await s.db.query('SELECT 1 FROM learned_song_links')).toHaveLength(0);
    // What the server then checks before it gives it to visitors agrees (the moves are not kept in this test).
    expect(await s.ctx.learned.finishByItself('scanned0001', song)).toBe('score');
    expect(await s.db.query('SELECT 1 FROM learned_song_links')).toHaveLength(1);
  });

  it('[F-M12-98] a dance visitors have, scanned an earlier way, waits for the laptop without being late; no better, it is left alone for two weeks and visitors keep it (D-214)', async () => {
    const { s, song, clock, find, pass, errors, begun } = await open();
    const quality = { jitter: 2, switchesPerMin: 0, unclear: 0, dropped: 0, grouped: 0, cutsPerMin: 0 };
    await find('scanned0001', { solo: true });
    await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage) VALUES ('scanned0001', '', $1, 100, 1)", [JSON.stringify({ quality })]);
    await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, auto, offset_sec, timing_confirmed) VALUES ('scanned0001', $1, true, 0, true)", [song]);
    expect(await s.ctx.danceDuties.of(song)).toEqual([{ who: 'laptop', step: 'renew', videoId: 'scanned0001' }]);
    // The laptop is on for a day with other songs, or with none: this one can wait.
    expect(await pass(12 * 60, { step: 'scan', name: 'Another song' })).toEqual([]);
    expect(await pass(12 * 60, { step: 'dance', name: '' })).toEqual([]);
    expect(await errors()).toBe(0);
    expect(await begun('renew', 'scanned0001')).toBe(true);
    const admin = await s.admin();
    expect((await admin({ method: 'POST', url: '/api/admin/dance/duties/tried', payload: { songVideoId: song, step: 'renew', videoId: 'scanned0001' } })).json()).toEqual({ aside: true });
    expect(await s.ctx.danceDuties.of(song)).toEqual([]);
    expect(await s.db.query('SELECT 1 FROM learned_song_links WHERE timing_confirmed')).toHaveLength(1);
    clock.now += 15 * DAY;
    expect(await s.ctx.danceDuties.of(song)).toMatchObject([{ step: 'renew' }]);
    // Scanned the newest way: nothing is left to do.
    await s.db.query('UPDATE learned_choreography SET data = $1', [JSON.stringify({ quality: { ...quality, reader: LEARNED_READER } })]);
    expect(await s.ctx.danceDuties.of(song)).toEqual([]);
  });

  it('[F-M12-103] the migration has the dance that lost its score scanned again, and the best ones wait a day (D-220)', async () => {
    const { s, song, clock, find } = await open();
    const quality = { jitter: 7, switchesPerMin: 0, unclear: 0.1, dropped: 0, grouped: 0, cutsPerMin: 0, reader: LEARNED_READER };
    const store = async (id: string, on: string, of: object) => {
      await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage, learned_at) VALUES ($1, '', $2, 100, 1, '2026-12-28T20:47:04Z')", [id, JSON.stringify({ quality: of })]);
      await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, auto, offset_sec, timing_confirmed) VALUES ($1, $2, true, 0, true)", [id, on]);
    };
    await find('5PJoIfhdipw', { solo: true });
    await store('5PJoIfhdipw', song, quality);
    await store('Smwnb_iQCUI', 'kykaraoke02', { ...quality, reader: 3 });
    expect(await s.ctx.danceDuties.of(song)).toEqual([]);
    clock.now += MINUTE;
    await s.db.exec(MIGRATIONS.find((one) => one.id === '060_dance_scanned_worse_is_scanned_again')!.sql);
    expect(await s.ctx.danceDuties.of(song)).toEqual([{ who: 'laptop', step: 'renew', videoId: '5PJoIfhdipw' }]);
    expect((await s.db.query<{ id: string; days: number }>("SELECT dance_video_id AS id, extract(day FROM until - at)::int AS days FROM dance_aside"))).toEqual([{ id: 'Smwnb_iQCUI', days: 1 }]);
  });

  it('[F-M12-119] the migration takes back what was given to visitors unchecked: a start nobody confirmed is heard again, a group nobody watched is scanned again (D-237)', async () => {
    const { s, song, find } = await open();
    const quality = { jitter: 3, switchesPerMin: 0, unclear: 0.1, dropped: 0, grouped: 0, cutsPerMin: 0, reader: LEARNED_READER };
    const store = async (id: string, link: { offset: number; review?: string; at?: string | null }, of: object = {}) => {
      await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage, learned_at) VALUES ($1, '', $2, 100, 1, '2026-12-24T15:55:00Z')", [id, JSON.stringify({ quality: { ...quality, ...of } })]);
      await s.db.query('INSERT INTO learned_song_links (dance_video_id, song_video_id, auto, offset_sec, timing_confirmed, review, review_at) VALUES ($1, $2, false, $3, true, $4, $5)', [id, song, link.offset, link.review ?? '', link.at ?? null]);
    };
    await find('earlydance1', { solo: true, sound: 'guess', verdict: '' });
    await s.db.query("UPDATE dance_finds SET offset_sec = -0.85, by_program = false WHERE dance_video_id = 'earlydance1'");
    await store('earlydance1', { offset: 14.8 });
    await find('persondance', { solo: true });
    await store('persondance', { offset: 2, at: '2026-12-28T00:00:00Z' });
    await find('groupdance1', { solo: true });
    await store('groupdance1', { offset: 0, review: 'wait', at: '2026-12-29T00:00:00Z' }, { crowd: 2 });
    await find('watchedgrp1', { solo: true });
    await store('watchedgrp1', { offset: 0, review: 'wait', at: '2026-12-29T00:00:00Z' }, { crowd: 2, mixed: 0 });
    await s.db.exec(MIGRATIONS.find((one) => one.id === '066_finished_means_checked')!.sql);
    expect(await s.db.query('SELECT dance_video_id AS id, offset_sec::float AS start, timing_confirmed AS shown, review FROM learned_song_links ORDER BY 1')).toEqual([
      { id: 'earlydance1', start: expect.closeTo(-0.85, 2), shown: true, review: 'wait' },
      { id: 'groupdance1', start: 0, shown: false, review: 'wait' },
      { id: 'persondance', start: 2, shown: true, review: '' },
      { id: 'watchedgrp1', start: 0, shown: true, review: 'wait' },
    ]);
    expect(await s.db.query("SELECT verdict, by_program, sound, heard_whole FROM dance_finds WHERE dance_video_id = 'earlydance1'")).toEqual([{ verdict: 'use', by_program: true, sound: 'guess', heard_whole: false }]);
    expect(await s.ctx.danceDuties.of(song)).toContainEqual({ who: 'laptop', step: 'hear', videoId: 'earlydance1' });
  });

  it('[F-M12-119] a dance the program took off as another arrangement comes back, to visitors when the song has no other (D-239)', async () => {
    const { s, song, find } = await open();
    const quality = { jitter: 3, switchesPerMin: 0, unclear: 0.1, dropped: 0, grouped: 0, cutsPerMin: 0, reader: LEARNED_READER };
    for (const id of ['droppedone1', 'operatorno1']) {
      await find(id, { solo: true, sound: 'drift', verdict: 'drop' });
      await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage, learned_at) VALUES ($1, '', $2, 100, 1, now())", [id, JSON.stringify({ quality })]);
      await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, auto, offset_sec, timing_confirmed, review, review_at) VALUES ($1, $2, false, 0, false, 'wait', now())", [id, song]);
    }
    await s.db.query("UPDATE dance_finds SET note = '노래와 편곡이 달라 프로그램이 뺌' WHERE dance_video_id = 'droppedone1'");
    await s.db.exec(MIGRATIONS.find((one) => one.id === '068_dances_taken_off_by_mistake')!.sql);
    expect(await s.db.query('SELECT f.dance_video_id AS id, f.verdict, l.timing_confirmed AS shown FROM dance_finds f JOIN learned_song_links l USING (song_video_id, dance_video_id) ORDER BY 1')).toEqual([
      { id: 'droppedone1', verdict: 'use', shown: true },
      { id: 'operatorno1', verdict: 'drop', shown: false },
    ]);
    expect(await s.ctx.danceDuties.of(song)).toContainEqual({ who: 'laptop', step: 'hear', videoId: 'droppedone1' });
  });

  it('[F-M12-119] ELEVEN and La Vie en Rose are given the dances that are right (D-237)', async () => {
    const { s } = await open();
    const put = async (songId: string, id: string, solo: boolean, shown: boolean) => {
      await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, channel_title, duration_sec, added_at, read_at, mv_looked_at) VALUES ($1, 'Some Steps - Neon Comet (KY.10002) / KY KARAOKE', 'KY KARAOKE', 180, now(), now(), now()) ON CONFLICT DO NOTHING", [songId]);
      await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, kind, title, channel_title, duration_sec, fit, sound, verdict, by_program, solo, heard_whole) VALUES ($1, $2, 'search', 'dance', $4, $4, 190, 'fits', 'sure', 'use', true, $3, true)", [songId, id, solo, `Dance of ${id}`]);
      await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage, learned_at) VALUES ($1, '', $2, 100, 1, now() - interval '1 day')", [id, JSON.stringify({ quality: { jitter: shown ? 3 : 7, switchesPerMin: 0, unclear: 0.1, dropped: 0, grouped: 0, cutsPerMin: 0, reader: LEARNED_READER, ...(id === 'z-9ElV0_g1Y' ? { crowd: 2 } : {}) } })]);
      await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, auto, offset_sec, timing_confirmed, review, review_at) VALUES ($1, $2, false, 0, $3, 'wait', now())", [id, songId, shown]);
    };
    await put('ly-Ob4q53DI', 'mcmbvd4fHXg', true, true);
    await put('ly-Ob4q53DI', 'CLetzk-BCGc', false, false);
    await put('AzvulNBaqDs', 'z-9ElV0_g1Y', true, true);
    await put('AzvulNBaqDs', 'jKW45gG_pBQ', true, false);
    await s.db.query(`UPDATE dance_finds SET look = CASE WHEN dance_video_id = 'z-9ElV0_g1Y' THEN 'not_solo' ELSE '' END, checks = CASE WHEN dance_video_id = 'z-9ElV0_g1Y' THEN '{"pictures":4,"one":0,"many":1,"none":0,"dancers":2,"body":1,"height":0.4,"light":125,"contrast":69,"front":0.75,"diagonal":0.25,"side":0,"covered":0,"cutsPerMin":0,"seconds":9}'::jsonb ELSE '{"pictures":36,"one":1,"many":0,"none":0,"dancers":1,"moving":true,"body":1,"height":0.6,"light":125,"contrast":69,"front":0.9,"diagonal":0.1,"side":0,"covered":0,"cutsPerMin":0,"seconds":12}'::jsonb END WHERE song_video_id IN ('AzvulNBaqDs', 'ly-Ob4q53DI')`);
    await s.db.exec(MIGRATIONS.find((one) => one.id === '066_finished_means_checked')!.sql);
    expect((await s.ctx.danceDuties.of('ly-Ob4q53DI'))[0]).toEqual({ who: 'server', step: 'finish', videoId: 'CLetzk-BCGc' });
    expect((await s.ctx.danceDuties.of('AzvulNBaqDs'))[0]).toEqual({ who: 'laptop', step: 'scan', videoId: 'jKW45gG_pBQ' });
  });

  it('[F-M12-92] searches go first to the songs nearest to a whole set; one without a sign of a dance comes last, and is not searched for in other words', async () => {
    const { s, song } = await open();
    const list = (id: string, title: string) => s.db.query("INSERT INTO dance_find_songs (song_video_id, title, channel_title, duration_sec, added_at, read_at) VALUES ($1, $2, 'KY KARAOKE', 200, now(), now())", [id, title]);
    await list('nodancing01', 'No Such Song - No Such Singer (KY.10002) / KY KARAOKE');
    await list('hasashort01', 'Other Song - No Such Singer (KY.10003) / KY KARAOKE');
    await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, kind, title, duration_sec, fit) VALUES ('hasashort01', 'shortdance1', 'search', 'dance', 'dance cover', 60, 'short')");
    await s.db.query('UPDATE dance_find_songs SET hidden = true WHERE song_video_id = $1', [song]);
    const steps: Array<string | undefined> = [];
    for (let i = 0; i < 4; i += 1) {
      const step = await s.ctx.danceRepair.step();
      steps.push(step ? `${step.songVideoId} ${step.step}` : undefined);
    }
    expect(steps).toEqual(['hasashort01 find', 'hasashort01 find_words', 'nodancing01 find', undefined]);
    expect(await s.ctx.danceRepair.states()).toEqual({ hasashort01: 'given_up', nodancing01: 'given_up' });
    expect((await s.ctx.danceRepair.tries()).map((one) => `${one.songVideoId} ${one.step}`).sort()).toEqual([...steps.slice(0, 3)].sort());
  });

  it('[F-M12-94] every real song is followed to its end once a day; what would get stuck is in the error log', async () => {
    const { s, song, find, clock } = await open();
    await find('unlooked001', { sound: '', verdict: '' });
    expect(await s.ctx.factoryCheck.runIfDue()).toMatchObject({ day: '2026-12-28', songs: 1, wrong: [] });
    expect(await s.ctx.factoryCheck.runIfDue()).toBeNull();
    const told = async () => (await s.ctx.errorLog.list()).filter((entry) => entry.code === 'FACTORY_CHECK_WRONG').length;
    expect(await told()).toBe(0);
    await s.db.query("INSERT INTO dance_aside (song_video_id, dance_video_id, step, at, until) VALUES ($1, 'unlooked001', 'look', $2, $3)", [song, new Date(clock.now).toISOString(), new Date(clock.now + 14 * DAY).toISOString()]);
    // Midnight in Korea is 15:00 UTC.
    clock.now += 16 * 60 * MINUTE;
    const next = await s.ctx.factoryCheck.runIfDue();
    expect(next?.day).toBe('2026-12-29');
    expect(next?.wrong).toEqual([expect.stringContaining('unlooked001')]);
    expect(await told()).toBe(1);
    expect(await s.ctx.factoryCheck.list()).toHaveLength(2);
  });

  it('[F-M12-94] the searches are counted for the work that spent them: visitors, the operator, the server', async () => {
    const { s } = await open();
    const admin = await s.admin();
    expect((await s.app.inject({ method: 'GET', url: '/api/search?q=starlit' })).statusCode).toBe(200);
    await s.ctx.danceRepair.step();
    // The repair only looked videos up here; a search under a name is counted as one.
    await asWork('dance_find_mv', () => s.ctx.search.direct(100, (provider) => provider.search({ query: 'counted for its work', regionCode: 'KR', maxResults: 5 })));
    const { rows, works } = (await admin({ method: 'GET', url: '/api/admin/usage' })).json() as { rows: Array<{ endpoint: string; calls: number; units: number }>; works: Array<{ work: string; searches: number; lookups: number }> };
    expect(works.find((one) => one.work === 'visitor')?.searches).toBeGreaterThan(0);
    expect(works.find((one) => one.work === 'dance_find')?.lookups).toBeGreaterThan(0);
    expect(works.find((one) => one.work === 'dance_find_mv')).toMatchObject({ searches: 1, lookups: 1 });
    // Nothing is left out, and searches are kept apart from look-ups (D-202).
    const sum = (list: number[]) => list.reduce((total, one) => total + one, 0);
    const search = (endpoint: string) => endpoint.startsWith('search.list');
    expect(sum(works.map((one) => one.searches))).toBe(sum(rows.filter((row) => search(row.endpoint)).map((row) => row.calls)));
    expect(sum(works.map((one) => one.lookups))).toBe(sum(rows.filter((row) => !search(row.endpoint)).map((row) => row.units)));
  });

  it('[F-M12-119] the workout before a mirror is no longer the dance of 뱅뱅뱅; one that a person said is right would stay (D-238)', async () => {
    const { s } = await open();
    const song = 'E3G_UpkVEDw';
    await s.db.query("INSERT INTO dance_find_songs (song_video_id, title, added_at) VALUES ($1, 'song', now())", [song]);
    await s.db.query("INSERT INTO dance_finds (song_video_id, dance_video_id, source, kind, title, channel_title, fit, sound, verdict, by_program, solo) VALUES ($1, 'u7qMTX2gj1E', 'search', 'dance', 'd', 'c', 'fits', 'sure', 'use', true, true)", [song]);
    await s.db.query("INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage, learned_at) VALUES ('u7qMTX2gj1E', '', '{}', 100, 1, now())");
    await s.db.query("INSERT INTO learned_song_links (dance_video_id, song_video_id, auto, offset_sec, timing_confirmed, review, review_at) VALUES ('u7qMTX2gj1E', $1, false, -1, true, 'wait', now())", [song]);
    await s.db.exec(MIGRATIONS.find((one) => one.id === '067_mirror_is_no_dance')!.sql);
    expect((await s.db.query<{ on: boolean }>('SELECT timing_confirmed AS on FROM learned_song_links WHERE song_video_id = $1', [song]))[0]!.on).toBe(false);
    expect((await s.db.query<{ verdict: string }>('SELECT verdict FROM dance_finds WHERE song_video_id = $1', [song]))[0]!.verdict).toBe('drop');
  });
});
