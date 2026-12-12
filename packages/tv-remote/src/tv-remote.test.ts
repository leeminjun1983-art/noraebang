import { byeCloseCode, type RoomPlayback, type RoomSnapshot, type ServerMessage } from '@gk/rooms';
import { createQueueState } from '@gk/queue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONNECTION_ERRORS, createRoomConnection, estimatePosition, retryDelay, type ConnectionStatus, type RoomConnectionOptions, type SocketLike } from './index';
import { QR_QUIET_ZONE, qrMatrix, qrSvg, qrSvgPath } from './qr';

const credentials = { roomId: 'r_0123456789abcdef', memberId: 'm_000000000003', memberKey: 'AbCdEfGhIjKlMnOpQrStUv' };

const snapshot = (rev: number): RoomSnapshot => ({
  id: credentials.roomId,
  rev,
  createdAt: 1,
  members: [{ id: credentials.memberId, no: 1, name: 'Mina', role: 'guest', device: 'remote', online: true, joinedAt: 1 }],
  queue: createQueueState(),
  display: { lyricsMode: 'both', lyricsTarget: null, skin: null, dance: false, danceDifficulty: 'easy', danceCharacter: null },
  permissions: { playback: true, queueOrder: false, display: true },
  invite: { code: '12345678', token: 'ZyXwVuTsRqPoNmLkJiHgFe' },
});

/** A stand-in for the browser's WebSocket that the test drives by hand. */
class FakeSocket implements SocketLike {
  sent: Record<string, unknown>[] = [];
  closed = false;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  constructor(readonly url: string) {}
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(): void {
    this.closed = true;
  }
  /** The server accepts the connection and answers the hello. */
  welcome(rev = 1, playback: RoomPlayback | null = null): void {
    this.onopen?.({});
    this.receive({ t: 'welcome', you: { id: credentials.memberId, name: 'Mina', role: 'guest', device: 'remote' }, state: snapshot(rev), playback });
  }
  receive(message: ServerMessage): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  /** The connection breaks. */
  breakOff(code = 1006): void {
    this.onclose?.({ code });
  }
}

