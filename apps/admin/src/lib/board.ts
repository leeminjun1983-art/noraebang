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
