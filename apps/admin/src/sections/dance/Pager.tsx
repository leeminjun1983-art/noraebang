'use client';

import { Button } from '@gk/ui';
import { useTx } from '@/lib/tx';

/** Rows shown at once in the dance coach lists; the rest is on further pages (no endless scrolling). */
export const PAGE_SIZE = 20;

/** The rows of one page, and the page actually shown (a list that shrank keeps a valid page). */
export function pageOf<T>(rows: readonly T[], page: number, size = PAGE_SIZE): { shown: T[]; current: number; pages: number; first: number } {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(0, page), pages - 1);
  const shown = rows.slice(current * size, (current + 1) * size);
  return { shown, current, pages, first: rows.length === 0 ? 0 : current * size + 1 };
}

/** "1-20 of 45" and the page buttons. `testId` prefixes the test ids (`<testId>-range`, `-prev`, `-next`, `-page`). */
export function Pager({ total, shown, first, current, pages, onPage, testId }: { total: number; shown: number; first: number; current: number; pages: number; onPage: (page: number) => void; testId: string }) {
  const tx = useTx();
  if (total === 0) return null;
  return (
    <nav className="flex flex-wrap items-center justify-between gap-2" aria-label={tx('페이지', 'Pages')} data-testid={`${testId}-pages`}>
      <span className="text-sm text-muted" data-testid={`${testId}-range`}>
        {tx(`${total}개 중 ${first}-${first + shown - 1}`, `${first}-${first + shown - 1} of ${total}`)}
      </span>
      {pages > 1 ? (
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="ghost" disabled={current === 0} onClick={() => onPage(current - 1)} data-testid={`${testId}-prev`}>
            {tx('이전', 'Previous')}
          </Button>
          {Array.from({ length: pages }, (_, index) => (
            <Button key={index} size="sm" variant={index === current ? 'primary' : 'ghost'} aria-current={index === current ? 'page' : undefined} onClick={() => onPage(index)} data-testid={`${testId}-page`}>
              {index + 1}
            </Button>
          ))}
          <Button size="sm" variant="ghost" disabled={current >= pages - 1} onClick={() => onPage(current + 1)} data-testid={`${testId}-next`}>
            {tx('다음', 'Next')}
          </Button>
        </div>
      ) : null}
    </nav>
  );
}
