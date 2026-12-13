import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import {
  ROOM_ERRORS,
  ROOM_PROTOCOL_VERSION,
  SIGNAL_LIMIT,
  SIGNAL_WINDOW_MS,
  addMember,
  adoptQueue,
  applyRoomCommand,
  canRelaySignal,
  cleanMemberName,
  createRoomRecord,
  normalizeRoomCode,
  pruneOfflineGuests,
  sanitizeRecord,
  toSnapshot,
  touchMember,
  uniqueMemberName,
  type ByeReason,
  type ClientMessage,
  type RoomActor,
  type RoomCommand,
  type RoomDevice,
  type RoomInvite,
  type RoomPlayback,
  type RoomPlaybackStatus,
  type RoomRecord,
  type RoomRole,
  type ServerMessage,
  type StoredMember,
} from '@gk/rooms';
import { AppError } from '@gk/shared-types';
import type { Db } from '../db';
import type { SettingsService } from './settings';

/** One live connection of a member, as the room service sees it (the WebSocket is behind it). */
export interface RoomSocket {
  sendText(text: string): void;
  /** Tell the browser why, then close the connection. */
  close(reason: ByeReason): void;
}

/** What the connection layer calls for a member who said hello. */
export interface RoomSession {
  readonly roomId: string;
  readonly memberId: string;
  receive(message: ClientMessage): void;
  /** The connection is gone, for whatever reason. */
  closed(): void;
}

export interface RoomCredentials {
  roomId: string;
  memberId: string;
  /** Secret of this member; the server keeps only its hash. */
  memberKey: string;
  role: RoomRole;
  device: RoomDevice;
  name: string;
}

export interface CreatedRoom extends RoomCredentials {
  /** Gives host rights to whoever has it. Returned once; the server keeps only its hash. */
  hostToken: string;
  invite: RoomInvite;
}

export interface RoomProblem {
  code: string;
  message: string;
  detail?: unknown;
}

export interface RoomServiceOptions {
  now?: () => number;
  onProblem?: (problem: RoomProblem) => void;
  /** Wrong codes or links one network address may try before it has to wait (default 10). */
  badAttemptLimit?: number;
  badAttemptWindowMs?: number;
  /** A room nobody is connected to leaves the memory after this long; it stays in the database (default 5 min). */
  unloadAfterMs?: number;
  /** Upkeep interval (default 60 s). 0 = no timer (tests call `maintain()` themselves). */
  maintenanceIntervalMs?: number;
}

export interface AdminRoom {
  id: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  members: number;
  /** Connections right now (0 when the room is only in the database). */
  online: number;
  screens: number;
  waiting: number;
  playing: boolean;
}

export const ROOM_PROBLEMS = {
  SAVE_FAILED: 'ROOM_SAVE_FAILED',
  DELETE_FAILED: 'ROOM_DELETE_FAILED',
  MAINTENANCE_FAILED: 'ROOM_MAINTENANCE_FAILED',
} as const;

interface LiveRoom {
  record: RoomRecord;
  code: string;
  joinToken: string;
  hostTokenHash: string;
  expiresAt: number;
  /** `expires_at` as last written, so that keeping a busy room alive is not a write per minute. */
  storedExpiresAt: number;
  connections: Map<string, RoomSocket>;
  /** The screen whose player reports are passed on to the remotes. */
  primaryScreen: string | null;
  playback: { entryId: string | null; status: RoomPlaybackStatus; positionSec: number; rate: number; at: number } | null;
  dirty: boolean;
  saving: Promise<void> | null;
  broadcastQueued: boolean;
  /** Since when nobody is connected. */
  emptySince: number | null;
  ended: boolean;
  /** Per member: signals passed on in the current window (M09). */
  signals: Map<string, { count: number; resetAt: number }>;
  signalChain: Promise<void>;
}

interface RoomRow extends Record<string, unknown> {
  id: string;
  code: string;
  join_token: string;
  host_token_hash: string;
  state: unknown;
  expires_at: Date;
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const newToken = (): string => randomBytes(16).toString('base64url');
const newCode = (): string => String(randomInt(0, 100_000_000)).padStart(8, '0');
const NO_ONE: ReadonlySet<string> = new Set();

function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length || a.length !== 64) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

const roomError = (code: string, message: string, status: number, retryable = false): AppError => new AppError(code, message, { module: 'M08', status, retryable });

