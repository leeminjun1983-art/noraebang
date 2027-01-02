import { isVideoId } from '@gk/shared-types';
import type { YTNamespace, YTPlayer, YTPlayerVars } from './api-types';
import type { PlayerErrorInfo } from './errors';
import { loadYouTubeApi } from './loader';
import { initialPlayerState, reducePlayerState, type PlayerEvent, type PlayerState } from './state';

/**
 * Parameters of the embedded player. The native controls stay on and nothing of the player is
 * hidden or covered (YouTube API terms; work order §5.2).
 */
export function buildPlayerVars(input: { origin: string; locale?: string; startSeconds?: number; mute?: boolean; autoplay?: boolean }): YTPlayerVars {
  const vars: YTPlayerVars = { autoplay: input.autoplay === false ? 0 : 1, controls: 1, playsinline: 1, rel: 0, enablejsapi: 1, origin: input.origin };
  if (input.locale) vars.hl = input.locale;
  if (input.startSeconds && input.startSeconds > 0) vars.start = Math.floor(input.startSeconds);
  if (input.mute) vars.mute = 1;
  return vars;
}

/** The embedded player must be at least 200 × 200 px (YouTube's minimum for embedded players). */
export const MIN_PLAYER_SIZE = 200;

export interface PlayerControllerOptions {
  /** Element the player fills. The controller owns its content. */
  container: HTMLElement;
  onState?: (state: PlayerState) => void;
  /** The video played to its end. */
  onEnded?: (videoId: string) => void;
  onError?: (error: PlayerErrorInfo, videoId: string | null) => void;
  /** Player language (BCP 47), e.g. the app locale. */
  locale?: string;
  /** How long to wait for playback to start before autoplay counts as blocked (default 3.5 s). */
  autoplayCheckMs?: number;
  /** Injected for tests; defaults to the official loader. */
  loadApi?: () => Promise<YTNamespace>;
  /**
   * A player that starts silent (the choreography video beside the karaoke video, D-095): muted when
   * it is ready and when it loads a video. The visitor can still turn the sound on with its controls.
   */
  muted?: boolean;
  /**
   * False for a player the visitor starts with its own play button (the choreography video): a
   * video is only cued, never started by the app on loading. Default true.
   */
  autoplay?: boolean;
}

export interface PlayerController {
  getState(): PlayerState;
  /** Load a video and start it. */
  load(videoId: string, options?: { startSeconds?: number }): void;
  play(): void;
  pause(): void;
  /** Start the video again from its beginning. */
  restart(): void;
  seekTo(seconds: number): void;
  /** Current position in seconds (0 when nothing is loaded). */
  getCurrentTime(): number;
  getDuration(): number;
  setPlaybackRate(rate: number): void;
  /**
   * D-120: lets a player made `muted` be heard for a while (the operator's timing check from the
   * sound) and silent again. Players that are never muted do not offer it.
   */
  setSound?(on: boolean): void;
  /** D-262: silent while a phone plays the sound of this song, and as it was before afterwards. */
  setSilent?(on: boolean): void;
  getPlaybackRate(): number;
  getAvailablePlaybackRates(): number[];
  /** Title and channel as the player reports them (used to fill in songs added by link). */
  getVideoData(): { title: string; author: string } | null;
  /** Try again after a failure: reload the API if needed, then the current video. */
  retry(): void;
  /** Unload the video and show nothing. */
  stop(): void;
  destroy(): void;
}

/**
 * Wraps the official YouTube IFrame Player API (work order §5). The player is the unmodified
 * YouTube embed: this module only loads videos by id, forwards play / pause / seek and listens
 * to its events. It never reads media data.
 */
