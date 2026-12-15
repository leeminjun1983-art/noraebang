export const PLAYER_ERRORS = {
  /** The YouTube IFrame Player API script could not be loaded (network, blocker, timeout). */
  PLAYER_API_LOAD_FAILED: 'PLAYER_API_LOAD_FAILED',
  /** Error 100: the video was removed or is private. */
  PLAYER_VIDEO_NOT_FOUND: 'PLAYER_VIDEO_NOT_FOUND',
  /** Errors 101 / 150: the owner does not allow playback on other sites, or not in this country. */
  PLAYER_EMBED_BLOCKED: 'PLAYER_EMBED_BLOCKED',
  /** Error 2: the video id is not valid. */
  PLAYER_INVALID_VIDEO: 'PLAYER_INVALID_VIDEO',
  /** Error 5: the browser's player could not play the content. */
  PLAYER_PLAYBACK_ERROR: 'PLAYER_PLAYBACK_ERROR',
  /** Error 153: the embedding page did not identify itself (missing Referer). A deployment problem. */
  PLAYER_CONFIG_ERROR: 'PLAYER_CONFIG_ERROR',
  PLAYER_UNKNOWN_ERROR: 'PLAYER_UNKNOWN_ERROR',
} as const;

export type PlayerErrorCode = (typeof PLAYER_ERRORS)[keyof typeof PLAYER_ERRORS];

export interface PlayerErrorInfo {
  code: PlayerErrorCode;
  /** The numeric code reported by the YouTube player, when there is one. */
  ytCode: number | null;
  /**
   * True when this particular video cannot be played here, so moving on to the next reserved song
   * is the right reaction. False for problems that affect every video (API not loaded, config).
   */
  videoUnplayable: boolean;
}

/** Translate an `onError` code of the YouTube IFrame Player API (documented values: 2, 5, 100, 101, 150). */
export function mapPlayerError(ytCode: unknown): PlayerErrorInfo {
  const code = typeof ytCode === 'number' && Number.isFinite(ytCode) ? ytCode : null;
  switch (code) {
    case 2:
      return { code: PLAYER_ERRORS.PLAYER_INVALID_VIDEO, ytCode: code, videoUnplayable: true };
    case 5:
      return { code: PLAYER_ERRORS.PLAYER_PLAYBACK_ERROR, ytCode: code, videoUnplayable: true };
    case 100:
      return { code: PLAYER_ERRORS.PLAYER_VIDEO_NOT_FOUND, ytCode: code, videoUnplayable: true };
    case 101:
    case 150:
      return { code: PLAYER_ERRORS.PLAYER_EMBED_BLOCKED, ytCode: code, videoUnplayable: true };
    case 153:
      return { code: PLAYER_ERRORS.PLAYER_CONFIG_ERROR, ytCode: code, videoUnplayable: false };
    default:
      return { code: PLAYER_ERRORS.PLAYER_UNKNOWN_ERROR, ytCode: code, videoUnplayable: true };
  }
}

/**
 * Player errors that are a property of the video (the same for every visitor): refused outside
 * YouTube, removed or private, not a video. A browser that cannot decode a video, or a player that
 * did not load, says nothing about the video.
 */
export const VIDEO_REFUSED_CODES: readonly PlayerErrorCode[] = [PLAYER_ERRORS.PLAYER_EMBED_BLOCKED, PLAYER_ERRORS.PLAYER_VIDEO_NOT_FOUND, PLAYER_ERRORS.PLAYER_INVALID_VIDEO];

/** True for an error code in `VIDEO_REFUSED_CODES`. */
export function isVideoRefused(code: string): boolean {
  return (VIDEO_REFUSED_CODES as readonly string[]).includes(code);
}

export function apiLoadError(): PlayerErrorInfo {
  return { code: PLAYER_ERRORS.PLAYER_API_LOAD_FAILED, ytCode: null, videoUnplayable: false };
}
