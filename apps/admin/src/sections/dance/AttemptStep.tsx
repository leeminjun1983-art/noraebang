'use client';

import { useState } from 'react';
import { PUBLISH_SCORE } from '@gk/dance-coach';
import { Badge, Button } from '@gk/ui';
import { ConfirmButton } from '@/components/fields';
import { adminApi } from '@/lib/api';
import type { AttemptReason, InboxItem, LearnAttempt } from '@/lib/learn/types';
import { useTx } from '@/lib/tx';
import { inboxSkipText, reasonText } from './texts';
import { ChecksTable } from './ChecksTable';
import { VideoBox, youtubeUrl } from './VideoBox';
import { Workbench, type WorkRow } from './Workbench';

interface Row {
  danceVideoId: string;
  songVideoId: string;
  title: string;
  reason: string;
  /** Looked at by the automatic learning (null: left out by its title when it was put in). */
  attempt: LearnAttempt | null;
}

/**
 * D-122 — "② 다시 볼 영상" of 댄스모션검수 (the song is known but even a slower scan stayed under the bar) and
 * "③ 자동으로 거른 영상" of 안무영상검수 (left out by the title or after a short look). One video at a time: watch
 * it, then learn it now, send it back to the automatic learning, or take it off the lists for good.
 */
export function AttemptStep({ mode, attempts, inbox = [], busy, onLearnNow, onChanged }: { mode: 'review' | 'filtered'; attempts: LearnAttempt[]; inbox?: InboxItem[]; busy: boolean; onLearnNow: (attempt: LearnAttempt) => void; onChanged: () => Promise<void> }) {
  const tx = useTx();
  const all: Row[] = [
    ...attempts.map((attempt) => ({ danceVideoId: attempt.danceVideoId, songVideoId: attempt.songVideoId, title: attempt.title, reason: attempt.reason, attempt })),
    ...inbox.map((item) => ({ danceVideoId: item.danceVideoId, songVideoId: item.songVideoId, title: item.title, reason: item.reason, attempt: null })),
  ];
  const [selected, setSelected] = useState<string | null>(null);
  const row = all.find((entry) => entry.danceVideoId === selected) ?? all[0] ?? null;
  const label = (entry: Row) => (entry.attempt ? reasonText(tx, entry.reason as AttemptReason) : inboxSkipText(tx, entry.reason));
  const rows: WorkRow[] = all.map((entry) => ({ id: entry.danceVideoId, title: entry.title, sub: label(entry), reason: entry.reason }));

  const back = async (entry: Row) => {
    if (entry.attempt) await adminApi(`/dance/learn-attempts/${entry.danceVideoId}`, { method: 'DELETE' });
    // Left out by its title: put in again as if pasted (D-118: tried again).
    else await adminApi('/dance/inbox', { method: 'POST', body: { text: entry.danceVideoId } });
    await onChanged();
  };

  const main = row ? (
    <>
      <h3 className="font-display text-xl font-bold" translate="no">
        {row.title || row.danceVideoId}
      </h3>
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="warning">{label(row)}</Badge>
        {row.attempt && row.attempt.reason === 'low_coverage' ? <span className="text-muted">{tx(`댄서 보임 ${Math.round(row.attempt.coverage * 100)}%`, `dancer seen ${Math.round(row.attempt.coverage * 100)}%`)}</span> : null}
        {row.songVideoId ? <span className="text-muted">{tx('노래방 곡은 알고 있음', 'The noraebang song is known')}</span> : <span className="text-muted">{tx('노래방 곡 모름', 'Noraebang song unknown')}</span>}
      </p>
      <div className="max-w-3xl">
        <VideoBox videoId={row.danceVideoId} testId="attempt-player" />
      </div>
      {row.attempt ? (
        <div className="max-w-3xl">
          <ChecksTable checks={row.attempt.checks} />
        </div>
      ) : null}
      <p className="text-sm text-muted">
        {mode === 'review'
          ? tx(`천천히 다시 스캔해도 ${PUBLISH_SCORE}점이 안 된 영상입니다. 영상을 보고 "지금 직접 익히기"로 한 번 더 해 보거나, 쓸 수 없는 영상이면 "목록에서 빼기"를 누르세요. 뺀 영상은 다시 나오지 않습니다.`, `Even a slower rescan stayed under ${PUBLISH_SCORE}. Watch it, then "Learn it now" once more, or "Take off the list" if it cannot be used; it will not come back.`)
          : tx('제목이나 짧은 미리보기로 자동으로 거른 영상입니다. 잘못 걸러졌으면 "다시 익히기 목록으로"를 누르세요.', 'Left out automatically by the title or a short look. If that was wrong, send it back to the learning.')}
      </p>
    </>
  ) : (
    <p className="text-muted">{tx('없습니다.', 'Nothing.')}</p>
  );

  const actions = row ? (
    <>
      <ConfirmButton
        label={tx('목록에서 빼기', 'Take off the list')}
        confirmLabel={tx('정말 빼기', 'Really take off')}
        onConfirm={async () => {
          await adminApi(`/dance/exclude/${row.danceVideoId}`, { method: 'POST', body: { songVideoId: row.songVideoId, title: row.title } });
          await onChanged();
        }}
        testId="attempt-exclude"
      />
      <span className="ms-auto" />
      <Button variant="secondary" onClick={() => void back(row)} data-testid="attempt-retry">
        {tx('다시 익히기 목록으로', 'Back to the learning')}
      </Button>
      <a href={youtubeUrl(row.danceVideoId)} target="_blank" rel="noopener noreferrer" className="gk-focusable inline-flex min-h-11 items-center rounded-skin-md border border-line bg-surface-alt px-4 font-semibold" data-testid="attempt-youtube">
        {tx('유튜브에서 보기', 'Open on YouTube')}
      </a>
      {row.attempt ? (
        <Button variant="primary" disabled={busy} onClick={() => onLearnNow(row.attempt!)} data-testid="learn-review-manual">
          {tx('지금 직접 익히기', 'Learn it now')}
        </Button>
      ) : null}
    </>
  ) : null;

  return (
    <Workbench
      testId={mode === 'review' ? 'learn-review' : 'learn-filtered'}
      hint={mode === 'review' ? tx('곡은 알지만 점수가 모자란 영상입니다.', 'The song is known, the score is short.') : tx('사람 손을 기다리지 않습니다. 잘못 걸러진 것만 살리세요.', 'They wait for nobody; bring back only wrong ones.')}
      rows={rows}
      selected={row?.danceVideoId ?? null}
      onSelect={setSelected}
      empty={tx('없습니다.', 'Nothing.')}
      main={main}
      actions={actions}
    />
  );
}
