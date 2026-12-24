'use client';

import { useState } from 'react';
import { Badge, Button } from '@gk/ui';
import { ConfirmButton } from '@/components/fields';
import { adminApi } from '@/lib/api';
import { hashTo } from '@/lib/focus';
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
 * D-122 — "③ 자동으로 거른 영상" of 안무영상검수 (left out by the title or after a short look). One video at a
 * time: watch it, then have it scanned all the same (D-154: it goes to 댄스모션검수), send it back
 * to the automatic scan, or take it off the lists for good.
 */
export function AttemptStep({ attempts, inbox = [], onChanged }: { attempts: LearnAttempt[]; inbox?: InboxItem[]; onChanged: () => Promise<void> }) {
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

  // D-154: chosen by a person, it is not looked at first and left out again: it waits there for its scan.
  const toMotion = async (attempt: LearnAttempt) => {
    await adminApi(`/dance/learn-attempts/${attempt.danceVideoId}`, { method: 'PUT', body: { songVideoId: attempt.songVideoId, title: attempt.title, status: 'review', reason: attempt.reason, coverage: attempt.coverage } });
    window.location.hash = hashTo('dance', attempt.songVideoId, attempt.danceVideoId);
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
        {tx('제목이나 짧은 미리보기로 자동으로 거른 영상입니다. 잘못 걸러졌으면 "자동 스캔 목록으로"를 누르세요.', 'Left out automatically by the title or a short look. If that was wrong, send it back to the learning.')}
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
        {tx('자동 스캔 목록으로', 'Back to the learning')}
      </Button>
      <a href={youtubeUrl(row.danceVideoId)} target="_blank" rel="noopener noreferrer" className="gk-focusable inline-flex min-h-11 items-center rounded-skin-md border border-line bg-surface-alt px-4 font-semibold" data-testid="attempt-youtube">
        {tx('유튜브에서 보기', 'Open on YouTube')}
      </a>
      {row.attempt ? (
        <Button variant="primary" onClick={() => void toMotion(row.attempt!)} data-testid="learn-review-manual">
          {tx('그래도 스캔하기', 'Scan it all the same')}
        </Button>
      ) : null}
    </>
  ) : null;

  return (
    <Workbench
      testId="learn-filtered"
      hint={tx('사람 손을 기다리지 않습니다. 잘못 걸러진 것만 살리세요.', 'They wait for nobody; bring back only wrong ones.')}
      rows={rows}
      selected={row?.danceVideoId ?? null}
      onSelect={setSelected}
      empty={tx('없습니다.', 'Nothing.')}
      main={main}
      actions={actions}
    />
  );
}
