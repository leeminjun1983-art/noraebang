'use client';

import { useState } from 'react';
import { Badge, Button } from '@gk/ui';
import { adminApi } from '@/lib/api';
import { groupBySong } from '@/lib/learn/choose';
import type { LearnAttempt } from '@/lib/learn/types';
import { useTx } from '@/lib/tx';
import { Pager, pageOf } from './Pager';
import { reasonText } from './texts';

/**
 * "확인 필요" — what the automatic learning scanned (again, slower, D-117) and still could not keep:
 * one row per song, 20 at a time. The operator learns it by hand, sends it back or skips it.
 */
export function ReviewList({ items, loaded, busy, onManual, onChanged }: { items: LearnAttempt[]; loaded: boolean; busy: boolean; onManual: (item: LearnAttempt) => void; onChanged: () => Promise<void> }) {
  const tx = useTx();
  const [page, setPage] = useState(0);
  const groups = groupBySong(items);
  const { shown, current, pages, first } = pageOf(groups, page);

  const retry = async (item: LearnAttempt) => {
    await adminApi(`/dance/learn-attempts/${item.danceVideoId}`, { method: 'DELETE' });
    await onChanged();
  };
  const skip = async (item: LearnAttempt) => {
    await adminApi(`/dance/learn-attempts/${item.danceVideoId}`, { method: 'PUT', body: { songVideoId: item.songVideoId, title: item.title, status: 'skipped', reason: 'operator', coverage: item.coverage } });
    await onChanged();
  };
  const actions = (item: LearnAttempt) => (
    <>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => onManual(item)} data-testid="learn-review-manual">
        {tx('직접 익히기', 'Learn it myself')}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => void retry(item)} data-testid="learn-review-retry">
        {tx('다시 자동으로', 'Back to the list')}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => void skip(item)} data-testid="learn-review-skip">
        {tx('건너뛰기', 'Skip')}
      </Button>
    </>
  );

  return (
    <section className="flex flex-col gap-2" data-testid="learn-review" aria-labelledby="learn-review-title">
      <h3 id="learn-review-title" className="font-display text-lg font-bold">
        {tx('확인 필요', 'To check')} <span className="text-base font-normal text-muted">{tx(`${groups.length}곡`, `${groups.length} songs`)}</span>
      </h3>
      {loaded && groups.length === 0 ? <p className="text-sm text-muted">{tx('없습니다.', 'Nothing.')}</p> : null}
      <ul className="flex flex-col gap-1">
        {shown.map(({ key, first: item, others }) => (
          <li key={key} className="flex flex-col gap-1 text-sm" data-testid="learn-review-song" data-videos={others.length + 1}>
            <div className="flex flex-wrap items-center gap-2" data-testid="learn-review-item" data-video-id={item.danceVideoId} data-reason={item.reason}>
              <span>{item.title || item.danceVideoId}</span>
              <Badge tone="warning">{reasonText(tx, item.reason)}</Badge>
              {item.reason === 'low_coverage' ? <span className="text-muted">{Math.round(item.coverage * 100)}%</span> : null}
              {others.length > 0 ? <Badge tone="neutral">{tx(`같은 곡 영상 ${others.length + 1}개`, `${others.length + 1} videos of the song`)}</Badge> : null}
              {actions(item)}
            </div>
            {others.length > 0 ? (
              <details className="ms-4">
                <summary className="gk-focusable min-h-11 cursor-pointer py-2 text-muted">{tx(`같은 곡의 다른 영상 ${others.length}개`, `${others.length} more videos of the song`)}</summary>
                <ul className="flex flex-col gap-1">
                  {others.map((other) => (
                    <li key={other.danceVideoId} className="flex flex-wrap items-center gap-2" data-testid="learn-review-item" data-video-id={other.danceVideoId} data-reason={other.reason}>
                      <span>{other.title || other.danceVideoId}</span>
                      <Badge tone="warning">{reasonText(tx, other.reason)}</Badge>
                      {actions(other)}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
      <Pager total={groups.length} shown={shown.length} first={first} current={current} pages={pages} onPage={setPage} testId="learn-review" />
    </section>
  );
}
