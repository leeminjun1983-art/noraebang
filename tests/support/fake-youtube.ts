import type { BrowserContext, Page } from '@playwright/test';

/**
 * Test double for the YouTube IFrame Player API.
 *
 * The app loads `https://www.youtube.com/iframe_api` exactly as in production; the request is
 * intercepted and answered with this script, so the app's real player adapter code runs against
 * a fake `YT.Player` that follows the documented behaviour (states, events, error codes).
 * Real playback, ads and regional restrictions can only be verified on real devices
 * (docs/DEVICE_TESTS.md).
 *
 * Special video ids understood by the fake:
 *   ERR002xxxxx / ERR005… / ERR100… / ERR101… / ERR150… / ERR153…  → onError with that code
 *   BLOCKEDxxxx  → autoplay is "blocked": stays UNSTARTED until playVideo() follows a user click
 *   STUCKxxxxxx  → the first playVideo() does not take (black, UNSTARTED); once cued again it plays
 * Every other id plays; the duration is 8 seconds unless `window.__gkFakeYT.durations[id]` is set
 * (or `presetFakeYouTube` gave another default before the page loaded).
 * `window.__gkFakeYT.finish()` ends the current video immediately.
 */
export const FAKE_YOUTUBE_SCRIPT = String.raw`
(function () {
  if (window.YT && window.YT.Player) return;
  var State = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
  var preset = window.__gkFakeYTPreset || {};
  var registry = { players: [], secondary: [], durations: preset.durations || {}, defaultDuration: preset.defaultDuration || 8, log: [] };

  function Player(target, options) {
    var self = this;
    this.options = options || {};
    this.events = (options && options.events) || {};
    this.state = State.UNSTARTED;
    this.videoId = (options && options.videoId) || '';
    this.time = 0;
    this.rate = 1;
    this.volume = 100;
    // A player created muted is the silent choreography video beside the karaoke video (D-095):
    // it is listed apart, so that "the player" of a test stays the karaoke one.
    this.secondary = !!(options && options.playerVars && options.playerVars.mute);
    this.muted = this.secondary;
    this.destroyed = false;
    this.userActivated = false;
    this.timer = null;
    this.lastTick = 0;
    var host = typeof target === 'string' ? document.getElementById(target) : target;
    var frame = document.createElement('div');
    frame.setAttribute('data-testid', this.secondary ? 'fake-youtube-player-secondary' : 'fake-youtube-player');
    frame.setAttribute('data-fake-youtube', '1');
    frame.style.cssText = 'width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#000;color:#9aa;font:14px sans-serif;';
    frame.id = host && host.id ? host.id : '';
    if (host && host.parentNode) host.parentNode.replaceChild(frame, host);
    this.frame = frame;
    frame.addEventListener('click', function () { self.userActivated = true; });
    if (this.secondary) registry.secondary.push(this);
    else {
      registry.players.push(this);
      registry.current = this;
    }
    setTimeout(function () {
      if (self.destroyed) return;
      self.render();
      self.fire('onReady', { target: self });
      if (self.videoId) {
        var vars = self.options.playerVars || {};
        self.begin(!!vars.autoplay);
        self.time = Number(vars.start) || 0; // the documented "start" player parameter
      }
    }, 30);
  }

  Player.prototype.fire = function (name, payload) {
    registry.log.push(name + ':' + (payload && payload.data !== undefined ? payload.data : ''));
    var handler = this.events[name];
    if (typeof handler === 'function') {
      try { handler(payload); } catch (e) { setTimeout(function () { throw e; }, 0); }
    }
  };
  Player.prototype.render = function () {
    this.frame.setAttribute('data-video-id', this.videoId);
    this.frame.setAttribute('data-state', String(this.state));
    this.frame.textContent = 'FAKE YOUTUBE ' + this.videoId + ' state=' + this.state;
  };
  Player.prototype.setState = function (state) {
    if (this.destroyed) return;
    this.state = state;
    this.render();
    this.fire('onStateChange', { target: this, data: state });
  };
  Player.prototype.duration = function () {
    var d = registry.durations[this.videoId];
    return typeof d === 'number' ? d : registry.defaultDuration;
  };
  Player.prototype.stopClock = function () {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  };
  Player.prototype.startClock = function () {
    var self = this;
    this.stopClock();
    this.lastTick = Date.now();
    this.timer = setInterval(function () {
      var now = Date.now();
      self.time += ((now - self.lastTick) / 1000) * self.rate;
      self.lastTick = now;
      if (self.time >= self.duration()) {
        self.time = self.duration();
        self.stopClock();
        self.setState(State.ENDED);
      }
    }, 50);
  };
  Player.prototype.begin = function (autoplay) {
    var self = this;
    var id = this.videoId;
    this.stopClock();
    this.time = 0;
    var error = /^ERR(\d{3})/.exec(id) || ((preset.refused || []).indexOf(id) >= 0 ? [id, '150'] : null);
    if (error) {
      this.setState(State.UNSTARTED);
      setTimeout(function () { if (!self.destroyed && self.videoId === id) self.fire('onError', { target: self, data: Number(error[1]) }); }, 40);
      return;
    }
    if (!autoplay) { this.setState(State.CUED); return; }
    this.setState(State.UNSTARTED);
    if (/^BLOCKED/.test(id) && !this.userActivated) return; // autoplay blocked by the browser
    setTimeout(function () {
      if (self.destroyed || self.videoId !== id) return;
      self.setState(State.BUFFERING);
      setTimeout(function () {
        if (self.destroyed || self.videoId !== id) return;
        self.setState(State.PLAYING);
        self.startClock();
      }, 40);
    }, 40);
  };
  function idOf(arg) { return typeof arg === 'string' ? arg : (arg && arg.videoId) || ''; }
  function startOf(arg, second) { return typeof arg === 'object' && arg ? Number(arg.startSeconds || 0) : Number(second || 0); }
  Player.prototype.loadVideoById = function (arg, start) { this.videoId = idOf(arg); this.begin(true); this.time = startOf(arg, start); };
  Player.prototype.cueVideoById = function (arg, start) { this.recued = true; this.videoId = idOf(arg); this.begin(false); this.time = startOf(arg, start); };
  Player.prototype.playVideo = function () {
    if (this.destroyed || !this.videoId || /^ERR\d{3}/.test(this.videoId)) return;
    if (/^STUCK/.test(this.videoId) && !this.recued) { this.setState(State.UNSTARTED); return; }
    // The app going on after its own pause is not a tap of the visitor.
    if (this.state !== State.PAUSED) this.userActivated = true;
    if (this.state === State.ENDED) this.time = 0;
    if (this.state !== State.PLAYING) { this.setState(State.PLAYING); this.startClock(); }
  };
  Player.prototype.pauseVideo = function () {
    if (this.state === State.PLAYING || this.state === State.BUFFERING) { this.stopClock(); this.setState(State.PAUSED); }
  };
  Player.prototype.stopVideo = function () { this.stopClock(); this.time = 0; this.setState(State.CUED); };
  Player.prototype.seekTo = function (seconds) { this.time = Math.max(0, Math.min(Number(seconds) || 0, this.duration())); this.lastTick = Date.now(); };
  Player.prototype.getCurrentTime = function () { return this.time; };
  Player.prototype.getDuration = function () { return this.videoId ? this.duration() : 0; };
  Player.prototype.getPlayerState = function () { return this.state; };
  Player.prototype.getVideoData = function () { return { video_id: this.videoId, title: 'Fake video ' + this.videoId, author: 'Fake channel' }; };
  Player.prototype.getVideoUrl = function () { return 'https://www.youtube.com/watch?v=' + this.videoId; };
  Player.prototype.setPlaybackRate = function (rate) { this.rate = Number(rate) || 1; this.fire('onPlaybackRateChange', { target: this, data: this.rate }); };
  Player.prototype.getPlaybackRate = function () { return this.rate; };
  Player.prototype.getAvailablePlaybackRates = function () { return [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]; };
  Player.prototype.setVolume = function (v) { this.volume = Number(v); };
  Player.prototype.getVolume = function () { return this.volume; };
  Player.prototype.mute = function () { this.muted = true; };
  Player.prototype.unMute = function () { this.muted = false; };
  Player.prototype.isMuted = function () { return this.muted; };
  Player.prototype.setSize = function () {};
  Player.prototype.getIframe = function () { return this.frame; };
  Player.prototype.destroy = function () {
    this.destroyed = true;
    this.stopClock();
    if (this.frame && this.frame.parentNode) this.frame.parentNode.removeChild(this.frame);
    var index = registry.players.indexOf(this);
    if (index >= 0) registry.players.splice(index, 1);
    var second = registry.secondary.indexOf(this);
    if (second >= 0) registry.secondary.splice(second, 1);
    if (registry.current === this) registry.current = registry.players[registry.players.length - 1] || null;
  };

  registry.finish = function () {
    var p = registry.current;
    if (!p || p.destroyed) return false;
    p.stopClock();
    p.time = p.duration();
    p.setState(State.ENDED);
    return true;
  };
  registry.fail = function (code) {
    var p = registry.current;
    if (p && !p.destroyed) p.fire('onError', { target: p, data: code });
  };
  registry.seek = function (seconds) { var p = registry.current; if (p) p.seekTo(seconds); };
  /** The silent second player (choreography video): what it shows, and "the visitor presses its play button". */
  registry.secondarySnapshot = function () {
    var p = registry.secondary[registry.secondary.length - 1];
    return p && !p.destroyed ? { videoId: p.videoId, state: p.state, time: p.time, rate: p.rate, muted: p.muted, players: registry.secondary.length } : null;
  };
  registry.playSecondary = function () {
    var p = registry.secondary[registry.secondary.length - 1];
    if (p && !p.destroyed) p.playVideo();
  };
  registry.pauseSecondary = function () {
    var p = registry.secondary[registry.secondary.length - 1];
    if (p && !p.destroyed) p.pauseVideo();
  };
  registry.snapshot = function () {
    var p = registry.current;
    return p && !p.destroyed ? { videoId: p.videoId, state: p.state, time: p.time, rate: p.rate, players: registry.players.length } : null;
  };

  window.__gkFakeYT = registry;
  window.YT = { Player: Player, PlayerState: State, loaded: 1, ready: function (fn) { fn(); } };
  setTimeout(function () { if (typeof window.onYouTubeIframeAPIReady === 'function') window.onYouTubeIframeAPIReady(); }, 0);
})();
`;

