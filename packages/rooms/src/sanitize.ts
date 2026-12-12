import { sanitizeQueueState } from '@gk/queue';
import { clamp, isTargetScript } from '@gk/shared-types';
import { MEMBER_ID_PATTERN, ROOM_CODE_PATTERN, ROOM_ID_PATTERN, ROOM_TOKEN_PATTERN } from './codes';
import {
  DEFAULT_GUEST_PERMISSIONS,
  DEFAULT_ROOM_DISPLAY,
  ROOM_DANCE_DIFFICULTIES,
  ROOM_DEVICES,
  ROOM_LIMITS,
  ROOM_LYRICS_MODES,
  ROOM_PLAYBACK_STATUSES,
  ROOM_ROLES,
  type GuestPermissions,
  type RoomDanceDifficulty,
  type RoomDevice,
  type RoomDisplay,
  type RoomLyricsMode,
  type RoomMember,
  type RoomPlayback,
  type RoomPlaybackStatus,
  type RoomRecord,
  type RoomRole,
  type RoomSnapshot,
  type StoredMember,
} from './types';

/**
 * Forgiving readers: turn anything (a stored row, a message from the network) into valid data.
 * What cannot be repaired is dropped; nothing here throws.
 */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

// Control characters, zero-width characters and bidirectional overrides (written with escapes so
// the source file itself contains no invisible characters).
const INVISIBLE_CHARS = new RegExp('[\\u0000-\\u001f\\u007f\\u200b-\\u200f\\u2028-\\u202e\\u2066-\\u2069]', 'g');

/** A name as shown to others: no invisible characters, single spaces, at most 20 characters. */
export function cleanMemberName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = value.slice(0, 200).replace(INVISIBLE_CHARS, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(text).slice(0, ROOM_LIMITS.name).join('').trim();
}

export const SKIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

export function sanitizeDisplay(raw: unknown, base: RoomDisplay = DEFAULT_ROOM_DISPLAY): RoomDisplay {
  const r = isRecord(raw) ? raw : {};
  return {
    lyricsMode: ROOM_LYRICS_MODES.includes(r.lyricsMode as RoomLyricsMode) ? (r.lyricsMode as RoomLyricsMode) : base.lyricsMode,
    lyricsTarget: r.lyricsTarget === null ? null : isTargetScript(r.lyricsTarget) ? r.lyricsTarget : base.lyricsTarget,
    skin: r.skin === null ? null : typeof r.skin === 'string' && SKIN_ID_PATTERN.test(r.skin) ? r.skin : base.skin,
    // Rooms saved before the dance coach existed have none of these: they get the defaults.
    dance: typeof r.dance === 'boolean' ? r.dance : base.dance,
    danceDifficulty: ROOM_DANCE_DIFFICULTIES.includes(r.danceDifficulty as RoomDanceDifficulty) ? (r.danceDifficulty as RoomDanceDifficulty) : base.danceDifficulty,
    danceCharacter: r.danceCharacter === null ? null : typeof r.danceCharacter === 'string' && SKIN_ID_PATTERN.test(r.danceCharacter) ? r.danceCharacter : base.danceCharacter,
  };
}

export function sanitizePermissions(raw: unknown, base: GuestPermissions = DEFAULT_GUEST_PERMISSIONS): GuestPermissions {
  const r = isRecord(raw) ? raw : {};
  return {
    playback: typeof r.playback === 'boolean' ? r.playback : base.playback,
    queueOrder: typeof r.queueOrder === 'boolean' ? r.queueOrder : base.queueOrder,
    display: typeof r.display === 'boolean' ? r.display : base.display,
  };
}

function memberBase(raw: unknown): Omit<RoomMember, 'online'> | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !MEMBER_ID_PATTERN.test(raw.id)) return null;
  if (!ROOM_ROLES.includes(raw.role as RoomRole) || !ROOM_DEVICES.includes(raw.device as RoomDevice)) return null;
  const name = cleanMemberName(raw.name);
  if (!name) return null;
  return {
    id: raw.id,
    no: Math.max(1, Math.floor(finite(raw.no, 1))),
    name,
    role: raw.role as RoomRole,
    device: raw.device as RoomDevice,
    joinedAt: finite(raw.joinedAt, 0),
  };
}

function uniqueById<T extends { id: string }>(items: (T | null)[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

export function sanitizePlayback(raw: unknown): RoomPlayback | null {
  if (!isRecord(raw) || !ROOM_PLAYBACK_STATUSES.includes(raw.status as RoomPlaybackStatus)) return null;
  return {
    entryId: typeof raw.entryId === 'string' && raw.entryId.length <= 40 ? raw.entryId : null,
    status: raw.status as RoomPlaybackStatus,
    positionSec: clamp(finite(raw.positionSec, 0), 0, 86_400),
    rate: clamp(finite(raw.rate, 1), 0.25, 4),
    ageMs: clamp(finite(raw.ageMs, 0), 0, 86_400_000),
  };
}

/** A snapshot received from the server. Null when it is not a room at all. */
export function sanitizeSnapshot(raw: unknown): RoomSnapshot | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !ROOM_ID_PATTERN.test(raw.id)) return null;
  const invite = isRecord(raw.invite) ? raw.invite : {};
  const members = uniqueById(
    (Array.isArray(raw.members) ? raw.members : []).slice(0, ROOM_LIMITS.maxMembers).map((item): RoomMember | null => {
      const base = memberBase(item);
      return base ? { ...base, online: isRecord(item) && item.online === true } : null;
    }),
  );
  return {
    id: raw.id,
    rev: Math.max(0, Math.floor(finite(raw.rev, 0))),
    createdAt: finite(raw.createdAt, 0),
    members,
    queue: sanitizeQueueState(raw.queue),
    display: sanitizeDisplay(raw.display),
    permissions: sanitizePermissions(raw.permissions),
    invite: {
      code: typeof invite.code === 'string' && ROOM_CODE_PATTERN.test(invite.code) ? invite.code : '',
      token: typeof invite.token === 'string' && ROOM_TOKEN_PATTERN.test(invite.token) ? invite.token : '',
    },
  };
}

/** A room read back from the database. Null when the row is not usable. */
export function sanitizeRecord(raw: unknown, id: string): RoomRecord | null {
  if (!isRecord(raw) || !ROOM_ID_PATTERN.test(id)) return null;
  const members = uniqueById(
    (Array.isArray(raw.members) ? raw.members : []).slice(0, ROOM_LIMITS.maxMembers).map((item): StoredMember | null => {
      const base = memberBase(item);
      if (!base || !isRecord(item) || typeof item.keyHash !== 'string' || !/^[0-9a-f]{64}$/.test(item.keyHash)) return null;
      return { ...base, keyHash: item.keyHash, lastSeenAt: finite(item.lastSeenAt, base.joinedAt) };
    }),
  );
  const highestNo = members.reduce((max, member) => Math.max(max, member.no), 0);
  return {
    id,
    rev: Math.max(0, Math.floor(finite(raw.rev, 0))),
    createdAt: finite(raw.createdAt, 0),
    members,
    queue: sanitizeQueueState(raw.queue),
    display: sanitizeDisplay(raw.display),
    permissions: sanitizePermissions(raw.permissions),
    nextMemberNo: Math.max(highestNo + 1, Math.floor(finite(raw.nextMemberNo, 1))),
  };
}
