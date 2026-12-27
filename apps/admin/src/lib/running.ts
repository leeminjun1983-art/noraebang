import { useEffect } from 'react';
import { adminApi } from './api';

/** D-166 — a machine of the live board, or the review of karaoke videos, that a program works at. */
export type RunningStep = 'review' | 'dance' | 'timing' | 'scan';
export interface Running {
  step: RunningStep;
  /** The song or video it is about; '' when it is not known yet. */
  name: string;
}

/** Said again this often; the server forgets a window that has been silent for a minute or so. */
const EVERY_MS = 20_000;

let works = 0;
/** D-190: this window works now, and stops when its screen is left. */
export const isWorking = (): boolean => works > 0;
const askBrowser = (event: BeforeUnloadEvent) => event.preventDefault();

/**
 * The work runs in this window only, and ends when its screen is left. While `step` is set, the
 * server is told so again and again: a window that is closed or crashes cannot leave "running" behind.
 */
export function useRunningSignal(step: RunningStep | null, name: string): void {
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
      last = last.then(() => adminApi('/running', { method: 'PUT', body: { id, step: now, name: name.slice(0, 200) } })).catch(() => undefined);
    };
    send(step);
    const timer = setInterval(() => send(step), EVERY_MS);
    return () => {
      clearInterval(timer);
      send(null);
    };
  }, [step, name]);
}