/** 1×1 dark pixel so thumbnail <img> elements load without the network. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYGD4DwABBAEAgLvRWwAAAABJRU5ErkJggg==', 'base64');

function thumbnailSvg(videoId: string): string {
  let hash = 0;
  for (const ch of videoId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="hsl(${hue} 45% 28%)"/><circle cx="160" cy="90" r="34" fill="hsl(${hue} 60% 55%)"/><path d="M150 72v36l30-18z" fill="#fff"/></svg>`;
}

/**
 * Route all YouTube traffic of this page (or of every page of a browser context) to local test
 * doubles, so that nothing leaves the machine. Contexts a test creates itself need this call too.
 */
export async function installFakeYouTube(page: Page | BrowserContext): Promise<void> {
  await page.route(/^https:\/\/(www\.)?youtube(-nocookie)?\.com\/iframe_api.*/, (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: FAKE_YOUTUBE_SCRIPT }),
  );
  await page.route(/^https:\/\/i\d?\.ytimg\.com\/vi(_webp)?\/([^/]+)\/.*/, (route) => {
    const match = /\/vi(?:_webp)?\/([^/]+)\//.exec(route.request().url());
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: thumbnailSvg(match?.[1] ?? 'x') });
  });
  await page.route(/^https:\/\/([a-z0-9-]+\.)?(youtube(-nocookie)?\.com|ytimg\.com|ggpht\.com|googlevideo\.com)\/.*/, (route) => {
    const url = route.request().url();
    if (/iframe_api/.test(url) || /\/vi(_webp)?\//.test(url)) return route.fallback();
    if (route.request().resourceType() === 'image') return route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL });
    return route.fulfill({ status: 204, body: '' });
  });
}

