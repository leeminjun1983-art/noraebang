'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { createPlayerController, judgePlayTest, type PlayerController, type PlayTestOutcome } from '@gk/youtube-player';
import { useRunningSignal } from './running';

const TICK_MS = 250;

export interface PlayRunner {
  running: boolean;
  /** The video in the player right now. */
  currentId: string | null;
  /** The browser did not start playback by itself: the operator has to tap once. */
  needTap: boolean;
  /** Waiting: the player is not on screen (tab in the background, or scrolled away). */
  held: boolean;
  /** Put this on the element the official player fills (visible, at least 200 × 200 px). */
  container: RefObject<HTMLDivElement | null>;
  start: () => void;
  stop: () => void;
  /** Start the current video after a tap of the operator. */
  play: () => void;
}

/**
 * Plays videos one after another for a moment in the unmodified official player on this device
 * and reports what the player said about each (played / refused with its code / no verdict).
 * Nothing of the player is hidden and nothing is downloaded. Runs only while the operator has
 * started it. `isDone` tells which videos already have a result.
 *
 * Pace: `gapMs` passes between two videos. A video starts — and keeps playing — only while more
 * than half of the player is on screen in a visible tab; otherwise the run waits.
 */
export const DEFAULT_PLAY_GAP_MS = 2000;

export function usePlayRunner(options: { videos: ReadonlyArray<{ videoId: string }>; isDone: (videoId: string) => boolean; onResult: (videoId: string, outcome: PlayTestOutcome) => void; locale: string; gapMs?: number }): PlayRunner {
  const { videos, locale } = options;
  const [running, setRunning] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [needTap, setNeedTap] = useState(false);
  const [held, setHeld] = useState(false);
  useRunningSignal(running && !held && !needTap ? 'review' : null, '');
  const gapMs = useRef(options.gapMs ?? DEFAULT_PLAY_GAP_MS);
  gapMs.current = options.gapMs ?? DEFAULT_PLAY_GAP_MS;
  const container = useRef<HTMLDivElement | null>(null);
  const controller = useRef<PlayerController | null>(null);
  const isDone = useRef(options.isDone);
  isDone.current = options.isDone;
  const onResult = useRef(options.onResult);
  onResult.current = options.onResult;

  useEffect(() => {
    if (!running || !container.current) return;
    const player = createPlayerController({ container: container.current, locale });
    controller.current = player;
    const finished = new Set<string>();
    let current: string | null = null;
    let playedMs = 0;
    let waitedMs = 0;
    let last = Date.now();
    let nextAt = 0;
    let pausedHere = false;

    /** More than half of the player is on screen, in a tab that is shown. */
    const onScreen = (): boolean => {
      const element = container.current;
      if (!element || document.hidden) return false;
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return false;
      const width = Math.max(0, Math.min(box.right, window.innerWidth) - Math.max(box.left, 0));
      const height = Math.max(0, Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0));
      return width * height > box.width * box.height * 0.5;
    };

    const next = () => {
      const video = videos.find((item) => !finished.has(item.videoId) && !isDone.current(item.videoId));
      if (!video) {
        current = null;
        setCurrentId(null);
        setNeedTap(false);
        setRunning(false);
        return;
      }
      current = video.videoId;
      playedMs = 0;
      waitedMs = 0;
      setCurrentId(current);
      setNeedTap(false);
      player.load(current);
    };

    container.current.scrollIntoView?.({ block: 'center' });
    const timer = setInterval(() => {
      const now = Date.now();
      const elapsed = Math.min(now - last, 1000); // a sleeping tab must not look like a long wait
      last = now;
      const seen = onScreen();
      setHeld(!seen);
      if (!current) {
        // Between two videos: the next one starts after the pause, and only on screen.
        if (seen && now >= nextAt) next();
        return;
      }
      const state = player.getState();
      if (state.videoId !== current) return;
      if (!seen) {
        if (state.status === 'playing') {
          player.pause();
          pausedHere = true;
        }
        return;
      }
      if (pausedHere) {
        pausedHere = false;
        player.play();
        return;
      }
      if (state.status === 'playing') playedMs += elapsed;
      if (state.status !== 'blocked') waitedMs += elapsed;
      const verdict = judgePlayTest(state, playedMs, waitedMs);
      if (verdict === 'wait') return;
      if (verdict === 'tap') {
        setNeedTap(true);
        return;
      }
      finished.add(current);
      onResult.current(current, verdict);
      current = null;
      nextAt = now + gapMs.current;
      player.pause();
    }, TICK_MS);

    // Keep the screen on while the test runs, where the browser offers it.
    let lock: { release: () => Promise<void> } | null = null;
    const wakeLock = (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    wakeLock?.request('screen').then(
      (value) => {
        lock = value;
      },
      () => undefined,
    );

    return () => {
      clearInterval(timer);
      void lock?.release().catch(() => undefined);
      player.destroy();
      controller.current = null;
      setCurrentId(null);
      setNeedTap(false);
      setHeld(false);
    };
  }, [running, videos, locale]);

  const start = useCallback(() => setRunning(true), []);
  const stop = useCallback(() => setRunning(false), []);
  const play = useCallback(() => controller.current?.play(), []);
  return { running, currentId, needTap, held: running && held, container, start, stop, play };
}
