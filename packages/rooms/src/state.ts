import { applyQueueCommand, createQueueState, sanitizeQueueState, type QueueEntry, type QueueMember, type QueueState } from '@gk/queue';
import { clamp } from '@gk/shared-types';
import { ROOM_ERRORS } from './errors';
import { authorize } from './permissions';
import { toQueueCommand, type RoomCommand } from './protocol';
import { cleanMemberName, sanitizeDisplay, sanitizePermissions } from './sanitize';
import {
  DEFAULT_GUEST_PERMISSIONS,
  DEFAULT_ROOM_DISPLAY,
  ROOM_LIMITS,
  type GuestPermissions,
  type RoomActor,
  type RoomDevice,
  type RoomDisplay,
  type RoomInvite,
  type RoomRecord,
  type RoomRole,
  type RoomSnapshot,
  type StoredMember,
  type TransportAction,
} from './types';

/**
 * The state of a room as pure functions. The server applies them one message at a time, which is
 * what makes the order of simultaneous actions well defined (work order §6, §10): whatever
 * arrives first is applied first, and everyone receives the same result.
 * Nothing here throws or changes its input.
 */

export interface CreateRoomInput {
  id: string;
  now: number;
  /** A queue to start with (the songs of the browser that opens the room). */
  queue?: unknown;
  display?: unknown;
  permissions?: GuestPermissions;
}

export function createRoomRecord(input: CreateRoomInput): RoomRecord {
  return {
    id: input.id,
    rev: 0,
    createdAt: input.now,
    members: [],
    queue: input.queue === undefined ? createQueueState() : sanitizeQueueState(input.queue),
    display: sanitizeDisplay(input.display, DEFAULT_ROOM_DISPLAY),
    permissions: sanitizePermissions(input.permissions, DEFAULT_GUEST_PERMISSIONS),
    nextMemberNo: 1,
  };
}

const sameName = (a: string, b: string): boolean => a.normalize('NFKC').toLowerCase() === b.normalize('NFKC').toLowerCase();

/** Two people with the same name would be indistinguishable in the queue: the later one gets a number. */
export function uniqueMemberName(members: readonly Pick<StoredMember, 'id' | 'name'>[], wanted: string, selfId?: string): string {
  const taken = (name: string) => members.some((member) => member.id !== selfId && sameName(member.name, name));
  if (!taken(wanted)) return wanted;
  for (let n = 2; n < 1000; n += 1) {
    const suffix = ` ${n}`;
    const candidate = `${Array.from(wanted).slice(0, ROOM_LIMITS.name - suffix.length).join('').trimEnd()}${suffix}`;
    if (!taken(candidate)) return candidate;
  }
  return wanted;
}

function renameInQueue(queue: QueueState, member: QueueMember): QueueState {
  const rename = (entry: QueueEntry): QueueEntry => (entry.addedBy.id === member.id && entry.addedBy.name !== member.name ? { ...entry, addedBy: member } : entry);
  const current = queue.current ? rename(queue.current) : null;
  const items = queue.items.map(rename);
  const changed = current !== queue.current || items.some((item, index) => item !== queue.items[index]);
  return changed ? { ...queue, current, items, revision: queue.revision + 1 } : queue;
}

/** Every song of an imported queue is shown as reserved by the member who brought it. */
export function adoptQueue(queue: QueueState, owner: QueueMember): QueueState {
  const adopt = (entry: QueueEntry): QueueEntry => ({ ...entry, addedBy: owner });
  return { ...queue, current: queue.current ? adopt(queue.current) : null, items: queue.items.map(adopt) };
}

export interface AddMemberInput {
  id: string;
  name: string;
  role: RoomRole;
  device: RoomDevice;
  keyHash: string;
}

export interface AddMemberOptions {
  maxMembers: number;
  /** Members with a live connection (they are never pushed out). */
  online: ReadonlySet<string>;
}

export type AddMemberResult =
  | { ok: true; record: RoomRecord; member: StoredMember; /** A guest who was away and lost the place. */ evicted: string | null }
  | { ok: false; error: string };

export function addMember(record: RoomRecord, input: AddMemberInput, now: number, options: AddMemberOptions): AddMemberResult {
  const name = cleanMemberName(input.name);
  if (!name) return { ok: false, error: ROOM_ERRORS.ROOM_INVALID_NAME };
  // Only hosts show the video: "the song ended" must come from someone the host trusts.
  if (input.device === 'screen' && input.role !== 'host') return { ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN };

  let members = record.members;
  let evicted: string | null = null;
  const limit = clamp(Math.floor(options.maxMembers), 1, ROOM_LIMITS.maxMembers);
  if (members.length >= limit) {
    // Full: a guest who has been away the longest makes room. Nobody who is connected is removed.
    const away = members.filter((member) => member.role === 'guest' && !options.online.has(member.id)).sort((a, b) => a.lastSeenAt - b.lastSeenAt)[0];
    if (!away) return { ok: false, error: ROOM_ERRORS.ROOM_FULL };
    evicted = away.id;
    members = members.filter((member) => member.id !== away.id);
  }
  const member: StoredMember = {
    id: input.id,
    no: record.nextMemberNo,
    name: uniqueMemberName(members, name),
    role: input.role,
    device: input.device,
    keyHash: input.keyHash,
    joinedAt: now,
    lastSeenAt: now,
  };
  return { ok: true, record: { ...record, members: [...members, member], nextMemberNo: record.nextMemberNo + 1, rev: record.rev + 1 }, member, evicted };
}

