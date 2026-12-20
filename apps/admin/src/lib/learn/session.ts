'use client';

import { CutDetector, DanceRecorder, LEARNED_FPS, LEARNED_LIMITS, PROBE_FPS, PROBE_LIMITS, PROBE_WINDOWS, PROBE_WINDOW_SEC, dancerHeight, probeVerdict, type FeetSeen, type Landmark, type Pose, type ProbeResult, type ProbeSample } from '@gk/dance-coach';
import { createPlayerController, type PlayerController } from '@gk/youtube-player';
import { cropTo, loadMultiPoseEngine, shareThisTab, type MultiPoseEngine } from '../learn-capture';
import { isClear, learnRate } from './choose';
import { CUT_PICTURE, smallPicture } from './draw';
import type { LearnOutcome, LearnProgress } from './types';

/** A dance video that does not start playing within this time is passed over. */
const START_TIMEOUT_MS = 20_000;
/** D-115: the look before a scan ends after this long whatever happens, and a seek that has not arrived after this is passed over. */
const PROBE_TIMEOUT_MS = 60_000;
const SEEK_TIMEOUT_MS = 5_000;

export interface LearnSessionOptions {
  /** The element the official player is put in; it must be wholly on screen to be read. */
  box: () => HTMLDivElement | null;
  locale: string;
  /** The operator stopped sharing this tab (from the browser's own bar). */
  onShareEnded: () => void;
}

/**
 * D-100 – D-109 — one operator's learning session on this screen: the official player, the shared
 * tab and the pose estimator. Plays dance videos and reads the centre dancer, or counts the
 * dancers in them. Holds no React state: the screen shows what the callbacks report.
 */
export class LearnSession {
  private controller: PlayerController | null = null;
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private crop: HTMLCanvasElement | null = null;
  private engine: MultiPoseEngine | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private finish: ((keep: boolean) => void) | null = null;

  constructor(private readonly options: LearnSessionOptions) {}

  /** This tab is being shared (learning can read the player). */
  get shared(): boolean {
    return this.video !== null;
  }

  /** Where the pose estimator runs (once loaded). */
  get delegate(): 'GPU' | 'CPU' | undefined {
    return this.engine?.delegate;
  }

  /** The official player, made on first use (null before the screen has its box). */
  player(): PlayerController | null {
    if (this.controller) return this.controller;
    const box = this.options.box();
    if (!box) return null;
    this.controller = createPlayerController({ container: box, locale: this.options.locale, muted: true, autoplay: true });
    return this.controller;
  }

  /** Asks the browser to share this tab; false when the operator did not allow it. */
  async share(): Promise<boolean> {
    try {
      const media = await shareThisTab();
      this.stream = media;
      const element = document.createElement('video');
      element.muted = true;
      element.playsInline = true;
      element.srcObject = media;
      await element.play();
      this.video = element;
      this.crop = document.createElement('canvas');
      media.getVideoTracks()[0]?.addEventListener('ended', () => {
        this.video = null;
        this.options.onShareEnded();
        this.finish?.(false);
      });
      return true;
    } catch {
      return false;
    }
  }

  /** Loads the pose estimator once; false when it could not be loaded. */
  async loadEngine(): Promise<boolean> {
    try {
      this.engine ??= await loadMultiPoseEngine();
      return true;
    } catch {
      return false;
    }
  }

  /** Ends what is running: `keep` keeps what was read so far (learning only). */
  stop(keep: boolean): void {
    this.finish?.(keep);
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.stream?.getTracks().forEach((track) => track.stop());
    this.engine?.close();
    this.controller?.destroy();
  }

  /** The picture of the player in the shared tab, or null when it cannot be read now. */
  private readable(): { crop: HTMLCanvasElement; engine: MultiPoseEngine; box: HTMLDivElement; video: HTMLVideoElement } | null {
    const box = this.options.box();
    if (!this.video || !this.crop || !box || !this.engine) return null;
    return { crop: this.crop, engine: this.engine, box, video: this.video };
  }

