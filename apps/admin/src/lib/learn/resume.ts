import type { LearnedDance } from '@gk/dance-coach';
import type { LearnOutcome } from '@gk/dance-board';

/**
 * D-189 — a scan that was stopped half way: what was read so far stays on this page, and the next
 * scan of the same video goes on from there. Gone when the page is loaded anew.
 */
export interface StoppedScan {
  danceVideoId: string;
  /** How many whole readings are behind it, and what came out of them. */
  pass: number;
  readings: LearnedDance[];
  outcome: LearnOutcome | null;
  slow: ReadonlyArray<{ fromSec: number; toSec: number }>;
  /** Where in the video the reading stopped; 0 between two readings. */
  seconds: number;
}

let stopped: StoppedScan | null = null;

export const keepStopped = (scan: StoppedScan): void => {
  stopped = scan;
};
/** The stopped scan of this video, taken up now. */
export const takeStopped = (danceVideoId: string): StoppedScan | null => {
  if (stopped?.danceVideoId !== danceVideoId) return null;
  const scan = stopped;
  stopped = null;
  return scan;
};
/** Where the scan of this video would go on (null: it starts from the beginning). */
export const stoppedAt = (danceVideoId: string): { pass: number; seconds: number } | null => (stopped?.danceVideoId === danceVideoId ? { pass: stopped.pass + 1, seconds: stopped.seconds } : null);
