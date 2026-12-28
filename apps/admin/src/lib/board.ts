import type { MapSources } from './map';

/** The line itself is counted in a package: the server tells the same numbers (D-195). */
export * from '@gk/dance-board';

/** How full the tank of a step before the line is, 0 to 1; null when nothing is counted there. */
export function tankLevel(id: string, { search, review, work }: MapSources): number | null {
  const share = (part: number, all: number) => (all > 0 ? Math.min(1, Math.max(0, part / all)) : 0);
  if (id === 'search' && search) return 1 - share(search.unitsToday, search.dailyUnitBudget);
  if (id === 'review' && review) return share(review.totals.verified, review.totals.verified + review.totals.unverified);
  if (id === 'work' && work) return share(work.items.filter((item) => item.done).length, work.items.length);
  return null;
}

/** No text of the factory's drawing is set smaller than this. */
export const SMALLEST = 12;
/** About how wide a text is at size 1: Hangul is as wide as it is high, Latin a bit more than half of that. */
const widthOf = (text: string) => [...text].reduce((sum, char) => sum + (char > '\u1100' ? 0.95 : char === ' ' ? 0.32 : 0.58), 0);
/** What to write in `width`: smaller letters first, then without the remark at the end (the tip has all of it), then cut. */
export function fittedText(full: string, width: number, size: number): { text: string; fontSize: number } {
  const fits = (text: string) => widthOf(text) * SMALLEST <= width;
  let text = [full, full.replace(/\s*\([^)]*\)$/, ''), full.includes('(') ? full : full.replace(/[,:]\s[^,:]*$/, '')].find(fits);
  if (text === undefined) {
    text = full;
    while (text && !fits(`${text}…`)) text = text.slice(0, -1);
    text = `${text.trimEnd()}…`;
  }
  return { text, fontSize: Math.min(size, width / Math.max(1, widthOf(text))) };
}
