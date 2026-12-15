import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MIN_PLAYER_SIZE,
  PLAYER_ERRORS,
  YOUTUBE_IFRAME_API_URL,
  YT_STATE,
  buildPlayerVars,
  createPlayerController,
  initialPlayerState,
  isVideoRefused,
  loadYouTubeApi,
  mapPlayerError,
  reducePlayerState,
  resetYouTubeApiLoader,
  type PlayerEvent,
  type PlayerState,
  type YTNamespace,
  type YTPlayer,
  type YTPlayerOptions,
} from './index';

const run = (...events: PlayerEvent[]): PlayerState => events.reduce(reducePlayerState, initialPlayerState());
const load = (videoId = 'video000001'): PlayerEvent => ({ type: 'load', videoId });
const yt = (value: number): PlayerEvent => ({ type: 'yt-state', value });

describe('M03 player error codes [F-M03-03]', () => {
  it('maps the documented YouTube error codes', () => {
    expect(mapPlayerError(100)).toEqual({ code: PLAYER_ERRORS.PLAYER_VIDEO_NOT_FOUND, ytCode: 100, videoUnplayable: true });
    expect(mapPlayerError(101)).toEqual({ code: PLAYER_ERRORS.PLAYER_EMBED_BLOCKED, ytCode: 101, videoUnplayable: true });
    expect(mapPlayerError(150)).toEqual({ code: PLAYER_ERRORS.PLAYER_EMBED_BLOCKED, ytCode: 150, videoUnplayable: true });
    expect(mapPlayerError(2)).toMatchObject({ code: PLAYER_ERRORS.PLAYER_INVALID_VIDEO, videoUnplayable: true });
    expect(mapPlayerError(5)).toMatchObject({ code: PLAYER_ERRORS.PLAYER_PLAYBACK_ERROR, videoUnplayable: true });
  });

  it('treats a configuration problem as not the video\'s fault and unknown codes as unplayable', () => {
    expect(mapPlayerError(153)).toEqual({ code: PLAYER_ERRORS.PLAYER_CONFIG_ERROR, ytCode: 153, videoUnplayable: false });
    expect(mapPlayerError(999)).toEqual({ code: PLAYER_ERRORS.PLAYER_UNKNOWN_ERROR, ytCode: 999, videoUnplayable: true });
    expect(mapPlayerError('boom')).toEqual({ code: PLAYER_ERRORS.PLAYER_UNKNOWN_ERROR, ytCode: null, videoUnplayable: true });
  });

  it('names the errors that belong to the video itself, the same for every visitor (one list for the whole app)', () => {
    for (const ytCode of [2, 100, 101, 150]) expect(isVideoRefused(mapPlayerError(ytCode).code)).toBe(true);
    // A browser that cannot decode the video, a page set up wrongly or a player that did not load say nothing about the video.
    for (const ytCode of [5, 153, 999]) expect(isVideoRefused(mapPlayerError(ytCode).code)).toBe(false);
    expect(isVideoRefused(PLAYER_ERRORS.PLAYER_API_LOAD_FAILED)).toBe(false);
  });
});

