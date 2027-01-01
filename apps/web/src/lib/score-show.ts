/** D-253 — when things happen while a score is shown, in seconds. */
export const SHOW = { hit: 6.6, sheet: 11.8, end: 19, noneEnd: 5.5, calmEnd: 9, cheerMs: 5_000 } as const;

export interface ShowTimes {
  /** The number stands still: fanfare, and the phones light up. */
  hit: number;
  /** The measured parts take the place of the big number. */
  sheet: number;
  end: number;
}

/** @param calm the person asked for less motion: straight to the measured parts. */
export function showTimes(scored: boolean, calm: boolean): ShowTimes {
  if (!scored) return { hit: 0, sheet: Infinity, end: SHOW.noneEnd };
  return calm ? { hit: 0, sheet: 0, end: SHOW.calmEnd } : { hit: SHOW.hit, sheet: SHOW.sheet, end: SHOW.end };
}

/** How big the party is: 0 (no score) to 4. */
export const tierOf = (total: number | null): number => (total === null ? 0 : total >= 95 ? 4 : total >= 80 ? 3 : total >= 70 ? 2 : 1);