  /**
   * Plays one dance video from the start and reads the centre dancer until it ends (or the
   * operator stops). Shared by learning one song and the automatic learning.
   */
  learnVideo(
    danceVideoId: string,
    report: { progress: (progress: LearnProgress) => void; pose: (pose: Pose | null, feet?: FeetSeen | null) => void },
    /** D-117: at most this speed (a scan again plays slower, so no moment is missed). */
    options: { maxRate?: number } = {},
  ): Promise<LearnOutcome> {
    const maxRate = options.maxRate ?? 1;
    return new Promise((resolve) => {
      const controller = this.player();
      if (!controller) {
        resolve({ kind: 'unplayable' });
        return;
      }
      // The shared picture is the visible part of this tab: the player has to be in it.
      this.options.box()?.scrollIntoView({ block: 'center' });
      controller.load(danceVideoId, { startSeconds: 0 });
      const rec = new DanceRecorder();
      // D-109: camera cuts, told from a small copy of each picture read.
      const cuts = new CutDetector(CUT_PICTURE.width);
      report.progress({ seconds: 0, frames: 0, people: 0, rate: maxRate, hidden: false });
      const startedAt = Date.now();
      let played = false;
      let lastSlot = -1;
      // The exact model can take longer than a tenth of a second per picture on a slow computer:
      // then the video plays slower (the official player's own speed setting), so no move is
      // missed. Only one picture per tenth of a second of the video is read.
      let rate = 1;
      let spent = 0;
      let measured = 0;
      let last: LearnProgress = { seconds: 0, frames: 0, people: 0, rate: maxRate, hidden: false };
      const end = (outcome: LearnOutcome) => {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        this.finish = null;
        controller.pause();
        controller.setPlaybackRate(1);
        resolve(outcome);
      };
      this.finish = (keep) => end(keep ? { kind: 'done', dance: rec.finish(danceVideoId) } : { kind: 'stopped' });
      this.timer = setInterval(() => {
        const state = controller.getState();
        if (state.videoId !== danceVideoId) return;
        if (state.status === 'ended' && played) {
          end({ kind: 'done', dance: rec.finish(danceVideoId) });
          return;
        }
        if (state.status === 'error' || (!played && Date.now() - startedAt > START_TIMEOUT_MS)) {
          end({ kind: 'unplayable' });
          return;
        }
        const read = this.readable();
        if (state.status !== 'playing' || !read) return;
        if (!played && maxRate < rate) {
          // The official player's own speed setting, once it plays.
          rate = maxRate;
          controller.setPlaybackRate(rate);
        }
        played = true;
        const time = controller.getCurrentTime();
        if (time > LEARNED_LIMITS.maxSeconds) {
          end({ kind: 'too_long' });
          return;
        }
        const slot = Math.round(time * LEARNED_FPS);
        if (slot === lastSlot) return;
        lastSlot = slot;
        if (!cropTo(read.video, read.box, read.crop)) {
          read.box.scrollIntoView({ block: 'center' });
          last = { ...last, hidden: true };
          report.progress(last);
          // Unseen for a while: the next picture is not compared with an old one.
          cuts.reset();
          return;
        }
        const began = performance.now();
        const people = read.engine.detect(read.crop, began);
        const small = smallPicture(read.crop);
        const cut = small ? cuts.feed(small, time) : false;
        const pose = rec.add(time, people, read.crop.width / read.crop.height, cut);
        report.pose(pose, rec.feet);
        spent += performance.now() - began;
        measured += 1;
        if (measured === 10) {
          const next = Math.min(maxRate, learnRate(spent / measured));
          if (next !== rate) {
            rate = next;
            controller.setPlaybackRate(rate);
          }
          spent = 0;
          measured = 0;
        }
        last = { seconds: Math.floor(time), frames: rec.frameCount, people: people.length, rate, hidden: false };
        report.progress(last);
      }, 100);
    });
  }

