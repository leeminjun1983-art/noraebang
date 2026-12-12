import { ROOM_ERRORS, type RoomErrorCode } from './errors';
import type { RoomCommand } from './protocol';
import type { GuestPermissions, RoomActor, RoomRecord, RoomRole } from './types';

/**
 * Who may do what (work order §9.2, §10).
 *
 *  - Everyone in a room may reserve songs, cancel their own reservations, change their own name
 *    and leave.
 *  - The host may do everything. Guests get more through the three switches of the host.
 *  - "The song ended / failed" and the title a player learned come from the screen only.
 *
 * The server enforces this for every message; browsers use `rightsOf` to hide what would be refused.
 */
export function authorize(actor: RoomActor, record: Pick<RoomRecord, 'queue' | 'permissions'>, command: RoomCommand): RoomErrorCode | null {
  const forbidden = ROOM_ERRORS.ROOM_FORBIDDEN;
  const host = actor.role === 'host';
  const allowed = record.permissions;

  switch (command.type) {
    case 'queue': {
      const queueCommand = command.command;
      switch (queueCommand.type) {
        case 'add':
          return host || queueCommand.position !== 'next' || allowed.queueOrder ? null : forbidden;
        case 'remove': {
          if (host || allowed.queueOrder) return null;
          const entry = record.queue.items.find((item) => item.id === queueCommand.entryId);
          // An unknown reservation is answered by the queue itself ("not found").
          return !entry || entry.addedBy.id === actor.id ? null : forbidden;
        }
        case 'playNow':
        case 'move':
        case 'playNext':
        case 'jump':
        case 'clear':
          return host || allowed.queueOrder ? null : forbidden;
        case 'advance':
          if (queueCommand.reason === 'skip') return host || allowed.playback ? null : forbidden;
          return host && actor.device === 'screen' ? null : forbidden;
        case 'describe':
          return host && actor.device === 'screen' ? null : forbidden;
        case 'updateSettings':
          return host ? null : forbidden;
      }
      return forbidden;
    }
    case 'transport':
      return host || allowed.playback ? null : forbidden;
    case 'display':
      return host || allowed.display ? null : forbidden;
    case 'rename':
    case 'leave':
      return null;
    case 'permissions':
    case 'kick':
    case 'rotateInvite':
    case 'end':
      return host ? null : forbidden;
  }
}

/** What the controls of a page should offer. In a browser that sings alone everything is allowed. */
export interface RoomRights {
  /** Play a song at once, replacing the one on screen; put a song in front of the others. */
  playNow: boolean;
  /** Move songs, play a waiting song now, clear the list. */
  reorder: boolean;
  /** Remove reservations of other people. */
  removeAny: boolean;
  /** Play, pause, restart, next. */
  playback: boolean;
  /** Lyrics mode and skin of the screen. */
  display: boolean;
  /** Members, permissions, invitation, ending the room. */
  manage: boolean;
}

export const ALL_RIGHTS: RoomRights = Object.freeze({ playNow: true, reorder: true, removeAny: true, playback: true, display: true, manage: true });

export function rightsOf(role: RoomRole, permissions: GuestPermissions): RoomRights {
  if (role === 'host') return ALL_RIGHTS;
  return {
    playNow: permissions.queueOrder,
    reorder: permissions.queueOrder,
    removeAny: permissions.queueOrder,
    playback: permissions.playback,
    display: permissions.display,
    manage: false,
  };
}