describe('M03 player state machine [F-M03-01]', () => {
  it('follows a normal playback: loading → buffering → playing → paused → playing → ended [F-M03-02]', () => {
    expect(run(load()).status).toBe('loading');
    expect(run(load(), yt(YT_STATE.UNSTARTED)).status).toBe('loading');
    expect(run(load(), yt(YT_STATE.BUFFERING)).status).toBe('buffering');
    expect(run(load(), yt(YT_STATE.BUFFERING), yt(YT_STATE.PLAYING)).status).toBe('playing');
    expect(run(load(), yt(YT_STATE.PLAYING), yt(YT_STATE.PAUSED)).status).toBe('paused');
    expect(run(load(), yt(YT_STATE.PLAYING), yt(YT_STATE.PAUSED), yt(YT_STATE.PLAYING)).status).toBe('playing');
    const ended = run(load(), yt(YT_STATE.PLAYING), yt(YT_STATE.ENDED));
    expect(ended).toMatchObject({ status: 'ended', videoId: 'video000001', error: null });
  });

  it('ignores an "ended" or "paused" signal for a video that never started', () => {
    expect(run(load(), yt(YT_STATE.ENDED)).status).toBe('loading');
    expect(run(load(), yt(YT_STATE.PAUSED)).status).toBe('loading');
    expect(run(yt(YT_STATE.PLAYING)).status).toBe('idle');
  });

  it('detects blocked autoplay and recovers when the user starts playback [F-M03-04]', () => {
    const blocked = run(load(), yt(YT_STATE.UNSTARTED), { type: 'autoplay-timeout' });
    expect(blocked.status).toBe('blocked');
    expect(run(load(), yt(YT_STATE.CUED), { type: 'autoplay-timeout' }).status).toBe('blocked');
    expect(reducePlayerState(blocked, { type: 'user-play' }).status).toBe('loading');
    expect(reducePlayerState(blocked, yt(YT_STATE.PLAYING)).status).toBe('playing');
    // A video that is already playing is not "blocked" by a late timer.
    expect(run(load(), yt(YT_STATE.PLAYING), { type: 'autoplay-timeout' }).status).toBe('playing');
    expect(run(load(), yt(YT_STATE.BUFFERING), { type: 'autoplay-timeout' }).status).toBe('buffering');
  });

  it('reports video errors and clears them when a new video is loaded or playback resumes [F-M03-03]', () => {
    const failed = run(load(), { type: 'yt-error', code: 150 });
    expect(failed).toMatchObject({ status: 'error', error: { code: PLAYER_ERRORS.PLAYER_EMBED_BLOCKED, videoUnplayable: true } });
    expect(reducePlayerState(failed, yt(YT_STATE.BUFFERING)).status).toBe('error');
    expect(reducePlayerState(failed, yt(YT_STATE.PLAYING))).toMatchObject({ status: 'playing', error: null });
    const next = reducePlayerState(failed, load('video000002'));
    expect(next).toMatchObject({ status: 'loading', videoId: 'video000002', error: null, loadCount: 2 });
    expect(run({ type: 'yt-error', code: 100 }).status).toBe('idle');
  });

  it('reports an API loading failure and recovers on retry [F-M03-06]', () => {
    const failed = run(load(), { type: 'api-failed' });
    expect(failed).toMatchObject({ status: 'error', apiReady: false, error: { code: PLAYER_ERRORS.PLAYER_API_LOAD_FAILED, videoUnplayable: false } });
    const retried = [load(), { type: 'api-ready' } as PlayerEvent, yt(YT_STATE.PLAYING)].reduce(reducePlayerState, failed);
    expect(retried).toMatchObject({ status: 'playing', apiReady: true, error: null });
  });

  it('stops and returns the same object when nothing changes', () => {
    const playing = run(load(), yt(YT_STATE.PLAYING));
    expect(reducePlayerState(playing, yt(YT_STATE.PLAYING))).toBe(playing);
    expect(reducePlayerState(playing, { type: 'user-play' })).toBe(playing);
    expect(reducePlayerState(playing, { type: 'stop' })).toMatchObject({ status: 'idle', videoId: null });
    expect(reducePlayerState(playing, { type: 'nope' } as unknown as PlayerEvent)).toBe(playing);
  });
});

describe('M03 player parameters [F-M03-07]', () => {
  it('keeps the native YouTube controls and identifies the embedding page', () => {
    expect(buildPlayerVars({ origin: 'https://sing.example', locale: 'ko' })).toEqual({ autoplay: 1, controls: 1, playsinline: 1, rel: 0, enablejsapi: 1, origin: 'https://sing.example', hl: 'ko' });
    expect(buildPlayerVars({ origin: 'https://sing.example', startSeconds: 12.7 }).start).toBe(12);
    expect(buildPlayerVars({ origin: 'x' })).not.toHaveProperty('start');
    expect(MIN_PLAYER_SIZE).toBe(200);
  });
});

/** Minimal stand-ins for `window` / `document` — enough for the loader. */
function fakePage() {
  const scripts: Array<{ src: string; async: boolean; onerror: (() => void) | null; removed: boolean; attributes: Record<string, string> }> = [];
  const win: { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void } = {};
  const doc = {
    createElement: () => {
      const script = {
        src: '', async: false, onerror: null as (() => void) | null, removed: false, attributes: {} as Record<string, string>,
        setAttribute(name: string, value: string) { script.attributes[name] = value; },
        remove() { script.removed = true; },
      };
      return script as unknown as HTMLElement;
    },
    head: { appendChild: (node: unknown) => { scripts.push(node as (typeof scripts)[number]); return node; } },
  };
  return { win, doc: doc as unknown as Pick<Document, 'createElement' | 'head'>, scripts };
}
const fakeNamespace = (): YTNamespace => ({ Player: class {} as unknown as YTNamespace['Player'] });