  /**
   * D-115: looks at six short stretches of a dance video (PROBE_WINDOWS) before the whole of it is
   * scanned: one person, the whole body, a good size, no camera cuts. Null when it does not play.
   * Stops early once the video cannot pass any more.
   */
  probeVideo(danceVideoId: string): Promise<ProbeResult | null | 'stopped'> {
    return new Promise((resolve) => {
      const controller = this.player();
      if (!controller) {
        resolve(null);
        return;
      }
      this.options.box()?.scrollIntoView({ block: 'center' });
      controller.load(danceVideoId, { startSeconds: 0 });
      const samples: ProbeSample[] = [];
      const cuts = new CutDetector(CUT_PICTURE.width);
      const startedAt = Date.now();
      let duration = 0;
      let window = -1;
      let windowFrom = 0;
      let lastTime = -1;
      const total = PROBE_WINDOWS.length * PROBE_WINDOW_SEC * PROBE_FPS;
      // Pictures allowed to break a rule before the video cannot pass any more.
      const allowed = (limit: number) => Math.floor(total * (1 - limit));
      const hopeless = () => {
        const bad = (test: (sample: ProbeSample) => boolean) => samples.filter(test).length;
        return (
          samples.some((sample) => sample.cut) ||
          bad((sample) => sample.people !== 1) > allowed(PROBE_LIMITS.solo) ||
          bad((sample) => probeVerdict([sample]).body < 1) > allowed(PROBE_LIMITS.body) ||
          bad((sample) => probeVerdict([sample]).sized < 1) > allowed(PROBE_LIMITS.sized) ||
          bad((sample) => probeVerdict([sample]).wrists < 1) > allowed(PROBE_LIMITS.wrists)
        );
      };
      const end = (answer: ProbeResult | null | 'stopped') => {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        this.finish = null;
        controller.pause();
        resolve(answer);
      };
      // The player has reached the stretch (a seek takes a moment; until then the old time is read).
      let arrived = false;
      let seekAt = 0;
      const nextWindow = () => {
        window += 1;
        if (window >= PROBE_WINDOWS.length) return false;
        windowFrom = PROBE_WINDOWS[window]! * duration;
        lastTime = -1;
        arrived = false;
        seekAt = Date.now();
        // A jump in the video is no camera cut.
        cuts.reset();
        controller.seekTo(windowFrom);
        controller.play();
        return true;
      };
      this.finish = () => end('stopped');
      this.timer = setInterval(() => {
        try {
          probeStep();
        } catch {
          // A reading that failed (the estimator, the picture): the video is not passed.
          end(null);
        }
      }, 100);
      const probeStep = () => {
        const state = controller.getState();
        if (duration === 0 && Date.now() - startedAt > START_TIMEOUT_MS) {
          end(null);
          return;
        }
        // However the player behaves (stuck buffering), the look ends.
        if (Date.now() - startedAt > PROBE_TIMEOUT_MS) {
          end(samples.length > 0 ? probeVerdict(samples) : null);
          return;
        }
        if (state.videoId !== danceVideoId) return;
        if (state.status === 'error') {
          end(null);
          return;
        }
        if (duration === 0) {
          if (state.status !== 'playing') return;
          duration = controller.getDuration();
          if (!(duration > 0)) {
            duration = 0;
            return;
          }
          nextWindow();
          return;
        }
        const time = controller.getCurrentTime();
        if (!arrived) {
          arrived = state.status === 'playing' && time >= windowFrom - 0.5 && time < windowFrom + PROBE_WINDOW_SEC;
          // A seek that does not arrive (the end of a short video): the stretch is passed over.
          if (!arrived && Date.now() - seekAt < SEEK_TIMEOUT_MS) return;
        }
        const windowOver = !arrived || state.status === 'ended' || time >= windowFrom + PROBE_WINDOW_SEC;
        if (windowOver) {
          if (hopeless() || !nextWindow()) end(probeVerdict(samples));
          return;
        }
        const read = this.readable();
        if (state.status !== 'playing' || !read) return;
        // The first moment after a jump may still show the picture from before it.
        if (time < windowFrom - 0.5 || time - windowFrom < 0.2) return;
        // A little under a third of a second: readings come every tenth, so three a second are read.
        if (lastTime >= 0 && time - lastTime < 0.9 / PROBE_FPS) return;
        if (!cropTo(read.video, read.box, read.crop)) {
          read.box.scrollIntoView({ block: 'center' });
          cuts.reset();
          return;
        }
        lastTime = time;
        const people = read.engine.detect(read.crop, performance.now());
        const clear = people.filter((points) => isClear(points));
        const small = smallPicture(read.crop);
        const cut = small ? cuts.feed(small, time) : false;
        // The largest person clearly seen is the dancer.
        const largest = clear.reduce<{ points: readonly Landmark[]; height: number } | null>((best, points) => {
          const height = dancerHeight(points) ?? 0;
          return !best || height > best.height ? { points, height } : best;
        }, null);
        samples.push({ people: clear.length, landmarks: largest?.points ?? null, cut });
        if (hopeless()) end(probeVerdict(samples));
      };
    });
  }
}
