import { request as httpRequest } from 'node:http';
import { ROOM_ERRORS, ROOM_LIMITS, byeCloseCode } from '@gk/rooms';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { RoomCredentials } from '../../apps/server/src/services/rooms';
import { RoomClient, addSong, createRoom, joinAs, joinRoom, listen, openRoom, order, song } from '../support/rooms';
import { createTestServer, type TestServer, type TestServerOptions } from '../support/server';

let servers: TestServer[] = [];
let clients: RoomClient[] = [];

afterEach(async () => {
  for (const client of clients) client.drop();
  clients = [];
  for (const server of servers.reverse()) await server.close();
  servers = [];
});

interface Started {
  server: TestServer;
  ws: string;
  http: string;
}

/**
 * Rooms do not know about each other, so most tests share one server (starting one takes about a
 * second). A test that changes settings, the clock or the limits, counts all rooms, or stops the
 * server passes options (`{}` for the defaults) and gets a server of its own.
 */
let shared: Started | null = null;

async function start(options?: TestServerOptions): Promise<Started> {
  if (!options) {
    if (!shared) {
      const server = await createTestServer({ env: { ROOM_RATE_LIMIT_PER_MINUTE: '100000' }, app: { rooms: { badAttemptLimit: 100_000 } } });
      shared = { server, ...(await listen(server)) };
    }
    return shared;
  }
  const server = await createTestServer(options);
  servers.push(server);
  return { server, ...(await listen(server)) };
}

afterAll(async () => {
  await shared?.server.close();
  shared = null;
});

async function connect(ws: string, credentials: RoomCredentials): Promise<RoomClient> {
  const client = await RoomClient.connect(ws, credentials);
  clients.push(client);
  return client;
}

async function open(ws: string, headers?: Record<string, string>): Promise<RoomClient> {
  const client = await RoomClient.open(ws, { headers });
  clients.push(client);
  return client;
}

/** A room with its TV connected and two guests on their phones. */
async function party(options?: TestServerOptions) {
  const started = await start(options);
  const room = await openRoom(started.server);
  const tv = await connect(started.ws, room);
  const minaKey = await joinAs(started.server, room, 'Mina');
  const kenKey = await joinAs(started.server, room, 'Ken');
  const mina = await connect(started.ws, minaKey);
  const ken = await connect(started.ws, kenKey);
  return { ...started, room, tv, mina, ken, minaKey, kenKey };
}

const setSetting = async (server: TestServer, key: string, value: unknown) => {
  const admin = await server.admin();
  const response = await admin({ method: 'PUT', url: `/api/admin/settings/${key}`, payload: { value } });
  expect(response.statusCode, response.body).toBe(200);
};

const roomRow = async (server: TestServer, id: string) =>
  (await server.db.query<{ code: string; join_token: string; host_token_hash: string; state: { rev: number; members: { name: string; keyHash: string }[] }; rev: number }>('SELECT * FROM rooms WHERE id = $1', [id]))[0];

