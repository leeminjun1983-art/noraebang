'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { createPlayerController, judgePlayTest, type PlayerController, type PlayTestOutcome } from '@gk/youtube-player';
import { NOT_KARAOKE } from './learn/karaoke';
import { onScreen } from './on-screen';
import { useRunningSignal } from './running';
import { useStayAwake } from './stay-awake';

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
  /** D-225: the operator's own word on the video that plays now; the next one follows. */
  refuse: () => void;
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

export function usePlayRunner(options: { videos: ReadonlyArray<{ videoId: string }>; isDone: (videoId: string) => boolean; onResult: (videoId: string, outcome: PlayTestOutcome, /** D-225: the operator's own word. */ code?: string) => void; locale: string; gapMs?: number }): PlayRunner {
  const { videos, locale } = options;
  const [running, setRunning] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [needTap, setNeedTap] = useState(false);
  const [held, setHeld] = useState(false);
  useStayAwake(running);
  useRunningSignal(running && !held && !needTap ? 'review' : null, '', () => setRunning(false));
  const gapMs = useRef(options.gapMs ?? DEFAULT_PLAY_GAP_MS);
  gapMs.current = options.gapMs ?? DEFAULT_PLAY_GAP_MS;
  const container = useRef<HTMLDivElement | null>(null);
  const controller = useRef<PlayerController | null>(null);
  const isDone = useRef(options.isDone);
  isDone.current = options.isDone;
  const refused = useRef(false);
  const onResult = useRef(options.onResult);
  onResult.current = options.onResult;

  useEffect(() => {
    if (!running || !container.current) return;
    const player = createPlayerController({ container: container.current, locale });
    controller.current = player;
    const finished = new Set<string>();
    let current: string | null = null;
    let shown: string | null = null;
    refused.current = false;
    let playedMs = 0;
    let waitedMs = 0;
    let last = Date.now();
    let nextAt = 0;
    let pausedHere = false;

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
      shown = current;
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
      if (refused.current) {
        refused.current = false;
        // Also right after its verdict, while the next one is waited for.
        if (shown) {
          finished.add(shown);
          onResult.current(shown, { verdict: 'refused', reason: 'operator', ytCode: null }, NOT_KARAOKE);
          if (current) nextAt = now + gapMs.current;
          current = null;
          player.pause();
          return;
        }
      }
      const seen = onScreen(container.current);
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

    return () => {
      clearInterval(timer);
      player.destroy();
      controller.current = null;
      setCurrentId(null);
      setNeedTap(false);
      setHeld(false);
    };
  }, [running, videos, locale]);

  const start = useCallback(() => setRunning(true), []);
  const stop = useCallback(() => setRunning(false), []);
  const refuse = useCallback(() => {
    refused.current = true;
  }, []);
  const play = useCallback(() => controller.current?.play(), []);
  return { running, currentId, needTap, held: running && held, container, start, stop, refuse, play };
}
