'use client';

import { create } from 'zustand';
import { QUEUE_ERRORS, createQueueState, type QueueCommand, type QueueState } from '@gk/queue';
import {
  ALL_RIGHTS,
  MEMBER_ID_PATTERN,
  ROOM_DEVICES,
  ROOM_ID_PATTERN,
  ROOM_ROLES,
  ROOM_SOCKET_PATH,
  ROOM_TOKEN_PATTERN,
  authorize,
  rightsOf,
  toClientQueueCommand,
  type ByeReason,
  type InviteLink,
  type RoomCommand,
  type RoomDevice,
  type RoomDisplay,
  type RoomMember,
  type RoomPlayback,
  type RoomPlaybackStatus,
  type RoomRights,
  type RoomRole,
  type RoomSnapshot,
  type SignalKind,
  type TransportAction,
} from '@gk/rooms';
import { isAppError } from '@gk/shared-types';
import { CONNECTION_ERRORS, createRoomConnection, estimatePosition, type CommandResult, type ConnectionStatus, type RoomConnection } from '@gk/tv-remote';
import { readJson, writeJson } from '@gk/user-prefs';
import { api } from '@/lib/api';
import { wsUrl } from '@/lib/env';
import { browserStore } from './prefs';
import { SESSION_ERRORS, setRoomBridge, useSession } from './session';

/**
 * M07 / M08 — the room this page is in (work order §9, §10).
 *
 * Three kinds of pages use rooms, and each keeps its own place so that one browser can have a TV
 * tab and a remote tab open at the same time:
 *  - `stage`   the start screen: sings alone until it opens a room, then it is the room's screen;
 *  - `tv`      the TV screen: always the screen of a room;
 *  - `remote`  the phone remote: always a guest or a second device of the host, never plays video.
 *
 * The server is the authority. This store holds the latest state it sent and the connection that
 * keeps it up to date; the queue itself is mirrored into `useSession` so that every panel of the
 * start screen works unchanged.
 */
export type RoomPageKind = 'stage' | 'tv' | 'remote';

const STORAGE_KEYS: Record<RoomPageKind, string> = { stage: 'gk.room.stage.v1', tv: 'gk.room.tv.v1', remote: 'gk.room.remote.v1' };

/** A place in a room, as this browser keeps it between visits. */
interface SavedRoom {
  roomId: string;
  memberId: string;
  /** Secret of this member. */
  memberKey: string;
  /** Only in the browser that opened the room, or one that used the host link. */
  hostToken: string | null;
  name: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isToken = (value: unknown): value is string => typeof value === 'string' && ROOM_TOKEN_PATTERN.test(value);

function readPlace(raw: unknown): SavedRoom | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.roomId !== 'string' || !ROOM_ID_PATTERN.test(raw.roomId)) return null;
  if (typeof raw.memberId !== 'string' || !MEMBER_ID_PATTERN.test(raw.memberId)) return null;
  if (!isToken(raw.memberKey)) return null;
  return { roomId: raw.roomId, memberId: raw.memberId, memberKey: raw.memberKey, hostToken: isToken(raw.hostToken) ? raw.hostToken : null, name: typeof raw.name === 'string' ? raw.name.slice(0, 40) : '' };
}

function readSaved(kind: RoomPageKind): SavedRoom | null {
  const raw = readJson(browserStore(), STORAGE_KEYS[kind]);
  return isRecord(raw) && raw.v === 1 ? readPlace(raw) : null;
}

function writeSaved(kind: RoomPageKind, saved: SavedRoom): void {
  writeJson(browserStore(), STORAGE_KEYS[kind], { v: 1, ...saved });
}

function clearSaved(kind: RoomPageKind): void {
  browserStore().removeItem(STORAGE_KEYS[kind]);
}

/**
 *  idle      not in a room
 *  starting  opening, joining or coming back: waiting for the server's first state
 *  active    in a room (the connection may be down for a moment — see `connection`)
 *  closed    the room is over for this page; `closedReason` says why (TV and remote pages)
 */
export type RoomPhase = 'idle' | 'starting' | 'active' | 'closed';

/** Something the person should be told (shown as a message by `RoomRuntime`). */
export type RoomNotice = { type: 'failed'; error: string } | { type: 'closed'; reason: ByeReason; kind: RoomPageKind };

let notifier: ((notice: RoomNotice) => void) | null = null;
export function setRoomNotifier(next: ((notice: RoomNotice) => void) | null): void {
  notifier = next;
}

