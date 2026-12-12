import type { AddressInfo } from 'node:net';
import type { QueueVideo } from '@gk/queue';
import { readServerMessage, type ByeReason, type ClientMessage, type RoomCommand, type RoomPlayback, type RoomSnapshot, type RoomYou, type ServerMessage } from '@gk/rooms';
import WebSocket from 'ws';
import type { CreatedRoom, RoomCredentials } from '../../apps/server/src/services/rooms';
import type { TestServer } from './server';

/**
 * Helpers for room tests: a real WebSocket client against a test server that listens on a port
 * of this machine. Nothing here is mocked — the messages travel through the same code as in production.
 */

export const song = (n: number, extra: Partial<QueueVideo> = {}): QueueVideo => ({
  videoId: `roomsong${String(n).padStart(3, '0')}`,
  title: `Room Song ${n}`,
  channelTitle: 'Test Channel',
  durationSec: 180 + n,
  kind: 'karaoke',
  songTitle: `Room Song ${n}`,
  artist: 'Test Artist',
  ...extra,
});

export const addSong = (n: number, position?: 'next'): RoomCommand => ({ type: 'queue', command: { type: 'add', video: song(n), ...(position ? { position } : {}) } });

/** Start listening on a free port (test servers do not listen unless asked). */
export async function listen(server: TestServer): Promise<{ http: string; ws: string }> {
  if (!server.app.server.listening) await server.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = server.app.server.address() as AddressInfo;
  return { http: `http://127.0.0.1:${port}`, ws: `ws://127.0.0.1:${port}/ws` };
}

export interface ApiResult<T> {
  status: number;
  body: T & { error?: { code: string; message: string } };
}

async function post<T>(server: TestServer, url: string, payload: unknown, headers: Record<string, string> = {}): Promise<ApiResult<T>> {
  const response = await server.app.inject({ method: 'POST', url, payload: payload as object, headers });
  return { status: response.statusCode, body: response.json() as ApiResult<T>['body'] };
}

export const createRoom = (server: TestServer, body: Record<string, unknown> = {}, headers?: Record<string, string>) =>
  post<CreatedRoom>(server, '/api/rooms', { name: 'TV', device: 'screen', ...body }, headers);

export const joinRoom = (server: TestServer, body: Record<string, unknown>, headers?: Record<string, string>) => post<RoomCredentials>(server, '/api/rooms/join', body, headers);

/** Open a room and fail the test when that does not work. */
export async function openRoom(server: TestServer, body: Record<string, unknown> = {}): Promise<CreatedRoom> {
  const created = await createRoom(server, body);
  if (created.status !== 201) throw new Error(`opening a room failed: ${created.status} ${JSON.stringify(created.body)}`);
  return created.body;
}

/** Join as a guest by code and fail the test when that does not work. */
export async function joinAs(server: TestServer, room: CreatedRoom, name: string, extra: Record<string, unknown> = {}): Promise<RoomCredentials> {
  const joined = await joinRoom(server, { code: room.invite.code, name, ...extra });
  if (joined.status !== 200) throw new Error(`joining failed: ${joined.status} ${JSON.stringify(joined.body)}`);
  return joined.body;
}

export type Ack = Extract<ServerMessage, { t: 'ack' }>;

/** One connection of one member. Keeps everything the server sent. */
export class RoomClient {
  readonly messages: ServerMessage[] = [];
  you: RoomYou | null = null;
  state: RoomSnapshot | null = null;
  playback: RoomPlayback | null = null;
  bye: ByeReason | null = null;
  closeCode: number | null = null;
  private nextId = 1;
  private waiters: (() => void)[] = [];
  readonly closed: Promise<number>;