describe('M03 loading the YouTube IFrame Player API [F-M03-06]', () => {
  beforeEach(() => resetYouTubeApiLoader());
  afterEach(() => vi.useRealTimers());

  it('injects the official script once and resolves when the API announces itself', async () => {
    const { win, doc, scripts } = fakePage();
    const earlier = vi.fn();
    win.onYouTubeIframeAPIReady = earlier;
    const first = loadYouTubeApi({ window: win, document: doc });
    const second = loadYouTubeApi({ window: win, document: doc });
    expect(second).toBe(first);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toMatchObject({ src: 'https://www.youtube.com/iframe_api', async: true });
    expect(YOUTUBE_IFRAME_API_URL).toBe('https://www.youtube.com/iframe_api');
    win.YT = fakeNamespace();
    win.onYouTubeIframeAPIReady!();
    await expect(first).resolves.toBe(win.YT);
    expect(earlier).toHaveBeenCalledTimes(1);
    // Already loaded: no new script.
    await expect(loadYouTubeApi({ window: win, document: doc })).resolves.toBe(win.YT);
    expect(scripts).toHaveLength(1);
  });

  it('fails with PLAYER_API_LOAD_FAILED on a network error and retries on the next call', async () => {
    const { win, doc, scripts } = fakePage();
    const first = loadYouTubeApi({ window: win, document: doc });
    scripts[0]!.onerror!();
    await expect(first).rejects.toMatchObject({ code: PLAYER_ERRORS.PLAYER_API_LOAD_FAILED, retryable: true });
    expect(scripts[0]!.removed).toBe(true);
    const second = loadYouTubeApi({ window: win, document: doc });
    expect(scripts).toHaveLength(2);
    win.YT = fakeNamespace();
    win.onYouTubeIframeAPIReady!();
    await expect(second).resolves.toBe(win.YT);
  });

  it('gives up after the timeout, and when the script loads without providing the API', async () => {
    vi.useFakeTimers();
    const slow = fakePage();
    const pending = loadYouTubeApi({ window: slow.win, document: slow.doc, timeoutMs: 5000 });
    const outcome = pending.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await outcome).toMatchObject({ code: PLAYER_ERRORS.PLAYER_API_LOAD_FAILED });

    resetYouTubeApiLoader();
    const broken = fakePage();
    const second = loadYouTubeApi({ window: broken.win, document: broken.doc });
    broken.win.onYouTubeIframeAPIReady!();
    await expect(second).rejects.toMatchObject({ code: PLAYER_ERRORS.PLAYER_API_LOAD_FAILED });
    await expect(loadYouTubeApi({ window: {}, document: undefined })).rejects.toMatchObject({ code: PLAYER_ERRORS.PLAYER_API_LOAD_FAILED });
  });
});

/** A scriptable YT.Player stand-in that records calls and lets the test fire events. */
function fakeYouTube() {
  const players: FakePlayer[] = [];
  class FakePlayer implements YTPlayer {
    videoId: string;
    calls: string[] = [];
    destroyed = false;
    constructor(public target: unknown, public options: YTPlayerOptions) {
      this.videoId = options.videoId ?? '';
      players.push(this);
    }
    ready() { this.options.events?.onReady?.({ target: this }); }
    state(value: number) { this.options.events?.onStateChange?.({ target: this, data: value }); }
    fail(code: number) { this.options.events?.onError?.({ target: this, data: code }); }
    loadVideoById(options: { videoId: string; startSeconds?: number }) { this.videoId = options.videoId; this.calls.push(`load:${options.videoId}@${options.startSeconds ?? 0}`); }
    playVideo() { this.calls.push('play'); }
    pauseVideo() { this.calls.push('pause'); }
    stopVideo() { this.calls.push('stop'); }
    seekTo(seconds: number) { this.calls.push(`seek:${seconds}`); }
    getCurrentTime() { return 42.5; }
    getDuration() { return 200; }
    getPlayerState() { return 1; }
    getVideoData() { return { video_id: this.videoId, title: `Title of ${this.videoId}`, author: 'Channel' }; }
    setPlaybackRate(rate: number) { this.calls.push(`rate:${rate}`); }
    getPlaybackRate() { return 1; }
    getAvailablePlaybackRates() { return [0.5, 1, 1.5]; }
    destroy() { this.destroyed = true; }
  }
  return { YT: { Player: FakePlayer } as unknown as YTNamespace, players };
}

