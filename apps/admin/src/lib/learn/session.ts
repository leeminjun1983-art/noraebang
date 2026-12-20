'use client';

import { CutDetector, DanceRecorder, LEARNED_FPS, LEARNED_LIMITS, type Pose } from '@gk/dance-coach';
import { createPlayerController, type PlayerController } from '@gk/youtube-player';
import { cropTo, loadMultiPoseEngine, shareThisTab, type MultiPoseEngine } from '../learn-capture';
import { clearPeople, learnRate } from './choose';
import { CUT_PICTURE, smallPicture } from './draw';
import type { LearnOutcome, LearnProgress } from './types';

/** A dance video that does not start playing within this time is passed over. */
const START_TIMEOUT_MS = 20_000;
/** D-107: where and how long each dance video is looked at to count its dancers. */
const COUNT_FROM_SEC = 20;
const COUNT_SAMPLES = 10;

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
  learnVideo(danceVideoId: string, report: { progress: (progress: LearnProgress) => void; pose: (pose: Pose | null) => void }): Promise<LearnOutcome> {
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
      report.progress({ seconds: 0, frames: 0, people: 0, rate: 1, hidden: false });
      const startedAt = Date.now();
      let played = false;
      let lastSlot = -1;
      // The exact model can take longer than a tenth of a second per picture on a slow computer:
      // then the video plays slower (the official player's own speed setting), so no move is
      // missed. Only one picture per tenth of a second of the video is read.
      let rate = 1;
      let spent = 0;
      let measured = 0;
      let last: LearnProgress = { seconds: 0, frames: 0, people: 0, rate: 1, hidden: false };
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
        report.pose(pose);
        spent += performance.now() - began;
        measured += 1;
        if (measured === 10) {
          const next = learnRate(spent / measured);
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
   * D-107: plays a dance video for a moment and counts the dancers in it (the middle count of a
   * few pictures), or null when it does not play. The automatic learning learns the one with
   * the fewest: one dancer is learned more surely than a group.
   */
  countDancers(danceVideoId: string): Promise<number | null | 'stopped'> {
    return new Promise((resolve) => {
      const controller = this.player();
      if (!controller) {
        resolve(null);
        return;
      }
      this.options.box()?.scrollIntoView({ block: 'center' });
      controller.load(danceVideoId, { startSeconds: COUNT_FROM_SEC });
      const counts: number[] = [];
      const startedAt = Date.now();
      let played = false;
      let lastTime = -1;
      // A video shorter than the place counted from: counted from its start instead.
      let fromStart = false;
      const middle = () => [...counts].sort((a, b) => a - b)[counts.length >> 1]!;
      const end = (answer: number | null | 'stopped') => {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        this.finish = null;
        controller.pause();
        resolve(answer);
      };
      this.finish = () => end('stopped');
      this.timer = setInterval(() => {
        const state = controller.getState();
        if (state.videoId !== danceVideoId) return;
        if (state.status === 'error' || (!played && Date.now() - startedAt > START_TIMEOUT_MS)) {
          end(null);
          return;
        }
        if (state.status === 'ended' && counts.length === 0 && !fromStart) {
          fromStart = true;
          lastTime = -1;
          controller.load(danceVideoId, { startSeconds: 0 });
          return;
        }
        if (state.status === 'ended' && played) {
          end(counts.length ? middle() : null);
          return;
        }
        const read = this.readable();
        if (state.status !== 'playing' || !read) return;
        played = true;
        const time = controller.getCurrentTime();
        if (time - lastTime < 0.3) return;
        lastTime = time;
        if (!cropTo(read.video, read.box, read.crop)) {
          read.box.scrollIntoView({ block: 'center' });
          return;
        }
        counts.push(clearPeople(read.engine.detect(read.crop, performance.now())));
        if (counts.length >= COUNT_SAMPLES) end(middle());
      }, 100);
    });
  }
}
