import { apiLoadError, mapPlayerError, type PlayerErrorInfo } from './errors';

/**
 * What the karaoke app needs to know about the player:
 *  idle      nothing loaded
 *  loading   a video was requested and has not started yet
 *  cued      the video is ready but was not asked to start
 *  buffering / playing / paused / ended   as reported by the player
 *  blocked   playback did not start by itself (the browser blocked autoplay): a tap is needed
 *  error     the API or the video failed — see `error`
 */
export type PlayerStatus = 'idle' | 'loading' | 'cued' | 'buffering' | 'playing' | 'paused' | 'ended' | 'blocked' | 'error';

export interface PlayerState {
  status: PlayerStatus;
  videoId: string | null;
  error: PlayerErrorInfo | null;
  /** True once the YouTube IFrame Player API is loaded. */
  apiReady: boolean;
  /** Counts the videos requested so far (lets consumers tell a reload of the same video apart). */
  loadCount: number;
}

/** State values of the YouTube IFrame Player API (`YT.PlayerState`). */
export const YT_STATE = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const;

export type PlayerEvent =
  | { type: 'load'; videoId: string }
  | { type: 'api-ready' }
  | { type: 'api-failed' }
  | { type: 'yt-state'; value: number }
  | { type: 'yt-error'; code: unknown }
  /** Playback was requested a while ago and still has not started. */
  | { type: 'autoplay-timeout' }
  /** The user pressed our play button. */
  | { type: 'user-play' }
  | { type: 'stop' };

export function initialPlayerState(): PlayerState {
  return { status: 'idle', videoId: null, error: null, apiReady: false, loadCount: 0 };
}

const STARTED: readonly PlayerStatus[] = ['buffering', 'playing', 'paused'];

/** Pure transition function of the player — no timers, no DOM. Unknown events change nothing. */
export function reducePlayerState(state: PlayerState, event: PlayerEvent): PlayerState {
  switch (event.type) {
    case 'load':
      return { ...state, status: 'loading', videoId: event.videoId, error: null, loadCount: state.loadCount + 1 };
    case 'api-ready':
      return state.apiReady ? state : { ...state, apiReady: true };
    case 'api-failed':
      return { ...state, status: 'error', apiReady: false, error: apiLoadError() };
    case 'stop':
      return { ...state, status: 'idle', videoId: null, error: null };
    case 'yt-error':
      if (!state.videoId) return state;
      return { ...state, status: 'error', error: mapPlayerError(event.code) };
    case 'autoplay-timeout':
      return state.status === 'loading' || state.status === 'cued' ? { ...state, status: 'blocked' } : state;
    case 'user-play':
      return state.status === 'blocked' || state.status === 'cued' ? { ...state, status: 'loading' } : state;
    case 'yt-state': {
      if (!state.videoId) return state;
      switch (event.value) {
        case YT_STATE.PLAYING:
          // Playing always wins: it also clears a transient error or a "blocked" notice.
          return state.status === 'playing' && !state.error ? state : { ...state, status: 'playing', error: null };
        case YT_STATE.BUFFERING:
          return state.status === 'error' || state.status === 'buffering' ? state : { ...state, status: 'buffering' };
        case YT_STATE.PAUSED:
          return STARTED.includes(state.status) && state.status !== 'paused' ? { ...state, status: 'paused' } : state;
        case YT_STATE.ENDED:
          // Only a video that had started can end (guards against stray events around a load).
          return STARTED.includes(state.status) ? { ...state, status: 'ended' } : state;
        case YT_STATE.CUED:
          return state.status === 'loading' ? { ...state, status: 'cued' } : state;
        default:
          return state; // UNSTARTED and unknown values: keep waiting
      }
    }
    default:
      return state;
  }
}