function fakeContainer() {
  const children: unknown[] = [];
  return {
    children,
    element: {
      ownerDocument: { createElement: () => ({ tag: 'div' }), defaultView: { location: { origin: 'https://sing.example' } } },
      replaceChildren: (...nodes: unknown[]) => { children.length = 0; children.push(...nodes); },
    } as unknown as HTMLElement,
  };
}

describe('M03 player controller [F-M03-01]', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function setup(overrides: { loadApi?: () => Promise<YTNamespace> } = {}) {
    const { YT, players } = fakeYouTube();
    const container = fakeContainer();
    const states: string[] = [];
    const ended: string[] = [];
    const errors: Array<[string, string | null]> = [];
    const controller = createPlayerController({
      container: container.element,
      locale: 'ko',
      autoplayCheckMs: 3000,
      loadApi: overrides.loadApi ?? (async () => YT),
      onState: (state) => states.push(state.status),
      onEnded: (videoId) => ended.push(videoId),
      onError: (error, videoId) => errors.push([error.code, videoId]),
    });
    return { controller, players, container, states, ended, errors, YT };
  }

  it('creates the official player for the first video and reuses it for the next ones', async () => {
    const { controller, players, container, states } = await setup();
    controller.load('video000001');
    expect(controller.getState()).toMatchObject({ status: 'loading', videoId: 'video000001' });
    await vi.advanceTimersByTimeAsync(0);
    expect(players).toHaveLength(1);
    expect(container.children).toHaveLength(1);
    expect(players[0]!.options).toMatchObject({ width: '100%', height: '100%', videoId: 'video000001', playerVars: { controls: 1, autoplay: 1, origin: 'https://sing.example', hl: 'ko' } });
    players[0]!.ready();
    players[0]!.state(YT_STATE.BUFFERING);
    players[0]!.state(YT_STATE.PLAYING);
    expect(states).toEqual(['loading', 'loading', 'buffering', 'playing']);

    controller.load('video000002', { startSeconds: 30 });
    expect(players).toHaveLength(1);
    expect(players[0]!.calls).toEqual(['load:video000002@30']);
    expect(controller.getState()).toMatchObject({ status: 'loading', videoId: 'video000002', loadCount: 2 });
  });

  it('forwards play, pause, seek and speed, and reads position and video data', async () => {
    const { controller, players } = await setup();
    // Before anything is loaded the calls are harmless.
    controller.play();
    controller.pause();
    expect(controller.getCurrentTime()).toBe(0);
    expect(controller.getVideoData()).toBeNull();

    controller.load('video000001');
    await vi.advanceTimersByTimeAsync(0);
    players[0]!.ready();
    players[0]!.state(YT_STATE.PLAYING);
    controller.pause();
    controller.play();
    controller.seekTo(-5);
    controller.seekTo(61.5);
    controller.setPlaybackRate(0.75);
    controller.restart();
    expect(players[0]!.calls).toEqual(['pause', 'play', 'seek:0', 'seek:61.5', 'rate:0.75', 'seek:0', 'play']);
    expect(controller.getCurrentTime()).toBe(42.5);
    expect(controller.getDuration()).toBe(200);
    expect(controller.getPlaybackRate()).toBe(1);
    expect(controller.getAvailablePlaybackRates()).toEqual([0.5, 1, 1.5]);
    expect(controller.getVideoData()).toEqual({ title: 'Title of video000001', author: 'Channel' });
  });

  it('announces the end of a video exactly once [F-M03-02]', async () => {
    const { controller, players, ended } = await setup();
    controller.load('video000001');
    await vi.advanceTimersByTimeAsync(0);
    players[0]!.ready();
    players[0]!.state(YT_STATE.PLAYING);
    players[0]!.state(YT_STATE.ENDED);
    players[0]!.state(YT_STATE.ENDED);
    expect(ended).toEqual(['video000001']);
    expect(controller.getState().status).toBe('ended');
  });

  it('ignores events that belong to a video that is no longer wanted', async () => {
    const { controller, players, ended, errors } = await setup();
    controller.load('video000001');
    await vi.advanceTimersByTimeAsync(0);
    players[0]!.ready();
    players[0]!.state(YT_STATE.PLAYING);
    controller.load('video000002');
    // The player still reports the old video for a moment.
    players[0]!.videoId = 'video000001';
    players[0]!.state(YT_STATE.ENDED);
    players[0]!.fail(100);
    expect(ended).toEqual([]);
    expect(errors).toEqual([]);
    expect(controller.getState()).toMatchObject({ status: 'loading', videoId: 'video000002' });
  });

  it('shows "blocked" when playback does not start by itself, and plays after a tap [F-M03-04]', async () => {
    const { controller, players } = await setup();
    controller.load('video000001');
    await vi.advanceTimersByTimeAsync(0);
    players[0]!.ready();
    players[0]!.state(YT_STATE.UNSTARTED);
    await vi.advanceTimersByTimeAsync(2999);
    expect(controller.getState().status).toBe('loading');
    await vi.advanceTimersByTimeAsync(1);
    expect(controller.getState().status).toBe('blocked');
    controller.play();
    expect(players[0]!.calls).toEqual(['play']);
    expect(controller.getState().status).toBe('loading');
    players[0]!.state(YT_STATE.PLAYING);
    expect(controller.getState().status).toBe('playing');
    // No late "blocked" once it plays.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(controller.getState().status).toBe('playing');
  });

  it('reports unplayable videos with the video id [F-M03-03]', async () => {
    const { controller, players, errors } = await setup();
    controller.load('video000001');
    await vi.advanceTimersByTimeAsync(0);
    players[0]!.ready();
    players[0]!.fail(150);
    expect(errors).toEqual([[PLAYER_ERRORS.PLAYER_EMBED_BLOCKED, 'video000001']]);
    expect(controller.getState()).toMatchObject({ status: 'error', error: { ytCode: 150 } });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(controller.getState().status).toBe('error');
    controller.retry();
    expect(players[0]!.calls).toEqual(['load:video000001@0']);
    expect(controller.getState().status).toBe('loading');
  });

  it('reports a failed API load and retries it [F-M03-06]', async () => {
    const { YT, players } = fakeYouTube();
    let attempts = 0;
    const { controller, errors } = await setup({
      loadApi: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('offline');
        return YT;
      },
    });
    controller.load('video000001');
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getState()).toMatchObject({ status: 'error', error: { code: PLAYER_ERRORS.PLAYER_API_LOAD_FAILED } });
    expect(errors).toEqual([[PLAYER_ERRORS.PLAYER_API_LOAD_FAILED, 'video000001']]);
    controller.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(2);
    expect(players).toHaveLength(1);
    expect(players[0]!.options.videoId).toBe('video000001');
    expect(controller.getState()).toMatchObject({ status: 'loading', apiReady: true, error: null });
  });

  it('loads the latest request when songs change while the player is still starting', async () => {
    const { controller, players } = await setup();
    controller.load('video000001');
    controller.load('video000002');
    await vi.advanceTimersByTimeAsync(0);
    expect(players).toHaveLength(1);
    expect(players[0]!.options.videoId).toBe('video000002');
    controller.load('video000003');
    expect(players[0]!.calls).toEqual([]);
    players[0]!.ready();
    expect(players[0]!.calls).toEqual(['load:video000003@0']);
  });

  it('rejects malformed ids, stops, and cleans up on destroy', async () => {
    const { controller, players, container } = await setup();
    controller.load('bad id!');
    expect(controller.getState().status).toBe('idle');
    controller.load('video000001');
    await vi.advanceTimersByTimeAsync(0);
    players[0]!.ready();
    players[0]!.state(YT_STATE.PLAYING);
    controller.stop();
    expect(players[0]!.calls).toEqual(['stop']);
    expect(controller.getState()).toMatchObject({ status: 'idle', videoId: null });
    controller.retry();
    expect(controller.getState().status).toBe('idle');
    controller.destroy();
    controller.destroy();
    expect(players[0]!.destroyed).toBe(true);
    expect(container.children).toHaveLength(0);
    controller.load('video000002');
    expect(controller.getState().status).toBe('idle');
    // Events after destroy are ignored.
    players[0]!.state(YT_STATE.ENDED);
    expect(controller.getState().status).toBe('idle');
  });
});
