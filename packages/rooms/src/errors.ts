export const ROOM_ERRORS = {
  /** Wrong code or link, or the room has ended or expired. Deliberately one answer for all of them. */
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND',
  /** Every place in the room is taken by someone who is connected. */
  ROOM_FULL: 'ROOM_FULL',
  /** The server holds as many rooms as the operator allows. */
  ROOM_LIMIT_REACHED: 'ROOM_LIMIT_REACHED',
  /** Too many wrong codes from this network address; try again later. */
  ROOM_TOO_MANY_ATTEMPTS: 'ROOM_TOO_MANY_ATTEMPTS',
  /** The member key is not valid (removed by the host, or the room is gone). */
  ROOM_UNAUTHORIZED: 'ROOM_UNAUTHORIZED',
  /** This member may not do that. */
  ROOM_FORBIDDEN: 'ROOM_FORBIDDEN',
  /** The last host cannot leave; the room has to be ended instead. */
  ROOM_LAST_HOST: 'ROOM_LAST_HOST',
  ROOM_MEMBER_NOT_FOUND: 'ROOM_MEMBER_NOT_FOUND',
  /** Play / pause was asked but no screen is connected. */
  ROOM_NO_SCREEN: 'ROOM_NO_SCREEN',
  /** A message the server could not read. */
  ROOM_INVALID_MESSAGE: 'ROOM_INVALID_MESSAGE',
  ROOM_INVALID_NAME: 'ROOM_INVALID_NAME',
  /** Too many messages in a short time. */
  ROOM_RATE_LIMITED: 'ROOM_RATE_LIMITED',
} as const;

export type RoomErrorCode = (typeof ROOM_ERRORS)[keyof typeof ROOM_ERRORS];

/** Why the server closed a connection. */
export const BYE_REASONS = ['ended', 'kicked', 'left', 'replaced', 'unauthorized', 'invalid', 'rate', 'full', 'disabled', 'shutdown'] as const;
export type ByeReason = (typeof BYE_REASONS)[number];

/**
 * After these the browser must not connect again by itself: the room or the place in it is gone,
 * another tab took over, or this page speaks a protocol the server does not ("invalid": the app
 * was updated — reloading the page fixes it).
 */
export const FINAL_BYE_REASONS: readonly ByeReason[] = ['ended', 'kicked', 'left', 'replaced', 'unauthorized', 'disabled', 'invalid'];

/** WebSocket close codes of the reasons (4000–4999 are free for applications). */
export function byeCloseCode(reason: ByeReason): number {
  return 4000 + BYE_REASONS.indexOf(reason);
}

/** The reason behind a close code, when the goodbye message itself was lost. */
export function byeFromCloseCode(code: number): ByeReason | null {
  return BYE_REASONS[code - 4000] ?? null;
}
