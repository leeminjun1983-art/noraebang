import { LYRICS_LIMITS, type LyricLine } from './types';

/**
 * Index of the line being sung at `positionMs`, or -1 before the first line.
 * `offsetMs` is the singer's correction: a positive value shows the lyrics later.
 * Lines must be sorted by time (parseLrc guarantees it). Lyrics without timing always give -1.
 */
export function findActiveLine(lines: readonly LyricLine[], positionMs: number, offsetMs = 0): number {
  const at = positionMs - offsetMs;
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const time = lines[middle]!.timeMs;
    if (time === null) return -1;
    if (time <= at) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/** Keep a stored sync correction inside the allowed range; anything unusable becomes 0. */
export function clampOffset(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(-LYRICS_LIMITS.maxOffsetMs, Math.min(LYRICS_LIMITS.maxOffsetMs, Math.round(value)));
}