describe('M08 opening and joining a room [F-M08-01]', () => {
  it('opens a room: the opener is the host and gets a code, a QR token and the only copy of the host token', async () => {
    const { server } = await start();
    const created = await createRoom(server, { name: '  Living room TV ' });
    expect(created.status).toBe(201);
    const room = created.body;
    expect(room).toMatchObject({ role: 'host', device: 'screen', name: 'Living room TV' });
    expect(room.roomId).toMatch(/^r_[0-9a-f]{16}$/);
    expect(room.memberId).toMatch(/^m_[0-9a-f]{12}$/);
    expect(room.invite.code).toMatch(/^\d{8}$/);
    for (const secret of [room.invite.token, room.hostToken, room.memberKey]) expect(secret).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(new Set([room.invite.token, room.hostToken, room.memberKey]).size).toBe(3);

    // The host token and the member key are stored as hashes only [F-M07-06].
    const stored = JSON.stringify(await roomRow(server, room.roomId));
    expect(stored).not.toContain(room.hostToken);
    expect(stored).not.toContain(room.memberKey);
    expect(stored).toContain(room.invite.code);
  });

  it('joins by code (typed any way), by QR token and by host link; names are kept apart', async () => {
    const { server, ws } = await start();
    const room = await openRoom(server);
    const typed = await joinRoom(server, { code: ` ${room.invite.code.slice(0, 4)}-${room.invite.code.slice(4)} `, name: 'Mina' });
    expect(typed.status).toBe(200);
    expect(typed.body).toMatchObject({ roomId: room.roomId, role: 'guest', device: 'remote', name: 'Mina' });

    const fullWidth = [...room.invite.code].map((digit) => String.fromCodePoint(0xff10 + Number(digit))).join('');
    const second = await joinRoom(server, { code: fullWidth, name: 'mina' });
    expect(second.body).toMatchObject({ role: 'guest', name: 'mina 2' });

    const scanned = await joinRoom(server, { token: room.invite.token, name: 'Ken' });
    expect(scanned.body).toMatchObject({ roomId: room.roomId, role: 'guest', name: 'Ken' });

    const hostPhone = await joinRoom(server, { hostToken: room.hostToken, name: 'Host phone' });
    expect(hostPhone.body).toMatchObject({ roomId: room.roomId, role: 'host', device: 'remote' });

    const tv = await connect(ws, room);
    expect(tv.state!.members.map((member) => [member.no, member.name, member.role, member.device, member.online])).toEqual([
      [1, 'TV', 'host', 'screen', true],
      [2, 'Mina', 'guest', 'remote', false],
      [3, 'mina 2', 'guest', 'remote', false],
      [4, 'Ken', 'guest', 'remote', false],
      [5, 'Host phone', 'host', 'remote', false],
    ]);
  });

  it('brings the opener’s songs into the room; the song on screen keeps its id', async () => {
    const { server, ws } = await start();
    const queue = {
      current: { id: 'q7', video: song(1), addedBy: { id: 'local', name: '' }, addedAt: 1 },
      items: [{ id: 'q9', video: song(2), addedBy: { id: 'local', name: '' }, addedAt: 2 }, { id: 'q9', video: song(3) }, { video: { videoId: 'bad' } }],
      nextSeq: 10,
    };
    const room = await openRoom(server, { name: 'Sora', queue });
    const host = await connect(ws, room);
    expect(host.state!.queue.current).toMatchObject({ id: 'q7', addedBy: { id: room.memberId, name: 'Sora' } });
    expect(host.state!.queue.items.map((item) => [item.id, item.addedBy.name])).toEqual([['q9', 'Sora']]);
    expect(host.state!.queue.nextSeq).toBe(10);
    // An unreadable queue just starts empty.
    const empty = await connect(ws, await openRoom(server, { queue: 'nonsense' }));
    expect(empty.state!.queue).toMatchObject({ current: null, items: [], phase: 'idle' });
  });

  it('answers a wrong code, a wrong link and a malformed request without giving anything away [F-M08-07]', async () => {
    const { server } = await start({});
    const room = await openRoom(server);
    const wrong = room.invite.code === '00000000' ? '00000001' : '00000000';
    for (const body of [{ code: wrong }, { code: '1234' }, { code: 'abcdefgh' }, { token: 'A'.repeat(22) }, { hostToken: 'B'.repeat(22) }, { hostToken: room.invite.token }, { token: room.hostToken }]) {
      const refused = await joinRoom(server, { ...body, name: 'Eve' });
      expect(refused.status, JSON.stringify(body)).toBe(404);
      expect(refused.body.error?.code).toBe(ROOM_ERRORS.ROOM_NOT_FOUND);
    }
    for (const body of [{ name: 'Eve' }, { code: room.invite.code, token: room.invite.token, name: 'Eve' }, { token: 'short', name: 'Eve' }, { code: room.invite.code }, { code: room.invite.code, name: 'x'.repeat(500) }]) {
      const refused = await joinRoom(server, body);
      expect(refused.status, JSON.stringify(body)).toBe(400);
      expect(refused.body.error?.code).toBe('VALIDATION_FAILED');
    }
    const unnamed = await joinRoom(server, { code: room.invite.code, name: ' ​ ' });
    expect([unnamed.status, unnamed.body.error?.code]).toEqual([400, ROOM_ERRORS.ROOM_INVALID_NAME]);
    // A guest cannot make itself the screen of the room.
    const screen = await joinRoom(server, { code: room.invite.code, name: 'Eve', device: 'screen' });
    expect([screen.status, screen.body.error?.code]).toEqual([403, ROOM_ERRORS.ROOM_FORBIDDEN]);
    expect((await roomRow(server, room.roomId))!.state.members.map((member) => member.name)).toEqual(['TV']);
  });

  it('makes an address wait after too many wrong codes, even with the right code [F-M08-07][F-M18-05]', async () => {
    let now = 1_700_000_000_000;
    const { server } = await start({ app: { now: () => now, rooms: { badAttemptLimit: 3, badAttemptWindowMs: 60_000, maintenanceIntervalMs: 0 } } });
    const room = await openRoom(server);
    const wrong = room.invite.code === '11111111' ? '22222222' : '11111111';
    for (let attempt = 0; attempt < 3; attempt += 1) expect((await joinRoom(server, { code: wrong, name: 'Eve' })).status).toBe(404);
    const blocked = await joinRoom(server, { code: room.invite.code, name: 'Eve' });
    expect([blocked.status, blocked.body.error?.code]).toEqual([429, ROOM_ERRORS.ROOM_TOO_MANY_ATTEMPTS]);
    now += 61_000;
    expect((await joinRoom(server, { code: room.invite.code, name: 'Eve' })).status).toBe(200);
  });

  it('takes the number of wrong codes an address may try from the operator setting [F-M08-07][F-M18-05]', async () => {
    const { server } = await start({ env: { ROOM_WRONG_CODE_LIMIT: '2' } });
    const room = await openRoom(server);
    const wrong = room.invite.code === '11111111' ? '22222222' : '11111111';
    for (let attempt = 0; attempt < 2; attempt += 1) expect((await joinRoom(server, { code: wrong, name: 'Eve' })).status).toBe(404);
    const blocked = await joinRoom(server, { code: room.invite.code, name: 'Eve' });
    expect([blocked.status, blocked.body.error?.code]).toEqual([429, ROOM_ERRORS.ROOM_TOO_MANY_ATTEMPTS]);
    await expect(createTestServer({ env: { ROOM_WRONG_CODE_LIMIT: '0' } })).rejects.toThrow(/ROOM_WRONG_CODE_LIMIT/);
  });

  it('limits how many rooms one address opens per minute, and how many rooms the server keeps [F-M18-05]', async () => {
    const { server } = await start({ env: { ROOM_RATE_LIMIT_PER_MINUTE: '2' } });
    expect((await createRoom(server)).status).toBe(201);
    expect((await createRoom(server)).status).toBe(201);
    const third = await createRoom(server);
    expect([third.status, third.body.error?.code]).toEqual([429, 'RATE_LIMITED']);

    const small = await start({});
    await setSetting(small.server, 'rooms.config', { maxRooms: 1 });
    expect((await createRoom(small.server)).status).toBe(201);
    const full = await createRoom(small.server);
    expect([full.status, full.body.error?.code]).toEqual([503, ROOM_ERRORS.ROOM_LIMIT_REACHED]);
  });

  it('refuses pages of other sites, and everything while the operator has rooms switched off', async () => {
    const { server, ws } = await start({});
    const foreign = await createRoom(server, {}, { origin: 'https://evil.example' });
    expect([foreign.status, foreign.body.error?.code]).toEqual([403, 'FORBIDDEN']);
    const room = await openRoom(server);
    expect((await joinRoom(server, { code: room.invite.code, name: 'Eve' }, { origin: 'https://evil.example' })).status).toBe(403);

    const admin = await server.admin();
    const features = (await admin({ method: 'GET', url: '/api/admin/settings/features' })).json() as { value: Record<string, boolean> };
    await setSetting(server, 'features', { ...features.value, rooms: false });
    const off = await createRoom(server);
    expect([off.status, off.body.error?.code]).toEqual([403, 'FEATURE_DISABLED']);
    expect((await joinRoom(server, { code: room.invite.code, name: 'Mina' })).body.error?.code).toBe('FEATURE_DISABLED');
    const refused = await open(ws);
    refused.hello(room);
    expect(await refused.closed).toBe(byeCloseCode('disabled'));
    expect(refused.bye).toBe('disabled');
  });

  it('a full room refuses a newcomer while everyone is connected, and gives the place of someone who is away', async () => {
    const { server, ws } = await start({});
    await setSetting(server, 'rooms.config', { maxMembers: 3 });
    const room = await openRoom(server);
    await connect(ws, room);
    const mina = await connect(ws, await joinAs(server, room, 'Mina'));
    const kenKey = await joinAs(server, room, 'Ken');
    const ken = await connect(ws, kenKey);

    const refused = await joinRoom(server, { code: room.invite.code, name: 'Yuna' });
    expect([refused.status, refused.body.error?.code]).toEqual([409, ROOM_ERRORS.ROOM_FULL]);

    await ken.close();
    await mina.untilState((state) => state.members.find((member) => member.name === 'Ken')?.online === false, 'Ken going offline');
    expect((await joinRoom(server, { code: room.invite.code, name: 'Yuna' })).status).toBe(200);
    const state = await mina.untilState((current) => current.members.some((member) => member.name === 'Yuna'), 'Yuna joining');
    expect(state.members.map((member) => member.name)).toEqual(['TV', 'Mina', 'Yuna']);
    // Ken's place is gone, and so is his key.
    const back = await open(ws);
    back.hello(kenKey);
    expect(await back.closed).toBe(byeCloseCode('unauthorized'));
  });
});