/** Screens: what to do with the player when a member asks for play / pause / restart / seek. */
/** M09: what the microphone code does with another member's connection-setup messages. */
let signalHandler: ((from: string, kind: SignalKind, data: string) => void) | null = null;
export function setSignalHandler(next: ((from: string, kind: SignalKind, data: string) => void) | null): void {
  signalHandler = next;
}
const signalListeners = new Set<(from: string, kind: SignalKind, data: string) => void>();
/** Also hear the messages of other members (the singing score, D-254). Returns how to stop. */
export function onSignal(listener: (from: string, kind: SignalKind, data: string) => void): () => void {
  signalListeners.add(listener);
  return () => void signalListeners.delete(listener);
}
/** M09: send a connection-setup message to one member of the room. False when not connected. */
export function sendSignal(to: string, kind: SignalKind, data: string): boolean {
  return live ? live.signal(to, kind, data) : false;
}

let transportHandler: ((action: TransportAction, positionSec?: number) => void) | null = null;
export function setTransportHandler(next: ((action: TransportAction, positionSec?: number) => void) | null): void {
  transportHandler = next;
}

/** After these the place is gone for good; the others leave it stored (another tab uses it, or it may work again later). */
const FORGET_AFTER: readonly ByeReason[] = ['ended', 'kicked', 'left', 'unauthorized'];

interface RoomStore {
  kind: RoomPageKind | null;
  phase: RoomPhase;
  connection: ConnectionStatus | null;
  roomId: string | null;
  memberId: string | null;
  /** Lets this browser show the host link. */
  hostToken: string | null;
  snapshot: RoomSnapshot | null;
  /** This browser's member, as the latest state has it. */
  me: RoomMember | null;
  /** What the controls of this page may offer (everything while singing alone). */
  rights: RoomRights;
  /** What the screen's player last reported, and this device's clock when that arrived. */
  playback: RoomPlayback | null;
  playbackAt: number;
  closedReason: ByeReason | null;
  /** Why opening or joining failed (an error code), until the next attempt. */
  failure: string | null;

  /** Say which page this is. Returns true when this browser has a place in a room to come back to. */
  init: (kind: RoomPageKind) => boolean;
  /** Come back to the room this browser was in. */
  resume: () => boolean;
  /** Open a room; this browser becomes its host. */
  create: (input: { name: string; device?: RoomDevice; queue?: QueueState; display?: Partial<RoomDisplay> }) => Promise<boolean>;
  /** Join with a code, or with the link of a QR code. */
  join: (input: { code?: string; link?: InviteLink; name: string; device?: RoomDevice }) => Promise<boolean>;
  send: (command: RoomCommand) => Promise<CommandResult>;
  /** Screens: tell the room what the player is doing. */
  report: (report: { entryId: string | null; status: RoomPlaybackStatus; positionSec: number; rate: number }) => void;
  /** Leave the room (it goes on for the others). */
  leave: () => Promise<boolean>;
  /** Host: end the room for everyone. */
  end: () => Promise<boolean>;
  /** The network came back / went away, or the page became visible again. */
  wake: () => void;
  sleep: () => void;
  /** After `closed`: start over. */
  reset: () => void;
  /** Give up the place this browser has (a room that cannot be reached any more), without telling anyone. */
  forget: () => void;
}

let live: RoomConnection | null = null;
let generation = 0;

const NOT_IN_ROOM = {
  connection: null,
  roomId: null,
  memberId: null,
  hostToken: null,
  snapshot: null,
  me: null,
  rights: ALL_RIGHTS,
  playback: null,
  playbackAt: 0,
} as const;

function readCredentials(raw: unknown): (SavedRoom & { role: RoomRole; device: RoomDevice }) | null {
  const place = readPlace(raw);
  if (!place || !isRecord(raw)) return null;
  if (!ROOM_ROLES.includes(raw.role as RoomRole) || !ROOM_DEVICES.includes(raw.device as RoomDevice)) return null;
  return { ...place, role: raw.role as RoomRole, device: raw.device as RoomDevice };
}

const failureCode = (error: unknown): string => (isAppError(error) ? error.code : 'INTERNAL_ERROR');

