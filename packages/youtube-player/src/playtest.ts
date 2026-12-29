import { PLAYER_ERRORS } from './errors';
import type { PlayerState } from './state';

/**
 * Playback test (admin): one video is loaded in the official player and watched for a moment.
 *  played   the player reported "playing" for long enough
 *  refused  the player reported that this video cannot be played here (onError)
 *  unknown  nothing certain was seen (no answer in time, or the player itself could not start)
 */
export type PlayTestVerdict = 'played' | 'refused' | 'unknown';

export type PlayTestReason = 'operator' | 'playing' | 'embed_blocked' | 'not_found' | 'video_error' | 'timeout' | 'player_setup';

export interface PlayTestOutcome {
  verdict: PlayTestVerdict;
  reason: PlayTestReason;
  /** The numeric code the YouTube player reported, when there was one. */
  ytCode: number | null;
}

export interface PlayTestLimits {
  /** How long the player must report "playing" before the video counts as played. */
  playMs: number;
  /** How long to wait for any answer before giving up on this video. */
  timeoutMs: number;
}

export const PLAY_TEST_LIMITS: PlayTestLimits = { playMs: 3000, timeoutMs: 20_000 };

/**
 * Decide what the player has shown so far. `playedMs` is the time spent in "playing", `waitedMs`
 * the time since the video was requested (not counting time spent waiting for a tap).
 * Returns 'tap' when the browser did not start playback by itself, 'wait' while undecided.
 */
export function judgePlayTest(state: PlayerState, playedMs: number, waitedMs: number, limits: PlayTestLimits = PLAY_TEST_LIMITS): PlayTestOutcome | 'wait' | 'tap' {
  if (state.status === 'error' && state.error) {
    const { code, ytCode } = state.error;
    if (code === PLAYER_ERRORS.PLAYER_API_LOAD_FAILED || code === PLAYER_ERRORS.PLAYER_CONFIG_ERROR) return { verdict: 'unknown', reason: 'player_setup', ytCode };
    if (code === PLAYER_ERRORS.PLAYER_EMBED_BLOCKED) return { verdict: 'refused', reason: 'embed_blocked', ytCode };
    if (code === PLAYER_ERRORS.PLAYER_VIDEO_NOT_FOUND) return { verdict: 'refused', reason: 'not_found', ytCode };
    return { verdict: 'refused', reason: 'video_error', ytCode };
  }
  if (playedMs >= limits.playMs) return { verdict: 'played', reason: 'playing', ytCode: null };
  if (state.status === 'ended' && playedMs > 0) return { verdict: 'played', reason: 'playing', ytCode: null };
  if (state.status === 'blocked') return 'tap';
  if (waitedMs >= limits.timeoutMs) return { verdict: 'unknown', reason: 'timeout', ytCode: null };
  return 'wait';
}

export interface PlayTestSummary {
  total: number;
  tested: number;
  played: number;
  refused: number;
  unknown: number;
}

export function summarizePlayTest(total: number, outcomes: Iterable<PlayTestOutcome>): PlayTestSummary {
  const summary: PlayTestSummary = { total, tested: 0, played: 0, refused: 0, unknown: 0 };
  for (const outcome of outcomes) {
    summary.tested += 1;
    summary[outcome.verdict] += 1;
  }
  return summary;
}
