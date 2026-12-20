'use client';

import { useState } from 'react';
import { Badge, Button } from '@gk/ui';
import { adminApi } from '@/lib/api';
import type { AttemptReason, InboxItem, LearnAttempt } from '@/lib/learn/types';
import { useTx } from '@/lib/tx';
import { Pager, pageOf } from './Pager';
import { inboxSkipText, reasonText } from './texts';

interface FilteredRow {
  danceVideoId: string;
  title: string;
  reason: string;
  /** A video looked at by the automatic learning (it can go back to the list or be learned by hand). */
  attempt: LearnAttempt | null;
}

/**
 * D-117 — "자동으로 거른 영상": dance videos left out without the operator — by their title (a group,
 * a stage, a tutorial ...), or after a short look (not one person, the body hidden ...). Folded
 * away: they wait for nobody; a wrong one can still be sent back or learned by hand.
 */
export function FilteredList({ attempts, inbox, busy, onManual, onChanged }: { attempts: LearnAttempt[]; inbox: InboxItem[]; busy: boolean; onManual: (item: LearnAttempt) => void; onChanged: () => Promise<void> }) {
  const tx = useTx();
  const [page, setPage] = useState(0);
  const rows: FilteredRow[] = [
    ...attempts.map((attempt) => ({ danceVideoId: attempt.danceVideoId, title: attempt.title, reason: attempt.reason, attempt })),
    ...inbox.map((item) => ({ danceVideoId: item.danceVideoId, title: item.title, reason: item.reason, attempt: null })),
  ];
  const { shown, current, pages, first } = pageOf(rows, page);
  const label = (row: FilteredRow) => (row.attempt ? reasonText(tx, row.reason as AttemptReason) : inboxSkipText(tx, row.reason));

  return (
    <details className="rounded-skin-md border border-line p-3" data-testid="learn-filtered" data-count={rows.length}>
      <summary className="gk-focusable min-h-11 cursor-pointer py-2 font-display text-lg font-bold">
        {tx('④ 자동으로 거른 영상', '④ Left out automatically')} <span className="text-base font-normal text-muted">{tx(`${rows.length}개`, `${rows.length}`)}</span>
      </summary>
      <p className="text-sm text-muted">
        {tx(
          '제목(단체·무대·교차편집·튜토리얼 등)이나 짧게 미리 본 결과(1인이 아님, 몸이 다 안 보임 등)로 자동으로 뺀 영상입니다. 기다리는 일은 없고, 잘못 빠진 것만 되돌리면 됩니다.',
          'Left out by their title (a group, a stage, a tutorial ...) or after a short look (not one person, the body hidden ...). Nothing waits here; send back only a wrong one.',
        )}
      </p>
      <ul className="mt-2 flex flex-col gap-1">
        {shown.map((row) => (
          <li key={row.danceVideoId} className="flex flex-wrap items-center gap-2 text-sm" data-testid="learn-filtered-item" data-video-id={row.danceVideoId} data-reason={row.reason}>
            <span>{row.title || row.danceVideoId}</span>
            <Badge tone="neutral">{label(row)}</Badge>
            {row.attempt ? (
              <>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => onManual(row.attempt!)} data-testid="learn-filtered-manual">
                  {tx('직접 익히기', 'Learn it myself')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await adminApi(`/dance/learn-attempts/${row.danceVideoId}`, { method: 'DELETE' });
                    await onChanged();
                  }}
                  data-testid="learn-filtered-retry"
                >
                  {tx('다시 자동으로', 'Back to the list')}
                </Button>
              </>
            ) : null}
          </li>
        ))}
      </ul>
      <Pager total={rows.length} shown={shown.length} first={first} current={current} pages={pages} onPage={setPage} testId="learn-filtered" />
    </details>
  );
}