/**
 * M07 / M08 — rooms.
 *
 * The rooms people are connected to live in the memory of this one server process, which makes
 * it the single authority (work order §6, §10): messages are applied one at a time in the order
 * they arrive, and after every accepted change everyone gets the whole new state. Every change is
 * also written to the database (latest state wins, one write at a time per room), so a restarted
 * server picks the rooms up again when the browsers reconnect.
 */
export class RoomService {
  private readonly rooms = new Map<string, LiveRoom>();
  private readonly byCode = new Map<string, string>();
  private readonly byToken = new Map<string, string>();
  private readonly loading = new Map<string, Promise<LiveRoom | null>>();
  /** Rooms that ended but whose row could not be deleted yet: they stay refused and are deleted later. */
  private readonly tombstones = new Set<string>();
  private readonly badAttempts = new Map<string, { count: number; resetAt: number }>();
  private readonly now: () => number;
  private readonly onProblem: (problem: RoomProblem) => void;
  private readonly badAttemptLimit: number;
  private readonly badAttemptWindowMs: number;
  private readonly unloadAfterMs: number;
  private idleMs = 12 * 60 * 60 * 1000;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
    options: RoomServiceOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.onProblem = options.onProblem ?? (() => undefined);
    this.badAttemptLimit = options.badAttemptLimit ?? 10;
    this.badAttemptWindowMs = options.badAttemptWindowMs ?? 10 * 60 * 1000;
    this.unloadAfterMs = options.unloadAfterMs ?? 5 * 60 * 1000;
    const interval = options.maintenanceIntervalMs ?? 60_000;
    if (interval > 0) {
      this.timer = setInterval(() => void this.maintain(), interval);
      this.timer.unref();
    }
  }

  // ---- opening and joining (HTTP) ----------------------------------------------------------

  async create(input: { name: string; device: RoomDevice; queue?: unknown; display?: unknown }): Promise<CreatedRoom> {
    const config = await this.settings.get('rooms.config');
    this.idleMs = config.idleHours * 60 * 60 * 1000;
    const now = this.now();
    const name = cleanMemberName(input.name);
    if (!name) throw roomError(ROOM_ERRORS.ROOM_INVALID_NAME, 'A name is needed', 400);

    const count = (await this.db.query<{ count: number }>('SELECT count(*)::int AS count FROM rooms WHERE expires_at > $1', [new Date(now)]))[0]?.count ?? 0;
    if (count >= config.maxRooms) throw roomError(ROOM_ERRORS.ROOM_LIMIT_REACHED, 'The server holds as many rooms as it may', 503, true);

    const id = `r_${randomBytes(8).toString('hex')}`;
    const memberId = `m_${randomBytes(6).toString('hex')}`;
    const memberKey = newToken();
    const hostToken = newToken();
    const joinToken = newToken();

    const empty = createRoomRecord({ id, now, queue: input.queue, display: input.display, permissions: config.guestPermissions });
    const added = addMember(empty, { id: memberId, name, role: 'host', device: input.device, keyHash: sha256(memberKey) }, now, { maxMembers: config.maxMembers, online: NO_ONE });
    if (!added.ok) throw roomError(added.error, 'The room could not be opened', 400);
    // The songs the opener brought are theirs; the song on screen keeps its id, so it keeps playing.
    const record: RoomRecord = { ...added.record, queue: adoptQueue(added.record.queue, { id: memberId, name: added.member.name }) };

    const expiresAt = now + this.idleMs;
    const code = await this.insert(record, joinToken, sha256(hostToken), now, expiresAt);
    const room: LiveRoom = {
      record,
      code,
      joinToken,
      hostTokenHash: sha256(hostToken),
      expiresAt,
      storedExpiresAt: expiresAt,
      connections: new Map(),
      signals: new Map(),
      signalChain: Promise.resolve(),
      primaryScreen: null,
      playback: null,
      dirty: false,
      saving: null,
      broadcastQueued: false,
      emptySince: now,
      ended: false,
    };
    this.register(room);
    return { roomId: id, memberId, memberKey, role: 'host', device: input.device, name: added.member.name, hostToken, invite: { code, token: joinToken } };
  }

  /** Store a new room under a code nobody else has. Returns the code. */
  private async insert(record: RoomRecord, joinToken: string, hostTokenHash: string, now: number, expiresAt: number): Promise<string> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const code = newCode();
      if (this.byCode.has(code)) continue;
      if ((await this.db.query('SELECT 1 AS taken FROM rooms WHERE code = $1', [code])).length > 0) continue;
      try {
        await this.db.query(
          `INSERT INTO rooms (id, code, join_token, host_token_hash, state, rev, created_at, updated_at, expires_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $7, $8)`,
          [record.id, code, joinToken, hostTokenHash, JSON.stringify(record), record.rev, new Date(now), new Date(expiresAt)],
        );
        return code;
      } catch (error) {
        // Someone took the code between the check and the insert: try another one. Anything else is a real failure.
        if ((await this.db.query('SELECT 1 AS taken FROM rooms WHERE code = $1', [code])).length === 0) throw error;
      }
    }
    throw roomError(ROOM_ERRORS.ROOM_LIMIT_REACHED, 'No free room code was found', 503, true);
  }

  /**
   * Join with what the TV shows (code or QR link) or with the host link. `address` is the network
   * address of the caller: wrong codes are counted per address.
   */
  async join(
    input: { code?: string; token?: string; hostToken?: string; name: string; device: RoomDevice; resume?: { room: string; member: string; key: string } },
    address: string,
  ): Promise<RoomCredentials> {
    const now = this.now();
    const attempts = this.badAttempts.get(address);
    if (attempts && attempts.resetAt > now && attempts.count >= this.badAttemptLimit) {
      throw roomError(ROOM_ERRORS.ROOM_TOO_MANY_ATTEMPTS, 'Too many wrong codes; try again later', 429, true);
    }
    const name = cleanMemberName(input.name);
    if (!name) throw roomError(ROOM_ERRORS.ROOM_INVALID_NAME, 'A name is needed', 400);

    const asHost = input.hostToken !== undefined;
    const room = await this.find(input);
    if (!room) {
      this.noteBadAttempt(address, now);
      // One answer for "wrong code", "ended" and "expired": nothing about other rooms is given away.
      throw roomError(ROOM_ERRORS.ROOM_NOT_FOUND, 'No room with this code or link', 404);
    }
    const role: RoomRole = asHost ? 'host' : 'guest';
    if (input.device === 'screen' && role !== 'host') throw roomError(ROOM_ERRORS.ROOM_FORBIDDEN, 'Only the host can show the video', 403);

    const config = await this.settings.get('rooms.config');
    this.idleMs = config.idleHours * 60 * 60 * 1000;

    // The browser already has a place in this room (scanned the code twice, reloaded): continue it.
    const resume = input.resume && input.resume.room === room.record.id ? input.resume : null;
    const known = resume ? room.record.members.find((member) => member.id === resume.member && sameHash(member.keyHash, sha256(resume.key))) : undefined;
    if (known && resume) {
      const next: StoredMember = {
        ...known,
        name: uniqueMemberName(room.record.members, name, known.id),
        role: asHost ? 'host' : known.role,
        device: asHost || known.role === 'host' ? input.device : 'remote',
        lastSeenAt: now,
      };
      const changed = next.name !== known.name || next.role !== known.role || next.device !== known.device;
      room.record = { ...room.record, members: room.record.members.map((member) => (member.id === known.id ? next : member)), rev: room.record.rev + (changed ? 1 : 0) };
      this.touch(room, now);
      this.markDirty(room);
      if (changed) this.queueBroadcast(room);
      return { roomId: room.record.id, memberId: next.id, memberKey: resume.key, role: next.role, device: next.device, name: next.name };
    }

    const memberId = `m_${randomBytes(6).toString('hex')}`;
    const memberKey = newToken();
    const added = addMember(room.record, { id: memberId, name, role, device: input.device, keyHash: sha256(memberKey) }, now, { maxMembers: config.maxMembers, online: new Set(room.connections.keys()) });
    if (!added.ok) throw roomError(added.error, added.error === ROOM_ERRORS.ROOM_FULL ? 'The room is full' : 'Joining was refused', added.error === ROOM_ERRORS.ROOM_FULL ? 409 : 400);
    room.record = added.record;
    this.touch(room, now);
    this.markDirty(room);
    this.queueBroadcast(room);
    return { roomId: room.record.id, memberId, memberKey, role, device: input.device, name: added.member.name };
  }

  private noteBadAttempt(address: string, now: number): void {
    const entry = this.badAttempts.get(address);
    if (entry && entry.resetAt > now) entry.count += 1;
    else this.badAttempts.set(address, { count: 1, resetAt: now + this.badAttemptWindowMs });
    // Bounded memory, whatever happens.
    if (this.badAttempts.size > 20_000) {
      for (const [key, value] of this.badAttempts) if (value.resetAt <= now) this.badAttempts.delete(key);
      if (this.badAttempts.size > 20_000) this.badAttempts.clear();
    }
  }

  /** The room a code, a guest link or a host link leads to. */
  private async find(input: { code?: string; token?: string; hostToken?: string }): Promise<LiveRoom | null> {
    let id: string | undefined;
    if (input.code !== undefined) {
      const code = normalizeRoomCode(input.code);
      if (!code) return null;
      id = this.byCode.get(code) ?? (await this.db.query<{ id: string }>('SELECT id FROM rooms WHERE code = $1 AND expires_at > $2', [code, new Date(this.now())]))[0]?.id;
      const room = id ? await this.room(id) : null;
      // A room in memory is the truth; a row that still carries an old code is not.
      return room && room.code === code ? room : null;
    }
    if (input.token !== undefined) {
      id = this.byToken.get(input.token) ?? (await this.db.query<{ id: string }>('SELECT id FROM rooms WHERE join_token = $1 AND expires_at > $2', [input.token, new Date(this.now())]))[0]?.id;
      const room = id ? await this.room(id) : null;
      return room && room.joinToken === input.token ? room : null;
    }
    if (input.hostToken !== undefined) {
      const hash = sha256(input.hostToken);
      id = [...this.rooms.values()].find((room) => sameHash(room.hostTokenHash, hash))?.record.id;
      id ??= (await this.db.query<{ id: string }>('SELECT id FROM rooms WHERE host_token_hash = $1 AND expires_at > $2', [hash, new Date(this.now())]))[0]?.id;
      const room = id ? await this.room(id) : null;
      return room && sameHash(room.hostTokenHash, hash) ? room : null;
    }
    return null;
  }

  // ---- memory and database -------------------------------------------------------------------

  private register(room: LiveRoom): void {
    this.rooms.set(room.record.id, room);
    this.byCode.set(room.code, room.record.id);
    this.byToken.set(room.joinToken, room.record.id);
  }

  private forget(room: LiveRoom): void {
    this.rooms.delete(room.record.id);
    if (this.byCode.get(room.code) === room.record.id) this.byCode.delete(room.code);
    if (this.byToken.get(room.joinToken) === room.record.id) this.byToken.delete(room.joinToken);
  }

  /** The room with this id: from memory, or read back from the database (after a restart). */
  private async room(id: string): Promise<LiveRoom | null> {
    if (this.stopped || this.tombstones.has(id)) return null;
    const live = this.rooms.get(id);
    if (live) return live.ended ? null : live;
    const pending = this.loading.get(id);
    if (pending) return pending;
    const load = this.load(id).finally(() => this.loading.delete(id));
    this.loading.set(id, load);
    return load;
  }

  private async load(id: string): Promise<LiveRoom | null> {
    const now = this.now();
    const row = (await this.db.query<RoomRow>('SELECT id, code, join_token, host_token_hash, state, expires_at FROM rooms WHERE id = $1 AND expires_at > $2', [id, new Date(now)]))[0];
    if (!row || this.stopped || this.tombstones.has(id)) return null;
    const record = sanitizeRecord(row.state, row.id);
    if (!record) {
      this.onProblem({ code: ROOM_PROBLEMS.SAVE_FAILED, message: 'A stored room could not be read and was skipped', detail: { room: id } });
      return null;
    }
    const expiresAt = new Date(row.expires_at).getTime();
    const room: LiveRoom = {
      record,
      code: row.code,
      joinToken: row.join_token,
      hostTokenHash: row.host_token_hash,
      expiresAt,
      storedExpiresAt: expiresAt,
      connections: new Map(),
      signals: new Map(),
      signalChain: Promise.resolve(),
      primaryScreen: null,
      playback: null,
      dirty: false,
      saving: null,
      broadcastQueued: false,
      emptySince: now,
      ended: false,
    };
    this.register(room);
    return room;
  }

  /** Something happened in the room: it lives on for another idle period. */
  private touch(room: LiveRoom, now: number): void {
    room.expiresAt = now + this.idleMs;
  }

  private markDirty(room: LiveRoom): void {
    room.dirty = true;
    void this.save(room);
  }

  /** Write the latest state. One write at a time per room; changes made meanwhile are written right after. */
  private save(room: LiveRoom): Promise<void> {
    if (room.saving) return room.saving;
    room.saving = (async () => {
      try {
        while (room.dirty && !room.ended) {
          room.dirty = false;
          const expiresAt = room.expiresAt;
          try {
            await this.db.query('UPDATE rooms SET code = $2, join_token = $3, state = $4::jsonb, rev = $5, updated_at = $6, expires_at = $7 WHERE id = $1', [
              room.record.id,
              room.code,
              room.joinToken,
              JSON.stringify(room.record),
              room.record.rev,
              new Date(this.now()),
              new Date(expiresAt),
            ]);
            room.storedExpiresAt = expiresAt;
          } catch (error) {
            // Kept in memory and written again with the next change or the next upkeep run.
            room.dirty = true;
            this.onProblem({ code: ROOM_PROBLEMS.SAVE_FAILED, message: 'A room could not be saved', detail: { room: room.record.id, error: (error as Error).message } });
            return;
          }
        }
      } finally {
        room.saving = null;
      }
    })();
    return room.saving;
  }

  /** Wait until every change made so far is in the database (shutdown, tests). */
  async flush(): Promise<void> {
    for (let round = 0; round < 3; round += 1) {
      const pending = [...this.rooms.values()].filter((room) => room.dirty || room.saving).map((room) => room.saving ?? this.save(room));
      if (pending.length === 0) return;
      await Promise.all(pending);
    }
  }

  // ---- broadcasting ---------------------------------------------------------------------------

  private online(room: LiveRoom): ReadonlySet<string> {
    return new Set(room.connections.keys());
  }

  private snapshotText(room: LiveRoom): string {
    const message: ServerMessage = { t: 'state', state: toSnapshot(room.record, { code: room.code, token: room.joinToken }, this.online(room)) };
    return JSON.stringify(message);
  }

  /** Everyone gets the new state — once per turn of the event loop, however many changes it brought. */
  private queueBroadcast(room: LiveRoom): void {
    if (room.broadcastQueued || room.ended) return;
    room.broadcastQueued = true;
    setImmediate(() => {
      room.broadcastQueued = false;
      if (room.ended || room.connections.size === 0) return;
      const text = this.snapshotText(room);
      for (const socket of room.connections.values()) socket.sendText(text);
    });
  }

  private playbackOf(room: LiveRoom): RoomPlayback | null {
    const playback = room.playback;
    if (!playback) return null;
    return { entryId: playback.entryId, status: playback.status, positionSec: playback.positionSec, rate: playback.rate, ageMs: Math.max(0, this.now() - playback.at) };
  }

  private broadcastPlayback(room: LiveRoom, except?: string): void {
    const message: ServerMessage = { t: 'playback', playback: this.playbackOf(room) };
    const text = JSON.stringify(message);
    for (const [memberId, socket] of room.connections) if (memberId !== except) socket.sendText(text);
  }

  private screens(room: LiveRoom): string[] {
    return room.record.members.filter((member) => member.device === 'screen' && room.connections.has(member.id)).map((member) => member.id);
  }

  // ---- connections (WebSocket) ----------------------------------------------------------------

  /**
   * A browser said hello. Returns the session of that member, or null when the room or the key
   * is not valid (one answer for both).
   */
  async connect(hello: { v: number; room: string; member: string; key: string }, socket: RoomSocket): Promise<RoomSession | null> {
    if (hello.v !== ROOM_PROTOCOL_VERSION) return null;
    const room = await this.room(hello.room);
    if (!room || room.ended) return null;
    const member = room.record.members.find((item) => item.id === hello.member);
    if (!member || !sameHash(member.keyHash, sha256(hello.key))) return null;

    // The same member twice (another tab, or a connection the network forgot): the newest one counts.
    const previous = room.connections.get(member.id);
    if (previous) previous.close('replaced');
    room.connections.set(member.id, socket);
    room.emptySince = null;
    const now = this.now();
    // Who is connected is part of what members see, so it counts as a change (a new revision).
    room.record = { ...touchMember(room.record, member.id, now), rev: room.record.rev + (previous ? 0 : 1) };
    this.touch(room, now);
    if (member.device === 'screen' && (!room.primaryScreen || !room.connections.has(room.primaryScreen))) {
      room.primaryScreen = member.id;
      room.playback = null;
    }

    const welcome: ServerMessage = {
      t: 'welcome',
      you: { id: member.id, name: member.name, role: member.role, device: member.device },
      state: toSnapshot(room.record, { code: room.code, token: room.joinToken }, this.online(room)),
      playback: this.playbackOf(room),
    };
    socket.sendText(JSON.stringify(welcome));
    this.queueBroadcast(room);
    this.markDirty(room);

    const memberId = member.id;
    return {
      roomId: room.record.id,
      memberId,
      receive: (message) => this.receive(room, memberId, socket, message),
      closed: () => this.disconnected(room, memberId, socket),
    };
  }

  private disconnected(room: LiveRoom, memberId: string, socket: RoomSocket): void {
    if (room.connections.get(memberId) !== socket) return;
    room.connections.delete(memberId);
    room.signals.delete(memberId);
    if (room.ended) return;
    const now = this.now();
    room.record = { ...touchMember(room.record, memberId, now), rev: room.record.rev + 1 };
    if (room.primaryScreen === memberId) {
      room.primaryScreen = this.screens(room)[0] ?? null;
      room.playback = null;
      this.broadcastPlayback(room);
    }
    if (room.connections.size === 0) room.emptySince = now;
    this.queueBroadcast(room);
    this.markDirty(room);
  }

  private receive(room: LiveRoom, memberId: string, socket: RoomSocket, message: ClientMessage): void {
    if (room.ended || room.connections.get(memberId) !== socket) return;
    const member = room.record.members.find((item) => item.id === memberId);
    if (!member) {
      socket.close('unauthorized');
      return;
    }
    switch (message.t) {
      case 'ping':
        socket.sendText('{"t":"pong"}');
        return;
      case 'report':
        // Only the screen that is "the" screen of the room is listened to.
        if (member.device !== 'screen' || room.primaryScreen !== memberId) return;
        room.playback = { entryId: message.entryId, status: message.status, positionSec: message.positionSec, rate: message.rate, at: this.now() };
        this.broadcastPlayback(room, memberId);
        return;
      case 'cmd':
        this.command(room, { id: member.id, name: member.name, role: member.role, device: member.device }, socket, message.id, message.c);
        return;
      case 'signal':
        // One after the other: an answer must not overtake its offer, nor a candidate its answer.
        room.signalChain = room.signalChain.then(() => this.relaySignal(room, memberId, socket, message)).catch(() => {});
        return;
      case 'hello':
        socket.close('invalid');
        return;
    }
  }

  /**
   * M09: pass a connection-setup message on to one other member, unread. Only between a phone and
   * a screen of the same room, only while the operator has the microphone switched on, and only
   * so many per member. What does not qualify is dropped without an answer.
   */
  private async relaySignal(room: LiveRoom, memberId: string, socket: RoomSocket, message: Extract<ClientMessage, { t: 'signal' }>): Promise<void> {
    const features = await this.settings.get('features');
    if (!features.microphone || room.ended || room.connections.get(memberId) !== socket) return;
    const from = room.record.members.find((item) => item.id === memberId);
    const target = room.record.members.find((item) => item.id === message.to);
    if (!from || !canRelaySignal(from, target ? { id: target.id, device: target.device, online: room.connections.has(target.id) } : undefined)) return;
    const now = this.now();
    const used = room.signals.get(memberId);
    if (!used || used.resetAt <= now) room.signals.set(memberId, { count: 1, resetAt: now + SIGNAL_WINDOW_MS });
    else if (used.count >= SIGNAL_LIMIT) return;
    else used.count += 1;
    room.connections.get(message.to)?.sendText(JSON.stringify({ t: 'signal', from: memberId, kind: message.kind, data: message.data } satisfies ServerMessage));
  }

  private command(room: LiveRoom, actor: RoomActor, socket: RoomSocket, id: number, command: RoomCommand): void {
    const refuse = (error: string) => socket.sendText(JSON.stringify({ t: 'ack', id, ok: false, error } satisfies ServerMessage));
    const accept = () => socket.sendText(JSON.stringify({ t: 'ack', id, ok: true, rev: room.record.rev } satisfies ServerMessage));
    const now = this.now();

    const result = applyRoomCommand(room.record, actor, command, now);
    if (!result.ok) {
      refuse(result.error);
      return;
    }

    for (const effect of result.effects) {
      if (effect.type === 'transport') {
        const screens = this.screens(room);
        if (screens.length === 0) {
          refuse(ROOM_ERRORS.ROOM_NO_SCREEN);
          return;
        }
        const text = JSON.stringify({ t: 'transport', action: effect.action, ...(effect.positionSec !== undefined ? { positionSec: effect.positionSec } : {}) } satisfies ServerMessage);
        for (const screen of screens) room.connections.get(screen)?.sendText(text);
      } else if (effect.type === 'rotateInvite') {
        void this.rotateInvite(room).then(
          () => accept(),
          (error: unknown) => {
            this.onProblem({ code: ROOM_PROBLEMS.SAVE_FAILED, message: 'A new invitation could not be stored', detail: { room: room.record.id, error: (error as Error).message } });
            refuse('INTERNAL_ERROR');
          },
        );
        return;
      } else if (effect.type === 'end') {
        accept();
        void this.end(room, 'ended');
        return;
      }
    }

    if (result.record !== room.record) {
      room.record = result.record;
      this.touch(room, now);
      this.markDirty(room);
      this.queueBroadcast(room);
    }
    accept();

    for (const effect of result.effects) {
      if (effect.type !== 'memberRemoved') continue;
      // The key of a removed member is gone with the member; the connection goes too.
      const gone = room.connections.get(effect.memberId);
      room.connections.delete(effect.memberId);
      gone?.close(effect.reason);
      if (room.primaryScreen === effect.memberId) {
        room.primaryScreen = this.screens(room)[0] ?? null;
        room.playback = null;
        this.broadcastPlayback(room);
      }
      if (room.connections.size === 0) room.emptySince = now;
    }
  }

  /** New code and link. They are stored before they are announced, so an old one never works again after the answer. */
  private async rotateInvite(room: LiveRoom): Promise<void> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const code = newCode();
      const token = newToken();
      if (this.byCode.has(code)) continue;
      if ((await this.db.query('SELECT 1 AS taken FROM rooms WHERE code = $1', [code])).length > 0) continue;
      try {
        await this.db.query('UPDATE rooms SET code = $2, join_token = $3 WHERE id = $1', [room.record.id, code, token]);
      } catch (error) {
        if ((await this.db.query('SELECT 1 AS taken FROM rooms WHERE code = $1', [code])).length === 0) throw error;
        continue;
      }
      if (room.ended) return;
      if (this.byCode.get(room.code) === room.record.id) this.byCode.delete(room.code);
      if (this.byToken.get(room.joinToken) === room.record.id) this.byToken.delete(room.joinToken);
      room.code = code;
      room.joinToken = token;
      this.byCode.set(code, room.record.id);
      this.byToken.set(token, room.record.id);
      room.record = { ...room.record, rev: room.record.rev + 1 };
      this.touch(room, this.now());
      this.markDirty(room);
      this.queueBroadcast(room);
      return;
    }
    throw new Error('no free room code');
  }

  /** End a room for everyone: connections close, the row is deleted, code, links and keys stop working. */
  private async end(room: LiveRoom, reason: ByeReason): Promise<void> {
    if (room.ended) return;
    room.ended = true;
    this.forget(room);
    this.tombstones.add(room.record.id);
    for (const socket of room.connections.values()) socket.close(reason);
    room.connections.clear();
    await room.saving?.catch(() => undefined);
    await this.deleteRow(room.record.id);
  }

  private async deleteRow(id: string): Promise<void> {
    try {
      await this.db.query('DELETE FROM rooms WHERE id = $1', [id]);
      this.tombstones.delete(id);
    } catch (error) {
      // Still refused through the tombstone; deleted by the next upkeep run.
      this.onProblem({ code: ROOM_PROBLEMS.DELETE_FAILED, message: 'An ended room could not be deleted yet', detail: { room: id, error: (error as Error).message } });
    }
  }

  // ---- upkeep ---------------------------------------------------------------------------------

  /** Expire unused rooms, keep used ones alive, forget guests who are long gone, retry failed writes. */
  async maintain(): Promise<void> {
    if (this.stopped) return;
    try {
      const [config, features] = await Promise.all([this.settings.get('rooms.config'), this.settings.get('features')]);
      this.idleMs = config.idleHours * 60 * 60 * 1000;
      const now = this.now();
      for (const id of [...this.tombstones]) await this.deleteRow(id);

      for (const room of [...this.rooms.values()]) {
        if (room.ended) continue;
        if (!features.rooms) {
          // The operator switched rooms off: nobody stays connected. The rooms themselves expire as usual.
          for (const socket of room.connections.values()) socket.close('disabled');
          room.connections.clear();
          room.primaryScreen = null;
          room.playback = null;
          room.emptySince ??= now;
        }
        if (room.connections.size > 0) {
          this.touch(room, now);
          const pruned = pruneOfflineGuests(room.record, this.online(room), now);
          if (pruned !== room.record) {
            room.record = pruned;
            this.queueBroadcast(room);
            this.markDirty(room);
          } else if (room.expiresAt - room.storedExpiresAt > this.idleMs / 4) {
            this.markDirty(room);
          }
          continue;
        }
        if (room.expiresAt <= now) {
          await this.end(room, 'ended');
          continue;
        }
        if (room.dirty && !room.saving) void this.save(room);
        if (room.emptySince !== null && now - room.emptySince >= this.unloadAfterMs && !room.dirty && !room.saving) this.forget(room);
      }
      // Rooms that are only in the database. A room held in memory decides for itself above: its
      // stored expiry can lag behind (it is saved in the background), and a room in use must never
      // lose its row because of that.
      const loaded = [...this.rooms.values()].filter((room) => !room.ended).map((room) => room.record.id);
      await this.db.query('DELETE FROM rooms WHERE expires_at <= $1 AND NOT (id = ANY($2::text[]))', [new Date(now), loaded]);
      for (const [address, entry] of this.badAttempts) if (entry.resetAt <= now) this.badAttempts.delete(address);
    } catch (error) {
      this.onProblem({ code: ROOM_PROBLEMS.MAINTENANCE_FAILED, message: 'Room upkeep failed', detail: { error: (error as Error).message } });
    }
  }

  // ---- operator -------------------------------------------------------------------------------

  /** Wrong codes or links one network address may try, as in effect now. */
  get wrongCodePolicy(): { limit: number; windowMinutes: number } {
    return { limit: this.badAttemptLimit, windowMinutes: Math.round(this.badAttemptWindowMs / 60_000) };
  }

  async adminList(limit = 200): Promise<{ total: number; connections: number; rooms: AdminRoom[] }> {
    const now = this.now();
    const rows = await this.db.query<{ id: string; created_at: Date; updated_at: Date; expires_at: Date; members: number; waiting: number; playing: boolean }>(
      `SELECT id, created_at, updated_at, expires_at,
              COALESCE(jsonb_array_length(state->'members'), 0)::int AS members,
              COALESCE(jsonb_array_length(state->'queue'->'items'), 0)::int AS waiting,
              ((state->'queue'->>'current') IS NOT NULL) AS playing
         FROM rooms WHERE expires_at > $1 ORDER BY updated_at DESC LIMIT $2`,
      [new Date(now), limit],
    );
    const total = (await this.db.query<{ count: number }>('SELECT count(*)::int AS count FROM rooms WHERE expires_at > $1', [new Date(now)]))[0]?.count ?? 0;
    let connections = 0;
    for (const room of this.rooms.values()) connections += room.connections.size;
    return {
      total,
      connections,
      rooms: rows
        .filter((row) => !this.tombstones.has(row.id))
        .map((row) => {
          const live = this.rooms.get(row.id);
          return {
            id: row.id,
            createdAt: new Date(row.created_at).toISOString(),
            updatedAt: new Date(row.updated_at).toISOString(),
            expiresAt: new Date(live ? live.expiresAt : row.expires_at).toISOString(),
            members: live ? live.record.members.length : row.members,
            online: live ? live.connections.size : 0,
            screens: live ? this.screens(live).length : 0,
            waiting: live ? live.record.queue.items.length : row.waiting,
            playing: live ? live.record.queue.current !== null : row.playing === true,
          };
        }),
    };
  }

  /** The operator ends a room (abuse, clean-up). Returns false when there is no such room. */
  async adminEnd(id: string): Promise<boolean> {
    const room = await this.room(id);
    if (!room) return false;
    await this.end(room, 'ended');
    return true;
  }

  /** Stop: connections are told the server is going away, and everything is written. */
  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const room of this.rooms.values()) {
      for (const socket of room.connections.values()) socket.close('shutdown');
      room.connections.clear();
    }
    await this.flush();
    this.stopped = true;
  }
}
