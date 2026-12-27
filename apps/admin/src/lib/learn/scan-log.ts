import { adminApi } from '../api';
import type { LearnProgress } from '@gk/dance-board';

/** Same shape as the server's scan log (apps/server/src/services/scan-log.ts), D-189. */
export interface ScanRun {
  id: number;
  songVideoId: string;
  danceVideoId: string;
  title: string;
  songTitle: string;
  startedAt: string;
  updatedAt: string;
  /** running: not ended yet, or its page was closed. */
  result: 'running' | 'stopped' | 'stored' | 'worse' | 'failed' | 'merged';
  score: number | null;
  reason: string;
  /** Which reading it is at, and how far the video was read. */
  pass: number;
  seconds: number;
  /** The best score before each reading made again. */
  scores: Array<number | null>;
}
type Change = Partial<Pick<ScanRun, 'result' | 'score' | 'reason' | 'pass' | 'seconds' | 'scores'>>;

/** How often the server hears how far a scan is. */
const TELL_MS = 30_000;

/**
 * D-189 — every scan is written down on the server from its start, so that one that was stopped,
 * or whose page was closed, is seen too. A log that cannot be written never holds up a scan.
 */
export function logScan(songVideoId: string, danceVideoId: string, title: string) {
  let now: Change = { pass: 1, seconds: 0, scores: [] };
  let told = Date.now();
  const id = adminApi<{ id: number }>('/dance/scans', { method: 'POST', body: { songVideoId, danceVideoId, title: title.slice(0, 300) } }).then((answer) => answer.id, () => null);
  let last: Promise<unknown> = id;
  const send = () => {
    const body = now;
    told = Date.now();
    last = last.then(() => id).then((row) => (row === null ? null : adminApi(`/dance/scans/${row}`, { method: 'PUT', body }))).catch(() => undefined);
    return last;
  };
  return {
    progress: (progress: LearnProgress) => {
      now = { ...now, seconds: progress.seconds };
      if (Date.now() - told >= TELL_MS) void send();
    },
    again: (pass: number, score: number | null) => {
      now = { ...now, pass, seconds: 0, scores: [...(now.scores ?? []), score] };
      void send();
    },
    end: (result: Exclude<ScanRun['result'], 'running'>, score: number | null = null, reason = '') => {
      now = { ...now, result, score, reason };
      return send();
    },
  };
}