/** Note that a member was seen now (kept for "away the longest"; not a change others need to hear about). */
export function touchMember(record: RoomRecord, memberId: string, now: number): RoomRecord {
  if (!record.members.some((member) => member.id === memberId)) return record;
  return { ...record, members: record.members.map((member) => (member.id === memberId ? { ...member, lastSeenAt: now } : member)) };
}

/** Forget guests who left without saying so a long time ago. */
export function pruneOfflineGuests(record: RoomRecord, online: ReadonlySet<string>, now: number, maxAwayMs: number = ROOM_LIMITS.offlineGuestMs): RoomRecord {
  const members = record.members.filter((member) => member.role === 'host' || online.has(member.id) || now - member.lastSeenAt <= maxAwayMs);
  return members.length === record.members.length ? record : { ...record, members, rev: record.rev + 1 };
}

export function toSnapshot(record: RoomRecord, invite: RoomInvite, online: ReadonlySet<string>): RoomSnapshot {
  return {
    id: record.id,
    rev: record.rev,
    createdAt: record.createdAt,
    members: record.members.map((member) => ({
      id: member.id,
      no: member.no,
      name: member.name,
      role: member.role,
      device: member.device,
      online: online.has(member.id),
      joinedAt: member.joinedAt,
    })),
    queue: record.queue,
    display: record.display,
    permissions: record.permissions,
    invite,
  };
}

/** Things the server has to do besides storing the new state. */
export type RoomEffect =
  | { type: 'transport'; action: TransportAction; positionSec?: number }
  | { type: 'memberRemoved'; memberId: string; reason: 'kicked' | 'left' }
  | { type: 'rotateInvite' }
  | { type: 'end' };

export type RoomCommandResult =
  /** `record` is the same object as the input when nothing changed. */
  | { ok: true; record: RoomRecord; effects: RoomEffect[] }
  | { ok: false; error: string };

const done = (record: RoomRecord, patch: Partial<RoomRecord>, effects: RoomEffect[] = []): RoomCommandResult => ({ ok: true, record: { ...record, ...patch, rev: record.rev + 1 }, effects });
const unchanged = (record: RoomRecord, effects: RoomEffect[] = []): RoomCommandResult => ({ ok: true, record, effects });

export const sameDisplay = (a: RoomDisplay, b: RoomDisplay): boolean =>
  a.lyricsMode === b.lyricsMode && a.lyricsTarget === b.lyricsTarget && a.skin === b.skin && a.dance === b.dance && a.danceDifficulty === b.danceDifficulty && a.danceCharacter === b.danceCharacter;
const samePermissions = (a: GuestPermissions, b: GuestPermissions): boolean => a.playback === b.playback && a.queueOrder === b.queueOrder && a.display === b.display;

/** Apply one command of a member. Rights are checked first; a refused command changes nothing. */
export function applyRoomCommand(record: RoomRecord, actor: RoomActor, command: RoomCommand, now: number): RoomCommandResult {
  const refused = authorize(actor, record, command);
  if (refused) return { ok: false, error: refused };

  switch (command.type) {
    case 'queue': {
      const result = applyQueueCommand(record.queue, toQueueCommand(command.command, { id: actor.id, name: actor.name }, now));
      if (!result.ok) return { ok: false, error: result.error };
      return result.state === record.queue ? unchanged(record) : done(record, { queue: result.state });
    }

    case 'transport': {
      const position = command.action === 'seek' ? clamp(typeof command.positionSec === 'number' && Number.isFinite(command.positionSec) ? command.positionSec : 0, 0, 86_400) : undefined;
      return unchanged(record, [{ type: 'transport', action: command.action, ...(position !== undefined ? { positionSec: position } : {}) }]);
    }

    case 'display': {
      const display = sanitizeDisplay({ ...record.display, ...command.patch }, record.display);
      return sameDisplay(display, record.display) ? unchanged(record) : done(record, { display });
    }

    case 'rename': {
      const cleaned = cleanMemberName(command.name);
      if (!cleaned) return { ok: false, error: ROOM_ERRORS.ROOM_INVALID_NAME };
      const name = uniqueMemberName(record.members, cleaned, actor.id);
      if (name === actor.name) return unchanged(record);
      const members = record.members.map((member) => (member.id === actor.id ? { ...member, name } : member));
      return done(record, { members, queue: renameInQueue(record.queue, { id: actor.id, name }) });
    }

    case 'permissions': {
      const permissions = sanitizePermissions({ ...record.permissions, ...command.patch }, record.permissions);
      return samePermissions(permissions, record.permissions) ? unchanged(record) : done(record, { permissions });
    }

    case 'kick': {
      const target = record.members.find((member) => member.id === command.memberId);
      if (!target) return { ok: false, error: ROOM_ERRORS.ROOM_MEMBER_NOT_FOUND };
      // Hosts are not removed by other hosts; ending the room is the way to stop a host.
      if (target.role === 'host') return { ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN };
      return done(record, { members: record.members.filter((member) => member.id !== target.id) }, [{ type: 'memberRemoved', memberId: target.id, reason: 'kicked' }]);
    }

    case 'leave': {
      if (actor.role === 'host' && !record.members.some((member) => member.role === 'host' && member.id !== actor.id)) {
        return { ok: false, error: ROOM_ERRORS.ROOM_LAST_HOST };
      }
      return done(record, { members: record.members.filter((member) => member.id !== actor.id) }, [{ type: 'memberRemoved', memberId: actor.id, reason: 'left' }]);
    }

    case 'rotateInvite':
      return unchanged(record, [{ type: 'rotateInvite' }]);

    case 'end':
      return unchanged(record, [{ type: 'end' }]);
  }
}
