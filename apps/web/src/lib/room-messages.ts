import type { MessageKey } from '@gk/i18n';
import type { ByeReason } from '@gk/rooms';

/** What to tell the person for an error code of the room server (or of the connection to it). */
const ERROR_TEXT: Record<string, MessageKey> = {
  ROOM_NOT_FOUND: 'room.notFound',
  ROOM_FULL: 'room.full',
  ROOM_LIMIT_REACHED: 'room.error.limit',
  ROOM_TOO_MANY_ATTEMPTS: 'room.error.tooManyAttempts',
  ROOM_INVALID_NAME: 'room.error.name',
  ROOM_FORBIDDEN: 'queue.notAllowed',
  ROOM_LAST_HOST: 'room.error.lastHost',
  ROOM_MEMBER_NOT_FOUND: 'room.error.memberGone',
  ROOM_NO_SCREEN: 'remote.noDisplay',
  ROOM_OFFLINE: 'room.error.offline',
  ROOM_CONNECTION_LOST: 'room.error.offline',
  ROOM_TIMEOUT: 'room.error.offline',
  ROOM_RATE_LIMITED: 'error.rateLimited',
  RATE_LIMITED: 'error.rateLimited',
  FEATURE_DISABLED: 'error.featureDisabled',
  NETWORK_ERROR: 'room.serverUnavailable',
  QUEUE_DUPLICATE: 'queue.duplicate',
  QUEUE_FULL: 'queue.full',
  QUEUE_ITEM_NOT_FOUND: 'room.error.songGone',
};

export function roomErrorKey(code: string): MessageKey {
  return ERROR_TEXT[code] ?? 'error.generic';
}

/** Why the room is over for this page. */
const CLOSED_TEXT: Record<ByeReason, MessageKey> = {
  ended: 'room.closed',
  unauthorized: 'room.closed',
  kicked: 'room.kicked',
  left: 'room.left',
  replaced: 'room.replaced',
  disabled: 'error.featureDisabled',
  invalid: 'room.outdated',
  // The connection comes back by itself after these; they never end a room for a page.
  rate: 'room.reconnecting',
  full: 'room.reconnecting',
  shutdown: 'room.reconnecting',
};

export function roomClosedKey(reason: ByeReason): MessageKey {
  return CLOSED_TEXT[reason];
}
