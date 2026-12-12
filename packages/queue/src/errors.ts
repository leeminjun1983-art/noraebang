export const QUEUE_ERRORS = {
  /** The video is already playing or waiting and duplicates are not allowed. */
  QUEUE_DUPLICATE: 'QUEUE_DUPLICATE',
  QUEUE_FULL: 'QUEUE_FULL',
  QUEUE_ITEM_NOT_FOUND: 'QUEUE_ITEM_NOT_FOUND',
  QUEUE_INVALID_MOVE: 'QUEUE_INVALID_MOVE',
  QUEUE_INVALID_VIDEO: 'QUEUE_INVALID_VIDEO',
  /** An "advance" that refers to a song which is no longer on screen. */
  QUEUE_STALE: 'QUEUE_STALE',
} as const;

export type QueueErrorCode = (typeof QUEUE_ERRORS)[keyof typeof QUEUE_ERRORS];