export const useRoom = create<RoomStore>((set, get) => {
  /** The room is over for this page (or this page is no longer part of it). */
  const closed = (kind: RoomPageKind, reason: ByeReason) => {
    const last = get().snapshot;
    live = null;
    generation += 1;
    if (FORGET_AFTER.includes(reason)) clearSaved(kind);
    if (kind === 'stage') {
      // The start screen goes on singing alone, with the songs of the room — unless another tab of
      // this browser took the room over: then the songs are playing there.
      useSession.getState().leaveRoom(reason === 'replaced' ? null : (last?.queue ?? null));
      set({ ...NOT_IN_ROOM, phase: 'idle', closedReason: null });
    } else {
      useSession.getState().mirrorRoom(createQueueState());
      set({ ...NOT_IN_ROOM, phase: 'closed', closedReason: reason });
    }
    notifier?.({ type: 'closed', reason, kind });
  };

  const connect = (kind: RoomPageKind, saved: SavedRoom) => {
    live?.close();
    generation += 1;
    const mine = generation;
    const current = () => mine === generation;
    set({ phase: get().phase === 'active' ? 'active' : 'starting', connection: 'connecting', roomId: saved.roomId, memberId: saved.memberId, hostToken: saved.hostToken, closedReason: null, failure: null });
    live = createRoomConnection({
      url: wsUrl(ROOM_SOCKET_PATH),
      credentials: saved,
      onStatus: (status) => {
        if (current()) set({ connection: status });
      },
      onState: (snapshot) => {
        if (!current()) return;
        const me = snapshot.members.find((member) => member.id === saved.memberId) ?? get().me;
        set({ snapshot, me, rights: me ? rightsOf(me.role, snapshot.permissions) : ALL_RIGHTS, phase: 'active' });
        useSession.getState().mirrorRoom(snapshot.queue);
      },
      onPlayback: (playback, receivedAt) => {
        if (current()) set({ playback, playbackAt: receivedAt });
      },
      onTransport: (action, positionSec) => {
        if (current()) transportHandler?.(action, positionSec);
      },
      onSignal: (from, signalKind, data) => {
        if (!current()) return;
        signalHandler?.(from, signalKind, data);
        for (const listener of signalListeners) listener(from, signalKind, data);
      },
      onClosed: (reason) => {
        if (current()) closed(kind, reason);
      },
    });
  };

  return {
    kind: null,
    phase: 'idle',
    ...NOT_IN_ROOM,
    closedReason: null,
    failure: null,

    init: (kind) => {
      if (get().kind !== kind) {
        set({ kind });
        // TV and remote pages have no queue of their own: they only ever show a room's.
        if (kind !== 'stage') useSession.getState().enterRoom();
      }
      return readSaved(kind) !== null;
    },

    resume: () => {
      const { kind, phase } = get();
      if (!kind || phase === 'starting' || phase === 'active') return false;
      const saved = readSaved(kind);
      if (!saved) return false;
      if (kind === 'stage') useSession.getState().enterRoom();
      connect(kind, saved);
      return true;
    },

    create: async (input) => {
      const { kind, phase } = get();
      if (!kind || phase === 'starting' || phase === 'active') return false;
      set({ phase: 'starting', failure: null, closedReason: null });
      try {
        const raw = await api<unknown>('/api/rooms', {
          method: 'POST',
          body: { name: input.name, device: input.device ?? 'screen', ...(input.queue ? { queue: input.queue } : {}), ...(input.display ? { display: input.display } : {}) },
        });
        const created = readCredentials(raw);
        if (!created || !created.hostToken) throw new Error('Malformed room payload');
        const saved: SavedRoom = { roomId: created.roomId, memberId: created.memberId, memberKey: created.memberKey, hostToken: created.hostToken, name: created.name };
        writeSaved(kind, saved);
        // The songs on this screen were handed to the room with their ids: the song goes on playing.
        if (kind === 'stage') useSession.getState().enterRoom({ keep: true });
        connect(kind, saved);
        return true;
      } catch (error) {
        set({ phase: 'idle', failure: failureCode(error) });
        return false;
      }
    },

    join: async (input) => {
      const { kind, phase } = get();
      if (!kind || phase === 'starting' || phase === 'active') return false;
      const before = readSaved(kind);
      set({ phase: 'starting', failure: null, closedReason: null });
      try {
        const how = input.link ? (input.link.kind === 'host' ? { hostToken: input.link.token } : { token: input.link.token }) : { code: input.code ?? '' };
        const raw = await api<unknown>('/api/rooms/join', {
          method: 'POST',
          // A browser that already has a place in that room continues it instead of joining twice.
          body: { ...how, name: input.name || before?.name || '', device: input.device ?? 'remote', ...(before ? { resume: { room: before.roomId, member: before.memberId, key: before.memberKey } } : {}) },
        });
        const joined = readCredentials(raw);
        if (!joined) throw new Error('Malformed room payload');
        const hostToken = input.link?.kind === 'host' ? input.link.token : before && before.roomId === joined.roomId ? before.hostToken : null;
        const saved: SavedRoom = { roomId: joined.roomId, memberId: joined.memberId, memberKey: joined.memberKey, hostToken, name: joined.name };
        writeSaved(kind, saved);
        if (kind === 'stage') useSession.getState().enterRoom();
        connect(kind, saved);
        return true;
      } catch (error) {
        set({ phase: 'idle', failure: failureCode(error) });
        return false;
      }
    },

    send: (command) => (live ? live.send(command) : Promise.resolve({ ok: false, error: CONNECTION_ERRORS.ROOM_OFFLINE })),

    report: (report) => live?.report(report),

    leave: async () => {
      const { kind, phase } = get();
      if (!kind || phase !== 'active') return false;
      const result = await get().send({ type: 'leave' });
      // The server answers by closing the connection, which is what ends the room for this page.
      if (get().phase !== 'active') return true;
      if (!result.ok && result.error !== CONNECTION_ERRORS.ROOM_OFFLINE && result.error !== CONNECTION_ERRORS.ROOM_CONNECTION_LOST && result.error !== CONNECTION_ERRORS.ROOM_TIMEOUT) {
        notifier?.({ type: 'failed', error: result.error });
        return false;
      }
      // Not reachable: forget the place here; the server forgets guests who stay away.
      live?.close();
      closed(kind, 'left');
      return true;
    },

    end: async () => {
      if (get().phase !== 'active') return false;
      const result = await get().send({ type: 'end' });
      if (get().phase !== 'active') return true;
      if (!result.ok) notifier?.({ type: 'failed', error: result.error });
      return false;
    },

    wake: () => live?.wake(),
    sleep: () => live?.sleep(),

    reset: () => {
      if (get().phase !== 'closed') return;
      set({ phase: 'idle', closedReason: null, failure: null });
    },

    forget: () => {
      const { kind } = get();
      if (!kind) return;
      live?.close();
      live = null;
      generation += 1;
      clearSaved(kind);
      if (kind === 'stage') useSession.getState().leaveRoom(null);
      else useSession.getState().mirrorRoom(createQueueState());
      set({ ...NOT_IN_ROOM, phase: 'idle', closedReason: null, failure: null });
    },
  };
});

