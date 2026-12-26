'use client';

import { useState, type ReactNode } from 'react';
import { Badge, cn } from '@gk/ui';
import { useTx } from '@/lib/tx';
import { Pager, pageOf } from './Pager';
import { youtubeUrl } from './VideoBox';

export interface WorkRow {
  id: string;
  title: string;
  /** A second line (the singer, the reason ...). */
  sub?: string;
  score?: number | null;
  /** Good (green) or not (amber) for the score chip. */
  scoreOk?: boolean;
  badge?: { tone: 'success' | 'warning' | 'neutral' | 'primary'; text: string } | null;
  /** Why it is in this step (kept in the page for tests and tools). */
  reason?: string;
}

const matches = (row: WorkRow, words: string[]) => {
  const text = `${row.title} ${row.sub ?? ''} ${row.id}`.toLowerCase();
  return words.every((word) => text.includes(word));
};

/**
 * D-122 — one review step on one screen (design A): the step's list on the left (search, 20 a
 * page, each row with its score and a YouTube link), the chosen item in the middle, its quality on
 * the right and what can be done with it in one bar below. Nothing is folded away.
 */
export function Workbench({
  testId,
  hint,
  rows,
  selected,
  onSelect,
  empty,
  head,
  main,
  side,
  actions,
}: {
  testId: string;
  hint: string;
  rows: WorkRow[];
  selected: string | null;
  onSelect: (id: string) => void;
  empty: string;
  /** Above the list (a button for the whole list). */
  head?: ReactNode;
  main: ReactNode;
  side?: ReactNode;
  actions?: ReactNode;
}) {
  const tx = useTx();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = rows.filter((row) => matches(row, words));
  const { shown, current, pages, first } = pageOf(found, page);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[18rem_minmax(0,1fr)] xl:grid-cols-[19rem_minmax(0,1fr)_minmax(18rem,24rem)]" data-testid={testId} data-count={rows.length}>
      <section className="flex flex-col gap-2 rounded-skin-md border border-line bg-surface p-3 lg:row-span-2" aria-label={tx('목록', 'List')}>
        <input
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(0);
          }}
          placeholder={tx('곡명·가수로 찾기', 'Find by song or singer')}
          aria-label={tx('곡명·가수로 찾기', 'Find by song or singer')}
          className="gk-focusable min-h-11 w-full rounded-skin-sm border border-line bg-canvas px-3 text-fg"
          data-testid={`${testId}-search`}
        />
        <p className="text-sm text-muted">{hint}</p>
        {head}
        {rows.length === 0 ? <p className="py-6 text-center text-sm text-muted">{empty}</p> : null}
        {rows.length > 0 && found.length === 0 ? <p className="py-6 text-center text-sm text-muted">{tx('찾는 곡이 없습니다.', 'Nothing matches.')}</p> : null}
        <ul className="flex flex-col gap-1">
          {shown.map((row) => {
            const on = row.id === selected;
            return (
              <li key={row.id} className={cn('flex items-center gap-2 rounded-skin-sm border', on ? 'border-primary bg-surface-alt' : 'border-transparent')} data-testid={`${testId}-row`} data-video-id={row.id} data-selected={on} data-reason={row.reason}>
                <button type="button" className="gk-focusable flex min-h-14 min-w-0 flex-1 flex-col items-start justify-center px-3 py-1 text-start" aria-pressed={on} onClick={() => onSelect(row.id)} data-testid={`${testId}-pick`}>
                  <span className="w-full truncate font-semibold" translate="no">
                    {row.title || row.id}
                  </span>
                  {row.sub ? <span className="w-full truncate text-sm text-muted">{row.sub}</span> : null}
                </button>
                {row.badge ? <Badge tone={row.badge.tone}>{row.badge.text}</Badge> : null}
                {row.score !== undefined && row.score !== null ? (
                  <span className={cn('shrink-0 rounded-skin-pill border px-2 py-0.5 text-sm font-bold', row.scoreOk ? 'border-success text-success' : 'border-warning text-warning')} data-testid={`${testId}-score`}>
                    {tx(`${row.score}점`, `${row.score}`)}
                  </span>
                ) : null}
                <a
                  href={youtubeUrl(row.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="gk-focusable flex size-11 shrink-0 items-center justify-center rounded-skin-sm text-muted hover:text-fg"
                  aria-label={tx(`${row.title || row.id} 유튜브에서 보기`, `Open ${row.title || row.id} on YouTube`)}
                  data-testid={`${testId}-youtube`}
                >
                  <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
                    <rect x="2" y="5" width="20" height="14" rx="4" fill="none" stroke="currentColor" strokeWidth="2" />
                    <path d="M10 9l5 3-5 3z" fill="currentColor" />
                  </svg>
                </a>
              </li>
            );
          })}
        </ul>
        <Pager total={found.length} shown={shown.length} first={first} current={current} pages={pages} onPage={setPage} testId={testId} />
      </section>
      <section className="flex min-w-0 flex-col gap-3" aria-label={tx('고른 항목', 'Chosen item')} data-testid={`${testId}-main`}>
        {main}
      </section>
      {side ? (
        <aside className="rounded-skin-md border border-line bg-surface p-4 lg:col-start-2 xl:col-start-3 xl:row-start-1" data-testid={`${testId}-side`}>
          {side}
        </aside>
      ) : null}
      {actions ? (
        <div className="flex flex-wrap items-center gap-2 rounded-skin-md border border-line bg-surface p-3 lg:col-start-2 xl:col-span-2" role="group" aria-label={tx('할 일', 'Actions')} data-testid={`${testId}-actions`}>
          {actions}
        </div>
      ) : null}
    </div>
  );
}
