'use client';

import { Badge, Button } from '@gk/ui';
import type { AutoStatus } from '@/lib/learn/auto';
import type { MotionItem } from '@/lib/learn/motion';
import type { LearnQueue } from '@/lib/learn/types';
import { useTx } from '@/lib/tx';

/** The most waiting videos the server lists at once. */
export const QUEUE_SHOWN = 50;

/**
 * D-154 — the automatic scan as one row: off or on, how many videos wait, and one button. What is
 * under "할 일" and not scanned comes first, then the videos collected from links and channels.
 */
export function AutoScanBar({ status, unread, queue, locked, tight, onStart, onStop }: {
  status: AutoStatus;
  unread: readonly MotionItem[];
  /** null: not loaded, or it could not be. */
  queue: LearnQueue | null;
  locked: boolean;
  /** A video is open below: with nothing to scan, the room is left to its four panels (D-157). */
  tight: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  const tx = useTx();
  const mine = new Set(unread.map((item) => item.find.danceVideoId));
  const collected = (queue?.items ?? []).filter((item) => !mine.has(item.danceVideoId));
  const waiting = unread.length + collected.length;
  const more = (queue?.items.length ?? 0) >= QUEUE_SHOWN;
  const toFind = queue?.notLookedUp.length ?? 0;
  const count = `${waiting}${more ? tx('개 이상', '+') : tx('개', '')}`;
  const did = status.kept + status.review + (status.filtered ?? 0) > 0;
  if (tight && !status.running && !did && waiting + toFind === 0) return null;
  return (
    <section className="flex flex-col gap-2 rounded-skin-md border border-line bg-surface p-3" aria-label={tx('자동 스캔', 'Automatic scan')} data-testid="auto-scan" data-waiting={waiting}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="flex items-center gap-2 font-bold">
          {tx('자동 스캔', 'Automatic scan')}
          <Badge tone={status.running ? 'success' : 'neutral'}>{status.running ? tx('켜짐', 'On') : tx('꺼짐', 'Off')}</Badge>
        </h3>
        <p
          className="min-w-52 flex-1 text-sm text-muted"
          data-testid="learn-auto-status"
          data-running={status.running}
          data-kept={status.kept}
          data-review={status.review}
          data-filtered={status.filtered ?? 0}
          data-timed={status.timed ?? 0}
          data-dancers={status.dancers ?? ''}
        >
          {status.running || did ? (
            <>
              {status.current ? <span className="font-semibold text-fg">{status.current} · </span> : null}
              {tx(`저장 ${status.kept} · 다시 볼 것 ${status.review} · 거른 것 ${status.filtered ?? 0} · 바로 공개 ${status.timed ?? 0}`, `${status.kept} saved · ${status.review} to look at · ${status.filtered ?? 0} left out · ${status.timed ?? 0} shown at once`)}
              {status.note ? ` · ${status.note}` : null}
            </>
          ) : waiting > 0 ? (
            tx(`기다리는 영상 ${count}를 차례로 스캔합니다. 이 화면을 켜 둔 동안만 돕니다.`, `Scans the ${count} waiting videos one after another, while this screen is open.`)
          ) : toFind > 0 ? (
            tx(`안무 영상을 아직 찾지 않은 노래 ${toFind}곡의 영상을 찾아 스캔합니다.`, `${toFind} sung songs have no dance video looked up yet: they are looked for and scanned.`)
          ) : (
            tx('지금은 스캔을 기다리는 영상이 없습니다.', 'No video waits for its scan.')
          )}
        </p>
        {status.running ? (
          <Button variant="secondary" onClick={onStop} data-testid="learn-auto-stop">
            {tx('■ 자동 스캔 끄기', '■ Turn it off')}
          </Button>
        ) : (
          <Button variant="secondary" disabled={locked || waiting + toFind === 0} onClick={onStart} data-testid="learn-auto-start">
            {tx('자동 스캔 켜기', 'Turn it on')}
          </Button>
        )}
      </div>
      {waiting > 0 && !status.running ? (
        <details data-testid="learn-queue">
          <summary className="gk-focusable min-h-11 cursor-pointer py-2 text-sm text-muted underline">{tx('기다리는 영상 보기', 'See what waits')}</summary>
          <ol className="flex max-h-64 list-decimal flex-col gap-1 overflow-y-auto ps-8 text-sm">
            {unread.map((item) => (
              <li key={item.key} data-testid="learn-queue-item" data-video-id={item.find.danceVideoId} data-inbox="false">
                <span translate="no">{item.find.title || item.find.danceVideoId}</span> <span className="text-muted">· {tx('할 일에 있음', 'under To do')}</span>
              </li>
            ))}
            {collected.map((item) => (
              <li key={item.danceVideoId} data-testid="learn-queue-item" data-video-id={item.danceVideoId} data-inbox={item.inbox === true}>
                {item.priority ? <Badge tone="success">{tx('먼저 찾을 가수', 'Singer first')}</Badge> : null} <span translate="no">{item.title || item.danceVideoId}</span>{' '}
                <span className="text-muted">· {item.inbox ? tx('채널·링크로 모음', 'collected') : tx(`${item.plays}번 부른 노래`, `${item.plays} plays`)}</span>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );
}