/**
 * Give the fake player other video lengths (seconds) for every page load that follows, e.g. to
 * test resuming in the middle of a song after a reload.
 */
export async function presetFakeYouTube(page: Page, preset: { defaultDuration?: number; durations?: Record<string, number>; /** Refused by the player (error 150). */ refused?: string[] }): Promise<void> {
  await page.addInitScript((value) => {
    (window as unknown as { __gkFakeYTPreset?: unknown }).__gkFakeYTPreset = value;
  }, preset);
}

/** The choreography video's player (D-095), or null when there is none. */
export async function secondaryPlayerState(page: Page): Promise<{ videoId: string; state: number; time: number; rate: number; muted: boolean; players: number } | null> {
  return page.evaluate(() => (window as unknown as { __gkFakeYT?: { secondarySnapshot: () => unknown } }).__gkFakeYT?.secondarySnapshot() ?? null) as Promise<{
    videoId: string;
    state: number;
    time: number;
    rate: number;
    muted: boolean;
    players: number;
  } | null>;
}

/** The visitor presses play / pause on the choreography video's own controls. */
export async function pressSecondary(page: Page, action: 'play' | 'pause'): Promise<void> {
  await page.evaluate((what) => {
    const fake = (window as unknown as { __gkFakeYT?: { playSecondary: () => void; pauseSecondary: () => void } }).__gkFakeYT;
    if (what === 'play') fake?.playSecondary();
    else fake?.pauseSecondary();
  }, action);
}

/** Read the fake player's state from the page (null when no player exists). */
export async function fakePlayerState(page: Page): Promise<{ videoId: string; state: number; time: number; rate: number; players: number } | null> {
  return page.evaluate(() => (window as unknown as { __gkFakeYT?: { snapshot: () => unknown } }).__gkFakeYT?.snapshot() ?? null) as Promise<{
    videoId: string;
    state: number;
    time: number;
    rate: number;
    players: number;
  } | null>;
}

/** End the current fake video (as if it played to the end). */
export async function finishFakeVideo(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __gkFakeYT?: { finish: () => boolean } }).__gkFakeYT?.finish());
}
