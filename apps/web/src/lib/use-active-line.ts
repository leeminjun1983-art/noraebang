'use client';

import { useEffect, useState } from 'react';
import { findActiveLine, type LyricLine } from '@gk/lyrics/client';
import { usePlayer } from '@/state/player';

const POLL_MS = 200;

/**
 * Index of the line being sung, from the position of the video (-1 before the first line and
 * for lyrics without timing). The official player has no "time changed" event, so its position
 * is read a few times per second while a video is loaded.
 */
export function useActiveLine(lines: readonly LyricLine[], synced: boolean, offsetMs: number): number {
  const [index, setIndex] = useState(-1);

  useEffect(() => {
    if (!synced) {
      setIndex(-1);
      return;
    }
    const tick = () => {
      const { controller, state } = usePlayer.getState();
      if (!controller || state.status === 'idle' || state.status === 'loading' || state.status === 'error') return;
      const next = findActiveLine(lines, controller.getCurrentTime() * 1000, offsetMs);
      setIndex((previous) => (previous === next ? previous : next));
    };
    tick();
    const timer = setInterval(tick, POLL_MS);
    return () => clearInterval(timer);
  }, [lines, synced, offsetMs]);

  return index;
}