export function createPlayerController(options: PlayerControllerOptions): PlayerController {
  const loadApi = options.loadApi ?? (() => loadYouTubeApi());
  const autoplayCheckMs = options.autoplayCheckMs ?? 3500;
  const autoplay = options.autoplay !== false;
  let state = initialPlayerState();
  let player: YTPlayer | null = null;
  let playerReady = false;
  let creating = false;
  let destroyed = false;
  let wanted: { videoId: string; startSeconds: number } | null = null;
  let autoplayTimer: ReturnType<typeof setTimeout> | null = null;

  const dispatch = (event: PlayerEvent) => {
    const next = reducePlayerState(state, event);
    if (next === state) return;
    const previous = state;
    state = next;
    options.onState?.(state);
    if (state.status === 'ended' && previous.status !== 'ended' && state.videoId) options.onEnded?.(state.videoId);
    if (state.status === 'error' && state.error && state.error !== previous.error) options.onError?.(state.error, state.videoId);
  };

  const clearAutoplayTimer = () => {
    if (autoplayTimer) clearTimeout(autoplayTimer);
    autoplayTimer = null;
  };
  const armAutoplayTimer = () => {
    clearAutoplayTimer();
    autoplayTimer = setTimeout(() => dispatch({ type: 'autoplay-timeout' }), autoplayCheckMs);
  };

  const safely = <T>(fallback: T, action: (p: YTPlayer) => T): T => {
    if (!player || !playerReady) return fallback;
    try {
      return action(player);
    } catch {
      return fallback;
    }
  };

  /** Events of a video that is no longer the wanted one are ignored. */
  const isCurrent = (target: YTPlayer) => {
    try {
      const id = target.getVideoData?.()?.video_id;
      return !id || id === state.videoId;
    } catch {
      return true;
    }
  };

  const startWanted = () => {
    if (!player || !playerReady || !wanted) return;
    try {
      if (autoplay) {
        player.loadVideoById({ videoId: wanted.videoId, startSeconds: wanted.startSeconds });
        armAutoplayTimer();
      } else if (player.cueVideoById) player.cueVideoById({ videoId: wanted.videoId, startSeconds: wanted.startSeconds });
      // A player that cannot only prepare a video is never asked to play one on its own.
      else dispatch({ type: 'yt-error', code: null });
      mute();
    } catch {
      dispatch({ type: 'yt-error', code: null });
    }
  };

  const createPlayer = (YT: YTNamespace) => {
    if (destroyed || player || !wanted) return;
    const mount = options.container.ownerDocument.createElement('div');
    options.container.replaceChildren(mount);
    const first = wanted;
    player = new YT.Player(mount, {
      width: '100%',
      height: '100%',
      videoId: first.videoId,
      playerVars: buildPlayerVars({ origin: options.container.ownerDocument.defaultView?.location.origin ?? '', locale: options.locale, startSeconds: first.startSeconds, mute: options.muted, autoplay }),
      events: {
        onReady: () => {
          if (destroyed) return;
          playerReady = true;
          mute();
          // Another song may have been requested while the player was starting.
          if (wanted && wanted !== first) startWanted();
          else if (autoplay) armAutoplayTimer();
        },
        onStateChange: (event) => {
          if (destroyed || !isCurrent(event.target)) return;
          dispatch({ type: 'yt-state', value: event.data });
          if (state.status === 'playing' || state.status === 'buffering' || state.status === 'ended') clearAutoplayTimer();
        },
        onError: (event) => {
          if (destroyed || !isCurrent(event.target)) return;
          clearAutoplayTimer();
          dispatch({ type: 'yt-error', code: event.data });
        },
      },
    });
  };

  const ensurePlayer = () => {
    if (destroyed || creating) return;
    if (player) {
      startWanted();
      return;
    }
    creating = true;
    loadApi().then(
      (YT) => {
        creating = false;
        if (destroyed) return;
        dispatch({ type: 'api-ready' });
        try {
          createPlayer(YT);
        } catch {
          player = null;
          dispatch({ type: 'api-failed' });
        }
      },
      () => {
        creating = false;
        if (!destroyed) dispatch({ type: 'api-failed' });
      },
    );
  };

  let soundOn = false;
  let silent = false;
  const mute = () => {
    if (!silent && (!options.muted || soundOn)) return;
    safely(undefined, (p) => {
      if (!p.isMuted?.()) p.mute?.();
    });
  };

  const play = () => {
    dispatch({ type: 'user-play' });
    safely(undefined, (p) => p.playVideo());
    if (state.status === 'loading') armAutoplayTimer();
  };

  return {
    getState: () => state,

    load(videoId, loadOptions) {
      if (destroyed || !isVideoId(videoId)) return;
      wanted = { videoId, startSeconds: Math.max(0, loadOptions?.startSeconds ?? 0) };
      clearAutoplayTimer();
      dispatch({ type: 'load', videoId });
      ensurePlayer();
    },

    play,
    pause: () => safely(undefined, (p) => p.pauseVideo()),
    restart() {
      safely(undefined, (p) => p.seekTo(0, true));
      play();
    },
    seekTo: (seconds) => safely(undefined, (p) => p.seekTo(Math.max(0, seconds), true)),
    getCurrentTime: () => safely(0, (p) => Number(p.getCurrentTime()) || 0),
    getDuration: () => safely(0, (p) => Number(p.getDuration()) || 0),
    setPlaybackRate: (rate) => safely(undefined, (p) => p.setPlaybackRate(rate)),
    setSound: (on) => {
      soundOn = on;
      if (on) safely(undefined, (p) => p.unMute?.());
      else mute();
    },
    setSilent: (on) => {
      if (silent === on) return;
      silent = on;
      if (on || options.muted) mute();
      else safely(undefined, (p) => p.unMute?.());
    },
    getPlaybackRate: () => safely(1, (p) => Number(p.getPlaybackRate()) || 1),
    getAvailablePlaybackRates: () => safely([1], (p) => p.getAvailablePlaybackRates()),
    getVideoData: () =>
      safely(null, (p) => {
        const data = p.getVideoData?.();
        if (!data || (data.video_id && data.video_id !== state.videoId)) return null;
        const title = typeof data.title === 'string' ? data.title : '';
        return title ? { title, author: typeof data.author === 'string' ? data.author : '' } : null;
      }),

    retry() {
      if (destroyed || !wanted) return;
      clearAutoplayTimer();
      dispatch({ type: 'load', videoId: wanted.videoId });
      ensurePlayer();
    },

    stop() {
      wanted = null;
      clearAutoplayTimer();
      safely(undefined, (p) => p.stopVideo());
      dispatch({ type: 'stop' });
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearAutoplayTimer();
      try {
        player?.destroy();
      } catch {
        // The iframe may already be gone.
      }
      player = null;
      playerReady = false;
      options.container.replaceChildren();
    },
  };
}
