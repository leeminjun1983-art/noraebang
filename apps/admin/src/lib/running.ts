import { useEffect, useRef } from 'react';
import type { RunningStep } from '@gk/dance-board';
import { WINDOW, adminApi } from './api';
import { heardBuild } from './window-renewal';

/** Said again this often; the server forgets a window that has been silent for a minute or so. */
const EVERY_MS = 10_000;

/** D-223: which window of this browser works, for its other windows. */
const HERE = 'gk.admin.working';
const sayHere = (works: boolean): void => {
  try {
    if (works) localStorage.setItem(HERE, JSON.stringify({ window: WINDOW, at: Date.now() }));
    else if (workingHere() === WINDOW) localStorage.removeItem(HERE);
  } catch {
    // Without storage the other windows of this computer count as another computer.
  }
};
/** The window of this computer (of this browser) that works now; null: none does, though another computer may. */
export function workingHere(): string | null {
  try {
    const said = JSON.parse(localStorage.getItem(HERE) ?? 'null') as { window: string; at: number } | null;
    return said && Date.now() - said.at < 75_000 ? said.window : null;
  } catch {
    return null;
  }
}

/** D-222: the song this window has taken; said with every sign, for a server that was restarted. */
let song = '';
/** Takes the song for this window; '' lets go of the last. False: another window is at it. */
export async function claimSong(songVideoId: string): Promise<boolean> {
  song = '';
  const { mine } = await adminApi<{ mine: boolean }>('/dance/work/claim', { method: 'POST', body: { songVideoId } }).catch(() => ({ mine: true }));
  if (mine) song = songVideoId;
  return mine;
}
/** The work list gave this song to this window. */
export const gotSong = (songVideoId: string): void => {
  song = songVideoId;
};

let works = 0;
/** D-190: this window works now, and stops when its screen is left. */
export const isWorking = (): boolean => works > 0;
/** Same as RUN_ENDS of the server (apps/server/src/services/running-work.ts), D-198. */
export type RunEndWhy = 'finished' | 'stopped' | 'elsewhere' | 'sharing' | 'left' | 'error' | 'renewed';
/** Written down for whoever asks later why the work stands still. What cannot be sent does not hold up the work. */
export const logRun = (event: 'start' | 'end', why?: RunEndWhy, text = ''): void =>
  void adminApi('/running/log', { method: 'POST', body: { window: WINDOW, event, ...(why ? { why } : {}), text: text.slice(0, 500) }, keepalive: true }).catch(() => undefined);
const askBrowser = (event: BeforeUnloadEvent) => event.preventDefault();

/**
 * The work runs in this window only, and ends when its screen is left. While `step` is set, the
 * server is told so again and again: a window that is closed or crashes cannot leave "running" behind.
 * `onStop` (D-193): the factory was switched off on the live board of another window.
 */
export function useRunningSignal(step: RunningStep | null, name: string, onStop: () => void): void {
  const stop = useRef(onStop);
  useEffect(() => {
    stop.current = onStop;
  });
  const working = step !== null;
  useEffect(() => {
    if (!working) return;
    works += 1;
    // Closing or reloading the window: the browser's own question.
    if (works === 1) window.addEventListener('beforeunload', askBrowser);
    return () => {
      works -= 1;
      if (works === 0) window.removeEventListener('beforeunload', askBrowser);
    };
  }, [working]);
  useEffect(() => {
    if (!step) return;
    // Its own for each stretch of work, so that a late "ended" cannot end the one after it.
    const id = Math.random().toString(36).slice(2, 14);
    // Only a sign for the live board: the work goes on when it cannot be sent.
    // One after another: an "ended" that overtakes its "working" would leave the machine running.
    let last: Promise<unknown> = Promise.resolve();
    const send = (now: RunningStep | null) => {
      sayHere(now !== null);
      last = last
        .then(() => adminApi<{ stop?: boolean; build?: string }>('/running', { method: 'PUT', body: { id, window: WINDOW, build: process.env.NEXT_PUBLIC_BUILD ?? '', renews: true, song, step: now, name: name.slice(0, 200) } }))
        .then((answer) => {
          heardBuild(answer.build);
          if (answer.stop) stop.current();
        })
        .catch(() => undefined);
    };
    send(step);
    const timer = setInterval(() => send(step), EVERY_MS);
    return () => {
      clearInterval(timer);
      send(null);
    };
  }, [step, name]);
}
