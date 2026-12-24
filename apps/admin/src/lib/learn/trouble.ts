import { isVideoRefused, type PlayerState } from '@gk/youtube-player';

/** Why a video that was asked to play does not (D-155). */
export type Trouble = 'refused' | 'offline' | 'failed' | 'blocked' | 'slow';

/** Loading longer than this after play was pressed is said on screen. */
export const SLOW_MS = 10_000;

/**
 * What to say of a player: its error, a start that did not come after play was pressed (the player
 * calls it blocked after 3.5 s), or loading without end. `waitingSince`: since when it is loading
 * (null: it is not).
 */
export function troubleOf(state: Pick<PlayerState, 'status' | 'error'>, waitingSince: number | null, now: number): Trouble | null {
  if (state.status === 'error') {
    if (state.error?.code === 'PLAYER_API_LOAD_FAILED') return 'offline';
    return state.error && isVideoRefused(state.error.code) ? 'refused' : 'failed';
  }
  if (state.status === 'blocked') return 'blocked';
  return state.status === 'buffering' && waitingSince !== null && now - waitingSince >= SLOW_MS ? 'slow' : null;
}

/** Follows one player from reading to reading, so that endless loading is told from a short one. */
export function troubleWatch(): (state: Pick<PlayerState, 'status' | 'error'>, now: number) => Trouble | null {
  let since: number | null = null;
  return (state, now) => {
    since = state.status === 'buffering' ? (since ?? now) : null;
    return troubleOf(state, since, now);
  };
}