describe('M07 the room connection [F-M07-03]', () => {
  it('welcomes a member with the whole state and tells everyone who is connected', async () => {
    const { tv, mina, ken, room } = await party();
    expect(mina.you).toMatchObject({ name: 'Mina', role: 'guest', device: 'remote' });
    expect(tv.you).toMatchObject({ id: room.memberId, role: 'host', device: 'screen' });
    const seen = await tv.untilState((state) => state.members.every((member) => member.online), 'everyone online');
    expect(seen.members.map((member) => member.name)).toEqual(['TV', 'Mina', 'Ken']);
    expect(seen.invite).toEqual(room.invite);
    expect(seen.permissions).toEqual({ playback: true, queueOrder: false, display: true });
    expect(JSON.stringify(tv.messages)).not.toContain('keyHash');

    await ken.close();
    const after = await mina.untilState((state) => state.members.some((member) => !member.online), 'Ken offline');
    expect(after.members.map((member) => [member.name, member.online])).toEqual([['TV', true], ['Mina', true], ['Ken', false]]);
  });

  it('a reservation appears on every screen at once, with the name of who reserved it [F-M08-02]', async () => {
    const { tv, mina, ken } = await party();
    const first = await mina.cmd(addSong(1));
    const second = await ken.cmd(addSong(2));
    expect(first.ok && second.ok).toBe(true);
    for (const client of [tv, mina, ken]) {
      const state = await client.untilRev(second.ok ? second.rev : 0);
      expect(state.queue.current).toMatchObject({ video: { videoId: song(1).videoId }, addedBy: { name: 'Mina' } });
      expect(state.queue.items.map((item) => [item.video.videoId, item.addedBy.name])).toEqual([[song(2).videoId, 'Ken']]);
    }
    // Who reserved comes from the connection, whatever the message claims.
    const forged = { type: 'queue', command: { type: 'add', video: song(3), by: { id: tv.you!.id, name: 'TV' }, at: 1 } } as never;
    const ack = await ken.cmd(forged);
    const state = await tv.untilRev(ack.ok ? ack.rev : 0);
    expect(state.queue.items.at(-1)?.addedBy).toEqual({ id: ken.you!.id, name: 'Ken' });
  });

  it('refuses a wrong key, an unknown room and an unknown member with one and the same answer [F-M08-07]', async () => {
    const { ws, room, minaKey } = await party();
    const attempts = [
      { ...minaKey, memberKey: 'A'.repeat(22) },
      { ...minaKey, roomId: 'r_0000000000000000' },
      { ...minaKey, memberId: 'm_000000000000' },
      { ...minaKey, memberId: room.memberId }, // someone else's id with her own key
    ];
    for (const credentials of attempts) {
      const client = await open(ws);
      client.hello(credentials);
      expect(await client.closed).toBe(byeCloseCode('unauthorized'));
      expect(client.bye).toBe('unauthorized');
      expect(client.of('welcome')).toEqual([]);
    }
    // A page of another version of the app is told to reload; its place in the room is not touched.
    const outdated = await open(ws);
    outdated.hello(minaKey, 2);
    expect(await outdated.closed).toBe(byeCloseCode('invalid'));
    const current = await connect(ws, minaKey);
    expect(current.you).toMatchObject({ id: minaKey.memberId });
  });

  it('closes connections that do not follow the protocol [F-M18-06]', async () => {
    const { ws, server, room, minaKey } = await party({ app: { roomSocket: { helloTimeoutMs: 300 } } });
    const silent = await open(ws);
    expect(await silent.closed).toBe(byeCloseCode('invalid'));

    const garbage: (string | Buffer)[] = ['not json', '{"t":"cmd","id":1,"c":{"type":"end"}}', '{"t":"ping"}', Buffer.from([1, 2, 3])];
    for (const data of garbage) {
      const client = await open(ws);
      client.sendRaw(data);
      expect(await client.closed, String(data)).toBe(byeCloseCode('invalid'));
    }

    // After hello: an unknown command, a second hello and a message that is too large.
    for (const data of ['{"t":"cmd","id":1,"c":{"type":"becomeHost"}}', JSON.stringify({ t: 'hello', v: 1, room: minaKey.roomId, member: minaKey.memberId, key: minaKey.memberKey })]) {
      const client = await connect(ws, await joinAs(server, room, 'Guest'));
      client.sendRaw(data);
      expect(await client.closed, data).toBe(byeCloseCode('invalid'));
    }
    const big = await open(ws);
    big.sendRaw(JSON.stringify({ t: 'ping', pad: 'x'.repeat(20_000) }));
    expect(await big.closed).toBe(1009);
  });

  it('refuses the upgrade for other sites and other paths', async () => {
    const { ws, http } = await start();
    const upgrade = (path: string, headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        const request = httpRequest(`${http}${path}`, { headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13', ...headers } });
        request.on('response', (response) => resolve(response.statusCode ?? 0));
        request.on('upgrade', (response, socket) => {
          socket.destroy();
          resolve(response.statusCode ?? 0);
        });
        request.on('error', reject);
        request.end();
      });
    expect(await upgrade('/ws', { Origin: 'https://evil.example' })).toBe(403);
    expect(await upgrade('/somewhere-else', {})).toBe(404);
    expect(await upgrade('/ws', { Origin: http })).toBe(101);
    // And the ws client library agrees.
    await expect(RoomClient.open(ws, { headers: { Origin: 'https://evil.example' } })).rejects.toThrow(/403/);
  });

  it('drops a connection that floods the server, and limits connections per address [F-M18-05]', async () => {
    const { ws, server } = await start({ app: { roomSocket: { burst: 10, perSecond: 1, maxConnectionsPerAddress: 3 } } });
    const room = await openRoom(server);
    const tv = await connect(ws, room);
    for (let n = 0; n < 30; n += 1) tv.send({ t: 'ping' });
    expect(await tv.closed).toBe(byeCloseCode('rate'));
    expect(tv.of('pong').length).toBeLessThan(12);

    await open(ws);
    await open(ws);
    await open(ws);
    await expect(RoomClient.open(ws)).rejects.toThrow(/429/);
  });

  it('takes the number of connections per address from the operator setting [F-M18-05]', async () => {
    const { ws, server } = await start({ env: { ROOM_CONNECTIONS_PER_ADDRESS: '2' } });
    const room = await openRoom(server);
    const tv = await connect(ws, room);
    const second = await open(ws);
    await expect(RoomClient.open(ws)).rejects.toThrow(/429/);
    // A place is free again once a connection is gone.
    await second.close();
    await vi.waitFor(async () => void (await open(ws)), { timeout: 3000, interval: 50 });
    expect(tv.closeCode).toBeNull();
    // A value that makes no sense stops the server from starting instead of being guessed.
    await expect(createTestServer({ env: { ROOM_CONNECTIONS_PER_ADDRESS: 'many' } })).rejects.toThrow(/ROOM_CONNECTIONS_PER_ADDRESS/);
  });

  it('answers a ping, so a browser can tell a dead connection from a quiet one', async () => {
    const { mina } = await party();
    mina.send({ t: 'ping' });
    await mina.until(() => mina.of('pong').length === 1, 'the pong');
  });
});

describe('M07 remote control of the screen [F-M07-02]', () => {
  it('play, pause, restart and seek go to the screen only', async () => {
    const { tv, mina, ken } = await party();
    await mina.cmd(addSong(1));
    expect(await mina.cmd({ type: 'transport', action: 'pause' })).toMatchObject({ ok: true });
    expect(await ken.cmd({ type: 'transport', action: 'seek', positionSec: 42 })).toMatchObject({ ok: true });
    expect(await ken.cmd({ type: 'transport', action: 'restart' })).toMatchObject({ ok: true });
    await tv.until(() => tv.of('transport').length === 3, 'three requests on the screen');
    expect(tv.of('transport')).toEqual([{ t: 'transport', action: 'pause' }, { t: 'transport', action: 'seek', positionSec: 42 }, { t: 'transport', action: 'restart' }]);
    expect(mina.of('transport')).toEqual([]);
    expect(ken.of('transport')).toEqual([]);
  });

  it('says so when no screen is connected', async () => {
    const { tv, mina } = await party();
    await tv.close();
    await mina.untilState((state) => !state.members[0]!.online, 'the TV going offline');
    expect(await mina.cmd({ type: 'transport', action: 'play' })).toEqual({ t: 'ack', id: 1, ok: false, error: ROOM_ERRORS.ROOM_NO_SCREEN });
  });

  it('passes what the screen’s player is doing on to the remotes, also to someone who joins later', async () => {
    const { server, ws, room, tv, mina, ken } = await party();
    await mina.cmd(addSong(1));
    tv.send({ t: 'report', entryId: 'q1', status: 'playing', positionSec: 12.5, rate: 1 });
    for (const remote of [mina, ken]) {
      await remote.until(() => remote.playback !== null, 'the playback report');
      expect(remote.playback).toMatchObject({ entryId: 'q1', status: 'playing', positionSec: 12.5, rate: 1 });
      expect(remote.playback!.ageMs).toBeLessThan(1000);
    }
    expect(tv.of('playback')).toEqual([]); // the screen does not need its own report back

    // A phone cannot pretend to be the player.
    mina.send({ t: 'report', entryId: 'q1', status: 'paused', positionSec: 99, rate: 1 });
    mina.send({ t: 'ping' });
    await mina.until(() => mina.of('pong').length === 1, 'the pong after the forged report');
    expect(ken.playback).toMatchObject({ status: 'playing', positionSec: 12.5 });

    const late = await connect(ws, await joinAs(server, room, 'Yuna'));
    expect(late.playback).toMatchObject({ entryId: 'q1', status: 'playing', positionSec: 12.5 });

    // The screen leaves: nobody knows the position any more.
    await tv.close();
    await ken.until(() => ken.playback === null, 'playback cleared');
    await late.until(() => late.playback === null, 'playback cleared for the late joiner');
  });

  it('next song, lyrics mode and skin of the screen can be changed from a phone', async () => {
    const { tv, mina, ken } = await party();
    await mina.cmd(addSong(1));
    await ken.cmd(addSong(2));
    const skipped = await ken.cmd({ type: 'queue', command: { type: 'advance', reason: 'skip', currentEntryId: 'q1' } });
    const shown = await mina.cmd({ type: 'display', patch: { lyricsMode: 'pronunciation', lyricsTarget: 'hangul', skin: 'neon-night' } });
    expect(skipped.ok && shown.ok).toBe(true);
    const state = await tv.untilRev(shown.ok ? shown.rev : 0);
    expect(state.queue.current?.video.videoId).toBe(song(2).videoId);
    expect(state.display).toEqual({ lyricsMode: 'pronunciation', lyricsTarget: 'hangul', skin: 'neon-night', dance: false, danceCharacter: null });
  });
});

describe('M08 many people at once [F-M04-08][F-M08-08]', () => {
  it('everyone ends up with the same queue, in the order the server received the reservations', async () => {
    const { server, ws, room, tv, mina, ken } = await party();
    const more = await Promise.all(['Yuna', 'Sora', 'Jin', 'Bo', 'Ari', 'Leo'].map(async (name) => connect(ws, await joinAs(server, room, name))));
    const everyone = [mina, ken, ...more];

    // Eight phones reserve ten different songs each, all at the same moment.
    const sent: { client: RoomClient; id: number; videoId: string }[] = [];
    for (let round = 0; round < 10; round += 1) {
      everyone.forEach((client, index) => {
        const n = index * 10 + round + 1;
        sent.push({ client, id: client.post(addSong(n)), videoId: song(n).videoId });
      });
    }
    const acks = await Promise.all(sent.map(async (item) => ({ ...item, ack: await item.client.ack(item.id) })));
    expect(acks.every((item) => item.ack.ok)).toBe(true);
    const lastRev = Math.max(...acks.map((item) => (item.ack.ok ? item.ack.rev : 0)));

    const states = await Promise.all([tv, ...everyone].map((client) => client.untilRev(lastRev)));
    for (const state of states) expect(state).toEqual(states[0]);

    const final = states[0]!;
    expect(order(final)).toHaveLength(80);
    expect(new Set(order(final)).size).toBe(80);
    const ids = [final.queue.current!, ...final.queue.items].map((entry) => entry.id);
    expect(new Set(ids).size).toBe(80);
    // The order of the queue is the order in which the server accepted them (its revisions).
    const accepted = acks.slice().sort((a, b) => (a.ack.ok && b.ack.ok ? a.ack.rev - b.ack.rev : 0));
    expect(order(final)).toEqual(accepted.map((item) => item.videoId));
    // Each phone's own reservations keep the order in which that phone sent them.
    for (const client of everyone) {
      const own = [final.queue.current!, ...final.queue.items].filter((entry) => entry.addedBy.id === client.you!.id).map((entry) => entry.video.videoId);
      expect(own).toEqual(sent.filter((item) => item.client === client).map((item) => item.videoId));
    }
    // And the database holds exactly this state.
    await server.ctx.rooms.flush();
    expect((await roomRow(server, room.roomId))!.rev).toBe(lastRev);
  });

  it('two people reserving the same song at once: one gets it, the other is told', async () => {
    const { mina, ken, tv } = await party();
    await tv.cmd(addSong(9));
    const [a, b] = [mina.post(addSong(1)), ken.post(addSong(1))];
    const answers = [await mina.ack(a), await ken.ack(b)];
    expect(answers.filter((ack) => ack.ok)).toHaveLength(1);
    expect(answers.find((ack) => !ack.ok)).toMatchObject({ ok: false, error: 'QUEUE_DUPLICATE' });
  });

  it('"the song ended" from two screens, or twice, moves on by one song only', async () => {
    const { server, ws, room, tv, mina } = await party();
    const second = await connect(ws, (await joinRoom(server, { hostToken: room.hostToken, name: 'Second screen', device: 'screen' })).body);
    for (const n of [1, 2, 3]) await mina.cmd(addSong(n));
    const ended = { type: 'queue', command: { type: 'advance', reason: 'ended', currentEntryId: 'q1' } } as const;
    const answers = await Promise.all([tv.cmd(ended), second.cmd(ended), tv.cmd(ended)]);
    expect(answers.map((ack) => (ack.ok ? 'ok' : ack.error))).toEqual(['ok', 'QUEUE_STALE', 'QUEUE_STALE']);
    const state = await mina.untilState((current) => current.queue.current?.id === 'q2', 'the second song');
    expect(order(state)).toEqual([song(2).videoId, song(3).videoId]);
  });
});

describe('M08 host and guest rights over the connection [F-M08-03]', () => {
  it('a guest cannot manage the room or the order; a refused command changes nothing for anyone', async () => {
    const { tv, mina, ken } = await party();
    for (const n of [1, 2, 3]) await tv.cmd(addSong(n));
    const before = await mina.untilState((state) => state.queue.items.length === 2, 'three songs');
    const refused = [
      { type: 'kick', memberId: ken.you!.id },
      { type: 'end' },
      { type: 'rotateInvite' },
      { type: 'permissions', patch: { queueOrder: true } },
      { type: 'queue', command: { type: 'playNext', entryId: 'q3' } },
      { type: 'queue', command: { type: 'jump', entryId: 'q3' } },
      { type: 'queue', command: { type: 'remove', entryId: 'q2' } },
      { type: 'queue', command: { type: 'clear' } },
      { type: 'queue', command: { type: 'playNow', video: song(7) } },
      { type: 'queue', command: { type: 'advance', reason: 'ended', currentEntryId: 'q1' } },
      { type: 'queue', command: { type: 'updateSettings', settings: { allowDuplicates: true } } },
    ] as const;
    for (const command of refused) expect(await mina.cmd(command), command.type).toMatchObject({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
    mina.send({ t: 'ping' });
    await mina.until(() => mina.of('pong').length === 1, 'the pong');
    expect(mina.state).toEqual(before);
    expect(tv.state!.rev).toBe(before.rev);
  });

  it('the host opens and closes rights while the party is going on', async () => {
    const { tv, mina } = await party();
    for (const n of [1, 2, 3]) await tv.cmd(addSong(n));
    const granted = await tv.cmd({ type: 'permissions', patch: { queueOrder: true, playback: false } });
    await mina.untilRev(granted.ok ? granted.rev : 0);
    expect(mina.state!.permissions).toEqual({ playback: false, queueOrder: true, display: true });
    expect(await mina.cmd({ type: 'queue', command: { type: 'playNext', entryId: 'q3' } })).toMatchObject({ ok: true });
    expect(await mina.cmd({ type: 'transport', action: 'pause' })).toMatchObject({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
    expect(await mina.cmd({ type: 'queue', command: { type: 'advance', reason: 'skip' } })).toMatchObject({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
    await tv.cmd({ type: 'permissions', patch: { queueOrder: false } });
    expect(await mina.cmd({ type: 'queue', command: { type: 'playNext', entryId: 'q2' } })).toMatchObject({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
  });

  it('a host phone (joined with the host link) manages the room; a new room starts with the operator’s defaults', async () => {
    const { server, ws } = await start({});
    await setSetting(server, 'rooms.config', { guestPermissions: { playback: false, queueOrder: true, display: false } });
    const room = await openRoom(server);
    const tv = await connect(ws, room);
    expect(tv.state!.permissions).toEqual({ playback: false, queueOrder: true, display: false });
    const phone = await connect(ws, (await joinRoom(server, { hostToken: room.hostToken, name: 'Host phone' })).body);
    const guest = await connect(ws, await joinAs(server, room, 'Mina'));
    expect(await phone.cmd({ type: 'permissions', patch: { playback: true } })).toMatchObject({ ok: true });
    expect(await phone.cmd({ type: 'kick', memberId: guest.you!.id })).toMatchObject({ ok: true });
    expect(await guest.closed).toBe(byeCloseCode('kicked'));
    // "The song ended" still has to come from the screen, host or not.
    await tv.cmd(addSong(1));
    expect(await phone.cmd({ type: 'queue', command: { type: 'advance', reason: 'ended', currentEntryId: 'q1' } })).toMatchObject({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
  });
});

describe('M08 removing members, leaving, ending the room [F-M08-04][F-M08-05][F-M07-06]', () => {
  it('a removed guest is disconnected and the key stops working; a new invitation keeps them out', async () => {
    const { server, ws, room, tv, mina, ken, kenKey } = await party();
    await ken.cmd(addSong(1));
    await ken.cmd(addSong(2));
    const kicked = await tv.cmd({ type: 'kick', memberId: ken.you!.id });
    expect(kicked.ok).toBe(true);
    expect(await ken.closed).toBe(byeCloseCode('kicked'));
    expect(ken.bye).toBe('kicked');
    const state = await mina.untilRev(kicked.ok ? kicked.rev : 0);
    expect(state.members.map((member) => member.name)).toEqual(['TV', 'Mina']);
    expect(order(state)).toHaveLength(2); // the songs stay

    const again = await open(ws);
    again.hello(kenKey);
    expect(await again.closed).toBe(byeCloseCode('unauthorized'));

    // With the old code Ken could come back as a new member — so the host renews the invitation.
    const renewed = await tv.cmd({ type: 'rotateInvite' });
    expect(renewed.ok).toBe(true);
    const fresh = await tv.untilRev(renewed.ok ? renewed.rev : 0);
    expect(fresh.invite.code).not.toBe(room.invite.code);
    expect(fresh.invite.token).not.toBe(room.invite.token);
    expect((await joinRoom(server, { code: room.invite.code, name: 'Ken' })).status).toBe(404);
    expect((await joinRoom(server, { token: room.invite.token, name: 'Ken' })).status).toBe(404);
    expect((await joinRoom(server, { code: fresh.invite.code, name: 'Yuna' })).status).toBe(200);
    expect((await joinRoom(server, { token: fresh.invite.token, name: 'Sora' })).status).toBe(200);
    // People who are in stay in.
    expect(await mina.cmd(addSong(3))).toMatchObject({ ok: true });
    await server.ctx.rooms.flush();
    expect(await roomRow(server, room.roomId)).toMatchObject({ code: fresh.invite.code, join_token: fresh.invite.token });
  });

  it('a member leaves; the last host cannot', async () => {
    const { tv, mina, ken, ws, minaKey } = await party();
    expect(await mina.cmd({ type: 'leave' })).toMatchObject({ ok: true });
    expect(await mina.closed).toBe(byeCloseCode('left'));
    const state = await ken.untilState((current) => current.members.length === 2, 'Mina gone');
    expect(state.members.map((member) => member.name)).toEqual(['TV', 'Ken']);
    const back = await open(ws);
    back.hello(minaKey);
    expect(await back.closed).toBe(byeCloseCode('unauthorized'));
    expect(await tv.cmd({ type: 'leave' })).toMatchObject({ ok: false, error: ROOM_ERRORS.ROOM_LAST_HOST });
  });

  it('ending the room disconnects everyone and invalidates the code, the links and every key', async () => {
    const { server, ws, room, tv, mina, ken, minaKey } = await party();
    await mina.cmd(addSong(1));
    expect(await tv.cmd({ type: 'end' })).toMatchObject({ ok: true });
    for (const client of [tv, mina, ken]) {
      expect(await client.closed).toBe(byeCloseCode('ended'));
      expect(client.bye).toBe('ended');
    }
    // The row goes after the connections; a busy database (all test files at once) may take longer than the second a poll waits.
    await expect.poll(async () => (await server.db.query('SELECT id FROM rooms WHERE id = $1', [room.roomId])).length, { timeout: 10_000 }).toBe(0);
    for (const body of [{ code: room.invite.code }, { token: room.invite.token }, { hostToken: room.hostToken }]) {
      expect((await joinRoom(server, { ...body, name: 'Eve' })).status, JSON.stringify(Object.keys(body))).toBe(404);
    }
    for (const credentials of [room, minaKey]) {
      const client = await open(ws);
      client.hello(credentials);
      expect(await client.closed).toBe(byeCloseCode('unauthorized'));
    }
  });
});

describe('M08 the same person twice, and coming back [F-M08-07][F-M07-04]', () => {
  it('a second connection of the same member replaces the first one', async () => {
    const { ws, mina, minaKey, tv } = await party();
    const second = await connect(ws, minaKey);
    expect(await mina.closed).toBe(byeCloseCode('replaced'));
    expect(mina.bye).toBe('replaced');
    expect(await second.cmd(addSong(1))).toMatchObject({ ok: true });
    const state = await tv.untilState((current) => current.queue.current !== null, 'the song');
    expect(state.members.map((member) => [member.name, member.online])).toEqual([['TV', true], ['Mina', true], ['Ken', true]]);
  });

  it('joining again from the same browser continues the same place instead of adding a member', async () => {
    const { server, room, minaKey, tv, ws } = await party();
    const resume = { room: minaKey.roomId, member: minaKey.memberId, key: minaKey.memberKey };
    const again = await joinRoom(server, { code: room.invite.code, name: 'Mina', resume });
    expect(again.body).toMatchObject({ memberId: minaKey.memberId, memberKey: minaKey.memberKey, name: 'Mina', role: 'guest' });
    const renamed = await joinRoom(server, { token: room.invite.token, name: 'Mina K', resume });
    expect(renamed.body).toMatchObject({ memberId: minaKey.memberId, name: 'Mina K' });
    const state = await tv.untilState((current) => current.members.some((member) => member.name === 'Mina K'), 'the new name');
    expect(state.members.map((member) => member.name)).toEqual(['TV', 'Mina K', 'Ken']);

    // A key that is not hers does not continue anything: it is simply a new member.
    const stranger = await joinRoom(server, { code: room.invite.code, name: 'Mina K', resume: { ...resume, key: 'Z'.repeat(22) } });
    expect(stranger.body.memberId).not.toBe(minaKey.memberId);
    expect(stranger.body.name).toBe('Mina K 2');

    // The host link turns her place into a host's place.
    const promoted = await joinRoom(server, { hostToken: room.hostToken, name: 'Mina K', resume });
    expect(promoted.body).toMatchObject({ memberId: minaKey.memberId, role: 'host' });
    const hostPhone = await connect(ws, promoted.body);
    expect(await hostPhone.cmd({ type: 'permissions', patch: { queueOrder: true } })).toMatchObject({ ok: true });
  });

  it('after losing the connection a phone comes back to the current state of the room', async () => {
    const { ws, mina, minaKey, ken, tv } = await party();
    await mina.cmd(addSong(1));
    mina.drop(); // no goodbye: the network is simply gone
    await tv.untilState((state) => state.members.find((member) => member.name === 'Mina')?.online === false, 'Mina offline');
    await ken.cmd(addSong(2));
    await ken.cmd({ type: 'display', patch: { lyricsMode: 'original' } });
    await tv.cmd({ type: 'queue', command: { type: 'advance', reason: 'ended', currentEntryId: 'q1' } });

    const back = await connect(ws, minaKey);
    expect(back.you).toMatchObject({ id: minaKey.memberId, name: 'Mina' });
    expect(back.state!.queue.current?.video.videoId).toBe(song(2).videoId);
    expect(back.state!.display.lyricsMode).toBe('original');
    expect(back.state!.members.map((member) => [member.name, member.online])).toEqual([['TV', true], ['Mina', true], ['Ken', true]]);
    expect(back.state).toEqual((await tv.untilRev(back.state!.rev)));
  });

  it('a connection that died silently is noticed and marked offline', async () => {
    const { server, ws, room, tv } = await party({ app: { roomSocket: { heartbeatMs: 150 } } });
    // A client that stops answering pings without closing: what a phone in a tunnel looks like to the server.
    const silent = await RoomClient.connect(ws, await joinAs(server, room, 'Yuna'), { autoPong: false });
    clients.push(silent);
    await tv.untilState((current) => current.members.find((member) => member.name === 'Yuna')?.online === true, 'Yuna online');
    const state = await tv.untilState((current) => current.members.find((member) => member.name === 'Yuna')?.online === false, 'Yuna marked offline');
    // Everyone who does answer stays.
    expect(state.members.filter((member) => member.online).map((member) => member.name)).toEqual(['TV', 'Mina', 'Ken']);
    expect(silent.bye).toBeNull();
  });
});

describe('M08 rooms survive a restart of the server [F-M08-06]', () => {
  async function restart(first: TestServer): Promise<{ server: TestServer; ws: string }> {
    await first.app.close(); // a normal stop: connections are told, rooms are written
    const server = await createTestServer({ db: first.db });
    servers.unshift(server); // closed before the server that owns the database
    return { server, ws: (await listen(server)).ws };
  }

  it('members, songs, rights and the invitation are all back; every key still works', async () => {
    const { server, room, tv, mina, ken, minaKey, kenKey } = await party({});
    for (const n of [1, 2, 3]) await mina.cmd(addSong(n));
    await tv.cmd({ type: 'permissions', patch: { queueOrder: true } });
    await ken.cmd({ type: 'display', patch: { lyricsMode: 'pronunciation', skin: 'neon-night' } });
    const last = await ken.cmd({ type: 'queue', command: { type: 'playNext', entryId: 'q3' } });
    const before = await tv.untilRev(last.ok ? last.rev : 0);

    const restarted = await restart(server);
    for (const client of [tv, mina, ken]) expect(await client.closed).toBe(byeCloseCode('shutdown'));

    const tvAgain = await connect(restarted.ws, room);
    const minaAgain = await connect(restarted.ws, minaKey);
    const state = await tvAgain.untilState((current) => current.members.filter((member) => member.online).length === 2, 'two members back');
    expect(state.queue).toEqual(before.queue);
    expect(state.permissions).toEqual(before.permissions);
    expect(state.display).toEqual(before.display);
    expect(state.invite).toEqual(room.invite);
    expect(state.members.map((member) => [member.id, member.name, member.role])).toEqual(before.members.map((member) => [member.id, member.name, member.role]));
    expect(state.rev).toBeGreaterThanOrEqual(before.rev);

    // The party goes on: new reservations continue the numbering, the code still lets people in.
    const added = await minaAgain.cmd(addSong(4));
    const after = await tvAgain.untilRev(added.ok ? added.rev : 0);
    expect(after.queue.items.at(-1)).toMatchObject({ id: 'q4', addedBy: { name: 'Mina' } });
    expect((await joinRoom(restarted.server, { code: room.invite.code, name: 'Yuna' })).status).toBe(200);
    expect((await joinRoom(restarted.server, { hostToken: room.hostToken, name: 'Host phone' })).body).toMatchObject({ role: 'host' });
    const kenAgain = await connect(restarted.ws, kenKey);
    expect(kenAgain.state!.queue).toEqual(after.queue);
  });

  it('nothing is lost when the server dies without a goodbye: every accepted change was already written', async () => {
    const { server, room, tv, mina, minaKey } = await party({});
    for (const n of [1, 2, 3, 4, 5]) await mina.cmd(addSong(n));
    const last = await tv.cmd({ type: 'queue', command: { type: 'jump', entryId: 'q4' } });
    const before = await mina.untilRev(last.ok ? last.rev : 0);
    // No stop, no flush: only wait for the write that follows every change.
    await expect.poll(async () => (await roomRow(server, room.roomId))?.rev).toBe(before.rev);

    const second = await createTestServer({ db: server.db });
    servers.unshift(second);
    const again = await connect((await listen(second)).ws, minaKey);
    expect(again.state!.queue).toEqual(before.queue);
    // Song 1 was on screen when song 4 was started: it waits first again.
    expect(order(again.state!)).toEqual([4, 1, 2, 3, 5].map((n) => song(n).videoId));
  });

  it('a damaged row does not stop the server; that room is simply gone', async () => {
    const { server, room, minaKey } = await party({});
    await server.ctx.rooms.flush();
    const restarted = await restart(server);
    await restarted.server.db.query(`UPDATE rooms SET state = '"scrambled"'::jsonb WHERE id = $1`, [room.roomId]);
    const client = await open(restarted.ws);
    client.hello(minaKey);
    expect(await client.closed).toBe(byeCloseCode('unauthorized'));
    expect((await createRoom(restarted.server)).status).toBe(201);
  });
});

describe('M08 unused rooms go away by themselves [F-M07-06]', () => {
  const HOUR = 60 * 60 * 1000;

  it('a room nobody is connected to expires; a room in use does not', async () => {
    let now = 1_700_000_000_000;
    const { server, ws } = await start({ app: { now: () => now, rooms: { maintenanceIntervalMs: 0 } } });
    const used = await openRoom(server);
    const unused = await openRoom(server);
    const tv = await connect(ws, used);

    now += 11 * HOUR;
    await server.ctx.rooms.maintain();
    expect((await server.db.query('SELECT id FROM rooms')).length).toBe(2);

    now += 2 * HOUR; // 13 hours after the unused room was opened
    await server.ctx.rooms.maintain();
    expect((await server.db.query<{ id: string }>('SELECT id FROM rooms')).map((row) => row.id)).toEqual([used.roomId]);
    expect((await joinRoom(server, { code: unused.invite.code, name: 'Late' })).status).toBe(404);
    expect((await joinRoom(server, { hostToken: unused.hostToken, name: 'Late' })).status).toBe(404);
    expect(await tv.cmd(addSong(1))).toMatchObject({ ok: true });

    // The TV is switched off: twelve quiet hours later that room is gone too.
    await tv.close();
    now += 12 * HOUR + 1000;
    await server.ctx.rooms.maintain();
    expect((await server.db.query('SELECT id FROM rooms')).length).toBe(0);
  });

  it('the operator’s idle time applies, and a room that left the memory is found again in the database', async () => {
    let now = 1_700_000_000_000;
    const { server, ws } = await start({ app: { now: () => now, rooms: { maintenanceIntervalMs: 0, unloadAfterMs: 60_000 } } });
    await setSetting(server, 'rooms.config', { idleHours: 2 });
    const room = await openRoom(server);
    const tv = await connect(ws, room);
    await tv.cmd(addSong(1));
    await tv.close();
    await server.ctx.rooms.flush();

    now += 10 * 60_000;
    await server.ctx.rooms.maintain(); // out of memory, still in the database
    expect((await server.ctx.rooms.adminList()).rooms).toMatchObject([{ id: room.roomId, online: 0, members: 1, playing: true }]);
    const back = await connect(ws, room);
    expect(back.state!.queue.current?.video.videoId).toBe(song(1).videoId);
    await back.close();

    now += 2 * HOUR + 1000;
    await server.ctx.rooms.maintain();
    expect((await server.db.query('SELECT id FROM rooms')).length).toBe(0);
  });

  it('guests who have been away for a long time are forgotten; the room does not grow for ever', async () => {
    let now = 1_700_000_000_000;
    const { server, ws } = await start({ app: { now: () => now, rooms: { maintenanceIntervalMs: 0 } } });
    const room = await openRoom(server);
    const tv = await connect(ws, room);
    const minaKey = await joinAs(server, room, 'Mina');
    await joinAs(server, room, 'Ken');
    const mina = await connect(ws, minaKey);
    now += ROOM_LIMITS.offlineGuestMs + 1000;
    await server.ctx.rooms.maintain();
    const state = await tv.untilState((current) => current.members.length === 2, 'Ken forgotten');
    expect(state.members.map((member) => member.name)).toEqual(['TV', 'Mina']);
    expect(mina.bye).toBeNull();
  });
});

describe('M08 the operator’s view of the rooms [F-M14-09]', () => {
  it('lists the rooms without their secrets and can end one; signing in is required', async () => {
    const { server, room, tv, mina } = await party({});
    await mina.cmd(addSong(1));
    await mina.cmd(addSong(2));
    expect((await server.app.inject({ method: 'GET', url: '/api/admin/rooms' })).statusCode).toBe(401);
    expect((await server.app.inject({ method: 'POST', url: `/api/admin/rooms/${room.roomId}/end`, headers: { 'x-gk-csrf': '1' } })).statusCode).toBe(401);

    const admin = await server.admin();
    const list = await admin({ method: 'GET', url: '/api/admin/rooms' });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({
      total: 1,
      connections: 3,
      enabled: true,
      // The limits of a server started without any room setting.
      limits: { createsPerMinute: 10, joinsPerMinute: 60, wrongCodes: { limit: 10, windowMinutes: 10 }, connectionsPerAddress: 80 },
      rooms: [{ id: room.roomId, members: 3, online: 3, screens: 1, waiting: 1, playing: true }],
    });
    for (const secret of [room.invite.code, room.invite.token, room.hostToken, room.memberKey]) expect(list.body).not.toContain(secret);

    expect((await admin({ method: 'POST', url: '/api/admin/rooms/r_0000000000000000/end' })).statusCode).toBe(404);
    expect((await admin({ method: 'POST', url: '/api/admin/rooms/not-an-id/end' })).statusCode).toBe(400);
    expect((await admin({ method: 'POST', url: `/api/admin/rooms/${room.roomId}/end` })).statusCode).toBe(200);
    expect(await tv.closed).toBe(byeCloseCode('ended'));
    expect(await mina.closed).toBe(byeCloseCode('ended'));
    expect((await admin({ method: 'GET', url: '/api/admin/rooms' })).json()).toMatchObject({ total: 0, connections: 0, rooms: [] });
    const audit = (await admin({ method: 'GET', url: '/api/admin/audit?limit=5' })).json() as { entries: { action: string; target: string }[] };
    expect(audit.entries[0]).toMatchObject({ action: 'rooms.end', target: room.roomId });
  });

  it('switching rooms off disconnects everyone at the next upkeep run', async () => {
    const { server, tv, mina } = await party({ app: { rooms: { maintenanceIntervalMs: 0 } } });
    const admin = await server.admin();
    const features = (await admin({ method: 'GET', url: '/api/admin/settings/features' })).json() as { value: Record<string, boolean> };
    await setSetting(server, 'features', { ...features.value, rooms: false });
    await server.ctx.rooms.maintain();
    expect(await tv.closed).toBe(byeCloseCode('disabled'));
    expect(await mina.closed).toBe(byeCloseCode('disabled'));
  });
});

describe('M08 a failing database does not take the room down [F-M08-06]', () => {
  it('the room keeps working from memory, the problem is logged, and the state is written once the database is back', async () => {
    const { server, room, tv, mina } = await party({ app: { rooms: { maintenanceIntervalMs: 0 } } });
    await server.ctx.rooms.flush();
    const realQuery = server.db.query.bind(server.db);
    let broken = true;
    server.db.query = ((sql: string, params?: readonly unknown[]) => (broken && sql.startsWith('UPDATE rooms') ? Promise.reject(new Error('database is away')) : realQuery(sql, params))) as typeof server.db.query;

    const added = await mina.cmd(addSong(1));
    expect(added.ok).toBe(true);
    expect((await tv.untilRev(added.ok ? added.rev : 0)).queue.current?.video.videoId).toBe(song(1).videoId);
    await expect.poll(async () => (await realQuery<{ code: string }>("SELECT code FROM error_log WHERE code = 'ROOM_SAVE_FAILED'")).length).toBeGreaterThan(0);
    expect((await roomRow(server, room.roomId))!.rev).toBeLessThan(added.ok ? added.rev : 0);

    broken = false;
    await server.ctx.rooms.maintain();
    await server.ctx.rooms.flush();
    expect((await roomRow(server, room.roomId))!.rev).toBe(tv.state!.rev);
    server.db.query = realQuery as typeof server.db.query;
  });
});

describe('M09 microphone connection set-up through the room [F-M09-05]', () => {
  it('passes offer, answer and candidates between a phone and the screen only, unread and with the sender named', async () => {
    const { tv, mina, ken, room, minaKey } = await party();
    mina.send({ t: 'signal', to: room.memberId, kind: 'mic-offer', data: '{"sdp":"v=0 offer"}' });
    await tv.until(() => tv.of('signal').length === 1, 'the offer on the screen');
    expect(tv.of('signal')).toEqual([{ t: 'signal', from: minaKey.memberId, kind: 'mic-offer', data: '{"sdp":"v=0 offer"}' }]);

    tv.send({ t: 'signal', to: minaKey.memberId, kind: 'mic-answer', data: '{"sdp":"v=0 answer"}' });
    tv.send({ t: 'signal', to: minaKey.memberId, kind: 'mic-ice', data: '{"candidate":"candidate:1"}' });
    await mina.until(() => mina.of('signal').length === 2, 'answer and candidate on the phone');
    expect(mina.of('signal')).toEqual([
      { t: 'signal', from: room.memberId, kind: 'mic-answer', data: '{"sdp":"v=0 answer"}' },
      { t: 'signal', from: room.memberId, kind: 'mic-ice', data: '{"candidate":"candidate:1"}' },
    ]);
    // Nobody else hears any of it.
    expect(ken.of('signal')).toEqual([]);
  });

  it('drops signals between two phones, to oneself, to someone who is not there, and malformed ones close the connection', async () => {
    const { tv, mina, ken, room, minaKey, kenKey } = await party();
    mina.send({ t: 'signal', to: kenKey.memberId, kind: 'mic-offer', data: 'x' });
    mina.send({ t: 'signal', to: minaKey.memberId, kind: 'mic-offer', data: 'x' });
    mina.send({ t: 'signal', to: 'm_000000000000', kind: 'mic-offer', data: 'x' });
    // A marker that does arrive, sent after the ones that must not.
    mina.send({ t: 'signal', to: room.memberId, kind: 'mic-stop', data: '' });
    await tv.until(() => tv.of('signal').length === 1, 'the marker on the screen');
    expect(tv.of('signal')).toEqual([{ t: 'signal', from: minaKey.memberId, kind: 'mic-stop', data: '' }]);
    expect(ken.of('signal')).toEqual([]);
    expect(mina.of('signal')).toEqual([]);

    // Too long, or of an unknown kind: not a message of the protocol.
    ken.send({ t: 'signal', to: room.memberId, kind: 'mic-offer', data: 'x'.repeat(16_001) });
    expect(await ken.closed).toBe(byeCloseCode('invalid'));
  });

  it('one member cannot flood the screen: signals beyond the limit are dropped', async () => {
    // The connection's own pace limit is set aside here, so that the limit on signals is what is measured.
    const { tv, mina, ken, room } = await party({ env: { ROOM_RATE_LIMIT_PER_MINUTE: '100000' }, app: { roomSocket: { burst: 1000, perSecond: 1000 } } });
    for (let index = 0; index < 150; index += 1) mina.send({ t: 'signal', to: room.memberId, kind: 'mic-ice', data: String(index) });
    // Everything Mina sent has been read by the server once it answers her ping …
    mina.send({ t: 'ping' });
    await mina.until(() => mina.of('pong').length === 1, "the answer to Mina's ping");
    // … and has been passed on (or dropped) once a later signal of someone else arrives.
    ken.send({ t: 'signal', to: room.memberId, kind: 'mic-stop', data: 'marker' });
    await tv.until(() => tv.of('signal').some((message) => message.data === 'marker'), "Ken's marker");
    expect(tv.of('signal').filter((message) => message.kind === 'mic-ice')).toHaveLength(120);
  });

  it('nothing is passed on while the operator has the microphone switched off', async () => {
    const { server, tv, mina, room } = await party({});
    const admin = await server.admin();
    const features = (await admin({ method: 'GET', url: '/api/admin/settings/features' })).json() as { value: Record<string, boolean> };
    await setSetting(server, 'features', { ...features.value, microphone: false });
    mina.send({ t: 'signal', to: room.memberId, kind: 'mic-offer', data: 'x' });
    // The offer travels on its own connection: answered after it, the ping says that it has arrived.
    mina.send({ t: 'ping' });
    await mina.until(() => mina.of('pong').length === 1, 'the pong');
    await setSetting(server, 'features', { ...features.value, microphone: true });
    mina.send({ t: 'signal', to: room.memberId, kind: 'mic-stop', data: 'marker' });
    await tv.until(() => tv.of('signal').length >= 1, 'the marker');
    expect(tv.of('signal').map((message) => message.kind)).toEqual(['mic-stop']);
  });
});