function setup(extra: Partial<RoomConnectionOptions> = {}) {
  const sockets: FakeSocket[] = [];
  const statuses: ConnectionStatus[] = [];
  const states: number[] = [];
  const closed: string[] = [];
  const connection = createRoomConnection({
    url: 'ws://test/ws',
    credentials,
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    random: () => 0.5,
    onStatus: (status) => statuses.push(status),
    onState: (state) => states.push(state.rev),
    onClosed: (reason) => closed.push(reason),
    ...extra,
  });
  return { connection, sockets, statuses, states, closed, last: () => sockets.at(-1)! };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('M07 the room connection of a browser [F-M07-03]', () => {
  it('says hello with the member key and takes the state the server sends', () => {
    const { connection, sockets, statuses, states } = setup();
    expect(connection.status()).toBe('connecting');
    sockets[0]!.onopen?.({});
    expect(sockets[0]!.sent).toEqual([{ t: 'hello', v: 1, room: credentials.roomId, member: credentials.memberId, key: credentials.memberKey }]);
    sockets[0]!.receive({ t: 'welcome', you: { id: credentials.memberId, name: 'Mina', role: 'guest', device: 'remote' }, state: snapshot(4), playback: null });
    expect(connection.status()).toBe('online');
    sockets[0]!.receive({ t: 'state', state: snapshot(5) });
    expect(states).toEqual([4, 5]);
    expect(statuses).toEqual(['online']);
  });

  it('a command resolves with the answer of the server, whichever it is', async () => {
    const { connection, last } = setup();
    last().welcome();
    const accepted = connection.send({ type: 'transport', action: 'pause' });
    const refused = connection.send({ type: 'end' });
    expect(last().sent.slice(1)).toEqual([
      { t: 'cmd', id: 1, c: { type: 'transport', action: 'pause' } },
      { t: 'cmd', id: 2, c: { type: 'end' } },
    ]);
    last().receive({ t: 'ack', id: 2, ok: false, error: 'ROOM_FORBIDDEN' });
    last().receive({ t: 'ack', id: 1, ok: true, rev: 9 });
    expect(await accepted).toEqual({ ok: true, rev: 9 });
    expect(await refused).toEqual({ ok: false, error: 'ROOM_FORBIDDEN' });
  });

  it('never leaves a command hanging: not connected, connection lost, or no answer in time', async () => {
    const { connection, last } = setup({ timing: { ackMs: 1000 } });
    expect(await connection.send({ type: 'leave' })).toEqual({ ok: false, error: CONNECTION_ERRORS.ROOM_OFFLINE });
    last().welcome();
    const lost = connection.send({ type: 'leave' });
    last().breakOff();
    expect(await lost).toEqual({ ok: false, error: CONNECTION_ERRORS.ROOM_CONNECTION_LOST });
    await vi.advanceTimersByTimeAsync(600);
    last().welcome();
    const slow = connection.send({ type: 'leave' });
    await vi.advanceTimersByTimeAsync(1001);
    expect(await slow).toEqual({ ok: false, error: CONNECTION_ERRORS.ROOM_TIMEOUT });
  });

  it('passes on what the screen is doing, and what a screen is asked to do', () => {
    const playback: [RoomPlayback | null, number][] = [];
    const transport: [string, number | undefined][] = [];
    vi.setSystemTime(50_000);
    const { last, connection } = setup({ onPlayback: (value, at) => playback.push([value, at]), onTransport: (action, position) => transport.push([action, position]) });
    last().welcome(1, { entryId: 'q1', status: 'playing', positionSec: 10, rate: 1, ageMs: 200 });
    last().receive({ t: 'playback', playback: null });
    last().receive({ t: 'transport', action: 'seek', positionSec: 30 });
    last().receive({ t: 'transport', action: 'pause' });
    expect(playback).toEqual([[{ entryId: 'q1', status: 'playing', positionSec: 10, rate: 1, ageMs: 200 }, 50_000], [null, 50_000]]);
    expect(transport).toEqual([['seek', 30], ['pause', undefined]]);
    connection.report({ entryId: 'q1', status: 'playing', positionSec: 12.5, rate: 1 });
    expect(last().sent.at(-1)).toEqual({ t: 'report', entryId: 'q1', status: 'playing', positionSec: 12.5, rate: 1 });
  });
});

describe('M07 coming back after the connection was lost [F-M07-04]', () => {
  it('tries again with growing pauses and takes the server’s current state when it is back', async () => {
    const { connection, sockets, statuses, states, last } = setup();
    last().welcome(3);
    last().breakOff();
    expect(connection.status()).toBe('reconnecting');
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(499);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(sockets).toHaveLength(2); // 0.5 s
    last().breakOff();
    await vi.advanceTimersByTimeAsync(1001);
    expect(sockets).toHaveLength(3); // 1 s
    last().breakOff();
    await vi.advanceTimersByTimeAsync(1999);
    expect(sockets).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(2);
    expect(sockets).toHaveLength(4); // 2 s
    last().welcome(11); // the room moved on while this phone was away
    expect(states).toEqual([3, 11]);
    expect(statuses).toEqual(['online', 'reconnecting', 'online']);
    // After a success the pauses start small again.
    last().breakOff();
    await vi.advanceTimersByTimeAsync(501);
    expect(sockets).toHaveLength(5);
    expect(sockets.slice(0, 4).every((socket) => socket.closed)).toBe(true);
  });

  it('the pauses double up to a ceiling, with some spread so that a whole room does not return in step', () => {
    const timing = { firstRetryMs: 500, maxRetryMs: 15_000 };
    expect([0, 1, 2, 3, 4, 5, 6, 30].map((attempt) => retryDelay(attempt, timing, 0.5))).toEqual([500, 1000, 2000, 4000, 8000, 15_000, 15_000, 15_000]);
    expect(retryDelay(2, timing, 0)).toBe(1600);
    expect(retryDelay(2, timing, 0.999)).toBeLessThanOrEqual(2400);
  });

  it('a server that accepts the connection but never welcomes it is given up on and tried again', async () => {
    const { sockets, connection } = setup({ timing: { welcomeMs: 2000 } });
    sockets[0]!.onopen?.({});
    await vi.advanceTimersByTimeAsync(2001);
    expect(connection.status()).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(600);
    expect(sockets).toHaveLength(2);
  });

  it('notices a connection that went silent (no close event) by its own pings', async () => {
    const { connection, sockets, last } = setup({ timing: { pingMs: 1000, silenceMs: 2500 } });
    last().welcome();
    await vi.advanceTimersByTimeAsync(1000);
    expect(last().sent.at(-1)).toEqual({ t: 'ping' });
    last().receive({ t: 'pong' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(connection.status()).toBe('online'); // heard a second ago
    await vi.advanceTimersByTimeAsync(2000); // nothing more arrives
    expect(connection.status()).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(600);
    expect(sockets).toHaveLength(2);
  });

  it('waits while the device has no network and returns at once when it is back', async () => {
    const { connection, sockets, statuses, last } = setup();
    last().welcome();
    connection.sleep();
    expect(connection.status()).toBe('offline');
    expect(await connection.send({ type: 'leave' })).toEqual({ ok: false, error: CONNECTION_ERRORS.ROOM_OFFLINE });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets).toHaveLength(1); // no attempts without a network
    connection.wake();
    expect(sockets).toHaveLength(2);
    last().welcome(8);
    expect(statuses).toEqual(['online', 'offline', 'reconnecting', 'online']);
  });

  it('a page that wakes up skips the pause, and checks a connection it has not heard from for long', async () => {
    const { connection, sockets, last } = setup({ timing: { pingMs: 20_000 } });
    last().welcome();
    connection.wake();
    expect(sockets).toHaveLength(1); // healthy: nothing to do
    last().breakOff();
    connection.wake();
    expect(sockets).toHaveLength(2); // no 0.5 s wait
    last().welcome();
    vi.setSystemTime(Date.now() + 10 * 60_000); // the phone slept: timers did not run
    connection.wake();
    expect(sockets).toHaveLength(3);
    expect(connection.status()).toBe('reconnecting');
  });
});

describe('M08 when the room says goodbye [F-M08-04][F-M08-05][F-M08-07]', () => {
  it.each(['ended', 'kicked', 'left', 'replaced', 'unauthorized', 'disabled', 'invalid'] as const)('"%s" is final: no further attempts', async (reason) => {
    const { connection, sockets, closed, last } = setup();
    last().welcome();
    const waiting = connection.send({ type: 'leave' });
    last().receive({ t: 'bye', reason });
    last().breakOff(byeCloseCode(reason));
    expect(closed).toEqual([reason]);
    expect(connection.status()).toBe('closed');
    expect(await waiting).toEqual({ ok: false, error: CONNECTION_ERRORS.ROOM_CONNECTION_LOST });
    await vi.advanceTimersByTimeAsync(120_000);
    connection.wake();
    expect(sockets).toHaveLength(1);
  });

  it('the close code alone is enough when the goodbye message was lost', () => {
    const { closed, last } = setup();
    last().welcome();
    last().breakOff(byeCloseCode('kicked'));
    expect(closed).toEqual(['kicked']);
  });

  it('a restarting server ("shutdown") or a refused burst is not final: the browser comes back', async () => {
    for (const reason of ['shutdown', 'rate'] as const) {
      const { connection, sockets, closed, last } = setup();
      last().welcome();
      last().receive({ t: 'bye', reason });
      expect(closed).toEqual([]);
      expect(connection.status()).toBe('reconnecting');
      await vi.advanceTimersByTimeAsync(600);
      expect(sockets).toHaveLength(2);
    }
  });

  it('closing on purpose ends everything quietly', async () => {
    const { connection, sockets, closed, statuses, last } = setup();
    last().welcome();
    connection.close();
    last().breakOff();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets).toHaveLength(1);
    expect(closed).toEqual([]);
    expect(statuses).toEqual(['online']);
    expect(connection.status()).toBe('closed');
  });

  it('messages of a connection that was already replaced are ignored', () => {
    const { sockets, states, last } = setup();
    last().welcome(1);
    const old = last();
    const handler = old.onmessage;
    old.breakOff();
    vi.advanceTimersByTime(600);
    sockets[1]!.welcome(5);
    handler?.({ data: JSON.stringify({ t: 'state', state: snapshot(2) }) });
    expect(states).toEqual([1, 5]);
  });
});

describe('M07 where the song is, as a remote sees it [F-M05-03]', () => {
  const playing: RoomPlayback = { entryId: 'q1', status: 'playing', positionSec: 30, rate: 1, ageMs: 400 };

  it('a playing song moves on with the clock of the phone; a paused one stands still', () => {
    expect(estimatePosition(playing, 10_000, 10_000)).toBeCloseTo(30.4);
    expect(estimatePosition(playing, 10_000, 12_500)).toBeCloseTo(32.9);
    expect(estimatePosition({ ...playing, rate: 0.5 }, 10_000, 12_000)).toBeCloseTo(31.2);
    expect(estimatePosition({ ...playing, status: 'paused' }, 10_000, 60_000)).toBe(30);
    expect(estimatePosition({ ...playing, status: 'buffering' }, 10_000, 60_000)).toBe(30);
    expect(estimatePosition(null, 0, 99_999)).toBe(0);
  });

  it('never runs past the end of the song or backwards', () => {
    expect(estimatePosition(playing, 10_000, 10_000_000, 200)).toBe(200);
    expect(estimatePosition(playing, 10_000, 5_000)).toBeCloseTo(30.4); // a clock that jumped back
  });
});

describe('M07 the QR code of a room [F-M07-01]', () => {
  const link = 'https://karaoke.example/j/#t=AbCdEfGhIjKlMnOpQrStUv';

  it('is a square code with the three finder patterns in its corners', () => {
    const matrix = qrMatrix(link);
    expect(matrix.dark).toHaveLength(matrix.size * matrix.size);
    expect(matrix.size).toBeGreaterThanOrEqual(25);
    expect((matrix.size - 17) % 4).toBe(0); // sizes of QR versions: 21, 25, 29 …
    const at = (x: number, y: number) => matrix.dark[y * matrix.size + x];
    const finder = (ox: number, oy: number) => {
      for (let y = 0; y < 7; y += 1) {
        for (let x = 0; x < 7; x += 1) {
          const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
          expect(at(ox + x, oy + y), `finder ${ox},${oy} at ${x},${y}`).toBe(ring !== 2);
        }
      }
    };
    finder(0, 0);
    finder(matrix.size - 7, 0);
    finder(0, matrix.size - 7);
  });

  it('different links give different codes; the same link always gives the same code', () => {
    const a = qrSvg(link);
    expect(qrSvg(link)).toBe(a);
    expect(qrSvg(`${link.slice(0, -1)}X`)).not.toBe(a);
  });

  it('is drawn dark on light with the margin scanners need, and covers every dark module exactly once', () => {
    const matrix = qrMatrix(link);
    const { viewBox, path, side } = qrSvgPath(matrix);
    expect(side).toBe(matrix.size + QR_QUIET_ZONE * 2);
    expect(viewBox).toBe(`0 0 ${side} ${side}`);
    const painted = new Set<string>();
    for (const [, x, y, run] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
      for (let i = 0; i < Number(run); i += 1) {
        const key = `${Number(x) + i},${y}`;
        expect(painted.has(key)).toBe(false);
        painted.add(key);
      }
    }
    const expected = new Set<string>();
    matrix.dark.forEach((dark, index) => {
      if (dark) expected.add(`${(index % matrix.size) + QR_QUIET_ZONE},${Math.floor(index / matrix.size) + QR_QUIET_ZONE}`);
    });
    expect(painted).toEqual(expected);
    const svg = qrSvg(link);
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).toContain('fill="#000000"');
    expect(svg).not.toContain(link); // the link is in the pattern, not in the markup
  });
});