  private constructor(readonly socket: WebSocket) {
    this.closed = new Promise((resolve) => {
      socket.on('close', (code) => {
        this.closeCode = code;
        this.wake();
        resolve(code);
      });
    });
    socket.on('error', () => undefined);
    socket.on('message', (data) => {
      const message = readServerMessage(String(data));
      if (!message) throw new Error(`the server sent a message the reader does not understand: ${String(data).slice(0, 200)}`);
      this.messages.push(message);
      if (message.t === 'welcome') {
        this.you = message.you;
        this.state = message.state;
        this.playback = message.playback;
      } else if (message.t === 'state') this.state = message.state;
      else if (message.t === 'playback') this.playback = message.playback;
      else if (message.t === 'bye') this.bye = message.reason;
      this.wake();
    });
  }

  private wake(): void {
    const waiting = this.waiters;
    this.waiters = [];
    for (const resolve of waiting) resolve();
  }

  /** Open a socket without saying hello. */
  static open(url: string, options: { headers?: Record<string, string>; autoPong?: boolean } = {}): Promise<RoomClient> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, { headers: options.headers, autoPong: options.autoPong ?? true });
      const client = new RoomClient(socket);
      socket.once('open', () => resolve(client));
      socket.once('error', reject);
    });
  }

  /** Connect as a member and wait for the welcome. */
  static async connect(url: string, credentials: { roomId: string; memberId: string; memberKey: string }, options: { autoPong?: boolean } = {}): Promise<RoomClient> {
    const client = await RoomClient.open(url, options);
    client.hello(credentials);
    await client.until(() => client.you !== null || client.closeCode !== null, 'the welcome');
    if (!client.you) throw new Error(`the connection was refused (${client.bye ?? client.closeCode})`);
    return client;
  }

  hello(credentials: { roomId: string; memberId: string; memberKey: string }, version = 1): void {
    this.send({ t: 'hello', v: version, room: credentials.roomId, member: credentials.memberId, key: credentials.memberKey });
  }

  send(message: ClientMessage): void {
    this.socket.send(JSON.stringify(message));
  }

  sendRaw(data: string | Buffer): void {
    this.socket.send(data);
  }

  /** Send a command and wait for its answer. */
  async cmd(command: RoomCommand): Promise<Ack> {
    const id = this.post(command);
    return this.ack(id);
  }

  /** Send a command without waiting. Returns its id. */
  post(command: RoomCommand): number {
    const id = this.nextId++;
    this.send({ t: 'cmd', id, c: command });
    return id;
  }

  async ack(id: number): Promise<Ack> {
    const find = () => this.messages.find((message): message is Ack => message.t === 'ack' && message.id === id);
    await this.until(() => find() !== undefined || this.closeCode !== null, `the answer to command ${id}`);
    const ack = find();
    if (!ack) throw new Error(`the connection closed before command ${id} was answered`);
    return ack;
  }

  /** Wait until something the server sent makes `check` true. */
  async until(check: () => boolean, what = 'a condition', timeoutMs = 5000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!check()) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`timed out waiting for ${what}; last messages: ${JSON.stringify(this.messages.slice(-3)).slice(0, 600)}`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(left, 100));
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  /** Wait for a state the room has reached (revision or any other property). */
  async untilState(check: (state: RoomSnapshot) => boolean, what = 'a room state'): Promise<RoomSnapshot> {
    await this.until(() => this.state !== null && check(this.state), what);
    return this.state!;
  }

  untilRev(rev: number): Promise<RoomSnapshot> {
    return this.untilState((state) => state.rev >= rev, `revision ${rev}`);
  }

  of<T extends ServerMessage['t']>(type: T): Extract<ServerMessage, { t: T }>[] {
    return this.messages.filter((message): message is Extract<ServerMessage, { t: T }> => message.t === type);
  }

  /** Close politely and wait until it is closed. */
  async close(): Promise<void> {
    if (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING) this.socket.close();
    await this.closed;
  }

  /** Vanish without a goodbye (a phone that lost its network). */
  drop(): void {
    this.socket.terminate();
  }
}

/** Names of the songs of a room in play order: the one on screen first. */
export function order(state: RoomSnapshot): string[] {
  return [...(state.queue.current ? [state.queue.current] : []), ...state.queue.items].map((entry) => entry.video.videoId);
}