// ---- the queue of a room, for the rest of the page -------------------------------------------

/** Commands the page sends by itself: a refusal is nothing the person can act on. */
const isQuiet = (command: QueueCommand): boolean => command.type === 'describe' || (command.type === 'advance' && command.reason !== 'skip');

setRoomBridge({
  member: () => {
    const me = useRoom.getState().me;
    return me ? { id: me.id, name: me.name } : null;
  },
  refusal: (command) => {
    const { phase, connection, me, snapshot } = useRoom.getState();
    if (phase !== 'active' || connection !== 'online' || !me || !snapshot) return SESSION_ERRORS.ROOM_OFFLINE;
    const refused = authorize({ id: me.id, name: me.name, role: me.role, device: me.device }, snapshot, { type: 'queue', command: toClientQueueCommand(command) });
    return refused ? SESSION_ERRORS.ROOM_FORBIDDEN : null;
  },
  send: (command) =>
    useRoom
      .getState()
      .send({ type: 'queue', command: toClientQueueCommand(command) })
      .then((result) => {
        if (result.ok) return true;
        // "Stale" = someone else already moved on to the next song; exactly what was wanted.
        if (result.error !== QUEUE_ERRORS.QUEUE_STALE && !isQuiet(command)) notifier?.({ type: 'failed', error: result.error });
        return false;
      }),
});

/** Send a command and tell the person when it was refused. Returns whether it was accepted. */
export async function sendRoomCommand(command: RoomCommand): Promise<boolean> {
  const result = await useRoom.getState().send(command);
  if (!result.ok) notifier?.({ type: 'failed', error: result.error });
  return result.ok;
}

/** Where the song on the screen is now, in seconds (remotes: estimated from the screen's last report). */
export function roomPosition(now: number = Date.now()): number {
  const { playback, playbackAt } = useRoom.getState();
  const current = useSession.getState().queue.current;
  if (!playback || !current || playback.entryId !== current.id) return 0;
  return estimatePosition(playback, playbackAt, now, current.video.durationSec);
}

/** Is a screen (TV or the host's browser) connected? Without one nothing can be played. */
export function hasScreen(snapshot: RoomSnapshot | null): boolean {
  return snapshot !== null && snapshot.members.some((member) => member.device === 'screen' && member.online);
}
