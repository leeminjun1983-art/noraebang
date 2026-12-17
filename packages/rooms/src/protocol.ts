import type { QueueCommand, QueueMember } from '@gk/queue';
import { BYE_REASONS, type ByeReason } from './errors';
import { sanitizePlayback, sanitizeSnapshot } from './sanitize';
import { MEMBER_ID_PATTERN } from './codes';
import {
  ROOM_DEVICES,
  ROOM_ROLES,
  SIGNAL_DATA_MAX,
  SIGNAL_KINDS,
  TRANSPORT_ACTIONS,
  type GuestPermissions,
  type RoomDevice,
  type RoomDisplay,
  type RoomPlayback,
  type RoomPlaybackStatus,
  type RoomRole,
  type RoomSnapshot,
  type SignalKind,
  type TransportAction,
} from './types';

/**
 * Messages between a browser and the server over the room connection (WebSocket, JSON text).
 * The server validates every message it receives (`@gk/rooms/server`); browsers read the server's
 * messages with the forgiving reader below, so an unexpected message never breaks a page.
 */
export const ROOM_PROTOCOL_VERSION = 1;
/** Path of the WebSocket endpoint. */
export const ROOM_SOCKET_PATH = '/ws';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A queue command as a browser sends it: who and when are filled in by the server. */
export type ClientQueueCommand = DistributiveOmit<QueueCommand, 'by' | 'at'>;

export function toClientQueueCommand(command: QueueCommand): ClientQueueCommand {
  if (command.type === 'add') return { type: 'add', video: command.video, ...(command.position ? { position: command.position } : {}) };
  if (command.type === 'playNow') return { type: 'playNow', video: command.video, ...(command.replace ? { replace: true } : {}) };
  return command;
}

export function toQueueCommand(command: ClientQueueCommand, by: QueueMember, at: number): QueueCommand {
  if (command.type === 'add' || command.type === 'playNow') return { ...command, by, at };
  return command;
}

export type RoomCommand =
  | { type: 'queue'; command: ClientQueueCommand }
  /** Play / pause / restart / seek on the screen. */
  | { type: 'transport'; action: TransportAction; positionSec?: number }
  | { type: 'display'; patch: Partial<RoomDisplay> }
  | { type: 'rename'; name: string }
  /** Host: what guests may do. */
  | { type: 'permissions'; patch: Partial<GuestPermissions> }
  /** Host: remove a guest. */
  | { type: 'kick'; memberId: string }
  /** Host: new code and QR link; the old ones stop working. */
  | { type: 'rotateInvite' }
  /** Host: end the room for everyone. */
  | { type: 'end' }
  | { type: 'leave' };

export type RoomCommandType = RoomCommand['type'];

export type ClientMessage =
  /** First message of every connection: who this is. */
  | { t: 'hello'; v: number; room: string; member: string; key: string }
  | { t: 'cmd'; id: number; c: RoomCommand }
  /** Screens only: what the player is doing. */
  | { t: 'report'; entryId: string | null; status: RoomPlaybackStatus; positionSec: number; rate: number }
  /** Passed on to one other member as it is (M09: setting up a microphone connection). Not answered. */
  | { t: 'signal'; to: string; kind: SignalKind; data: string }
  | { t: 'ping' };

export interface RoomYou {
  id: string;
  name: string;
  role: RoomRole;
  device: RoomDevice;
}

export type ServerMessage =
  | { t: 'welcome'; you: RoomYou; state: RoomSnapshot; playback: RoomPlayback | null }
  /** The whole state after every accepted change — a browser never has to work out what it missed. */
  | { t: 'state'; state: RoomSnapshot }
  | { t: 'playback'; playback: RoomPlayback | null }
  /** Screens only: do this with the player. */
  | { t: 'transport'; action: TransportAction; positionSec?: number }
  | { t: 'ack'; id: number; ok: true; rev: number }
  | { t: 'ack'; id: number; ok: false; error: string }
  /** A signal of another member, passed on by the server. */
  | { t: 'signal'; from: string; kind: SignalKind; data: string }
  | { t: 'bye'; reason: ByeReason }
  | { t: 'pong' };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Read a message of the server. Returns null for anything that is not understood. */
export function readServerMessage(data: unknown): ServerMessage | null {
  let raw: unknown = data;
  if (typeof data === 'string') {
    try {
      raw = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!isRecord(raw)) return null;
  switch (raw.t) {
    case 'welcome': {
      const state = sanitizeSnapshot(raw.state);
      const you = raw.you;
      if (!state || !isRecord(you) || typeof you.id !== 'string') return null;
      if (!ROOM_ROLES.includes(you.role as RoomRole) || !ROOM_DEVICES.includes(you.device as RoomDevice)) return null;
      return {
        t: 'welcome',
        you: { id: you.id, name: typeof you.name === 'string' ? you.name : '', role: you.role as RoomRole, device: you.device as RoomDevice },
        state,
        playback: sanitizePlayback(raw.playback),
      };
    }
    case 'state': {
      const state = sanitizeSnapshot(raw.state);
      return state ? { t: 'state', state } : null;
    }
    case 'playback':
      return { t: 'playback', playback: sanitizePlayback(raw.playback) };
    case 'transport': {
      if (!TRANSPORT_ACTIONS.includes(raw.action as TransportAction)) return null;
      const position = typeof raw.positionSec === 'number' && Number.isFinite(raw.positionSec) && raw.positionSec >= 0 ? raw.positionSec : undefined;
      return { t: 'transport', action: raw.action as TransportAction, ...(position !== undefined ? { positionSec: position } : {}) };
    }
    case 'ack': {
      if (typeof raw.id !== 'number' || !Number.isInteger(raw.id)) return null;
      if (raw.ok === true) return { t: 'ack', id: raw.id, ok: true, rev: typeof raw.rev === 'number' ? raw.rev : 0 };
      return { t: 'ack', id: raw.id, ok: false, error: typeof raw.error === 'string' ? raw.error : 'ROOM_INVALID_MESSAGE' };
    }
    case 'signal': {
      if (typeof raw.from !== 'string' || !MEMBER_ID_PATTERN.test(raw.from)) return null;
      if (!SIGNAL_KINDS.includes(raw.kind as SignalKind) || typeof raw.data !== 'string' || raw.data.length > SIGNAL_DATA_MAX) return null;
      return { t: 'signal', from: raw.from, kind: raw.kind as SignalKind, data: raw.data };
    }
    case 'bye':
      return { t: 'bye', reason: BYE_REASONS.includes(raw.reason as ByeReason) ? (raw.reason as ByeReason) : 'invalid' };
    case 'pong':
      return { t: 'pong' };
    default:
      return null;
  }
}
