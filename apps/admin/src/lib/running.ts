import { useEffect, useRef } from 'react';
import type { RunningStep } from '@gk/dance-board';
import { adminApi } from './api';
import { heardBuild } from './window-renewal';

/** Said again this often; the server forgets a window that has been silent for a minute or so. */
const EVERY_MS = 10_000;
/** This window, for as long as its page is open. */
const WINDOW = Math.random().toString(36).slice(2, 14);

let works = 0;
/** D-190: this window works now, and stops when its screen is left. */
export const isWorking = (): boolean => works > 0;
/** Same as RUN_ENDS of the server (apps/server/src/services/running-work.ts), D-198. */
export type RunEndWhy = 'finished' | 'stopped' | 'elsewhere' | 'sharing' | 'left' | 'error' | 'renewed';
/** Written down for whoever asks later why the work stands still. What cannot be sent does not hold up the work. */
export const logRun = (event: 'start' | 'end', why?: RunEndWhy, text = ''): void =>
  void adminApi('/running/log', { method: 'POST', body: { window: WINDOW, event, ...(why ? { why } : {}), text: text.slice(0, 500) } }).catch(() => undefined);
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
      last = last
        .then(() => adminApi<{ stop?: boolean; build?: string }>('/running', { method: 'PUT', body: { id, window: WINDOW, build: process.env.NEXT_PUBLIC_BUILD ?? '', renews: true, step: now, name: name.slice(0, 200) } }))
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
