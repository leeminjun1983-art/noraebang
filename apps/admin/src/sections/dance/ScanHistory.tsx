'use client';

import { useEffect, useMemo, useState } from 'react';
import { PUBLISH_SCORE } from '@gk/dance-coach';
import { Badge } from '@gk/ui';
import { LIST_BOX } from '@/components/Board';
import { adminApi } from '@/lib/api';
import { hashTo } from '@/lib/focus';
import type { FindSong, LearnAttempt, LearnedSummary, SongLinkView } from '@gk/dance-board';
import { scanRows, type ScanEnd, type ScanRow } from '@/lib/learn/history';
import { stoppedAt } from '@/lib/learn/resume';
import type { ScanRun } from '@/lib/learn/scan-log';
import { useTx, type Tx } from '@/lib/tx';
import { reasonText } from './texts';

const ENDS: Record<ScanEnd, { text: [string, string]; tone: 'success' | 'warning' | 'neutral' | 'primary' }> = {
  done: { text: ['완료', 'Done'], tone: 'success' },
  low: { text: ['점수 부족', 'Score too low'], tone: 'warning' },
  spare: { text: ['예비 영상', 'Spare video'], tone: 'neutral' },
  waits: { text: ['완료 대기', 'Waits'], tone: 'primary' },
  failed: { text: ['못 읽음', 'Not read'], tone: 'warning' },
  running: { text: ['스캔 중', 'Scanning'], tone: 'primary' },
  stopped: { text: ['중간에 멈춤', 'Stopped'], tone: 'neutral' },
  passed: { text: ['직접 넘김', 'Passed over'], tone: 'neutral' },
};
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

const cutText = (tx: Tx, row: ScanRow): string => {
  if (!row.cut || row.end === 'running') return '';
  const here = stoppedAt(row.danceVideoId);
  const at = tx(`${row.cut.pass}번째 스캔 ${clock(row.cut.seconds)}에서 멈춤`, `Reading ${row.cut.pass} stopped at ${clock(row.cut.seconds)}`);
  return here ? `${at}. ${tx('"작업 시작"을 누르면 그 자리부터 이어집니다.', '"Start" goes on from there.')}` : `${at}.`;
};
const whyText = (tx: Tx, row: ScanRow): string => {
  if (row.end === 'low') return tx(`${PUBLISH_SCORE}점부터 완료됩니다. 이 곡의 다른 안무 영상을 스캔할 차례입니다.`, `${PUBLISH_SCORE} is needed. Another dance video of the song is scanned next.`);
  if (row.end === 'spare') return tx('1절만 있거나 쇼츠, 또는 검사를 통과하지 못한 영상이라 쓰지 않습니다. 다른 안무 영상을 찾습니다.', 'One verse, a short, or it did not pass the check: not used. Another dance is looked for.');
  if (row.end === 'waits') return tx('점수는 충분합니다. 시작 시간을 맞추면 완료됩니다.', 'It scored well and is finished once its start is timed.');
  if (row.end === 'failed' && row.reason) return `${reasonText(tx, row.reason)}. ${tx('이 곡의 다른 안무 영상을 스캔할 차례입니다.', 'Another dance video of the song is scanned next.')}`;
  if (row.end === 'passed') return tx('보다가 다음 영상으로 넘겨서 쓰지 않습니다.', 'You passed it over: it is not used.');
  return '';
};

interface Read {
  learned: LearnedSummary[];
  links: Record<string, SongLinkView[]>;
  attempts: LearnAttempt[];
  scans: ScanRun[];
}

/**
 * D-189 — every video scanned so far with its score, what became of it and why, from the server: it
 * is the same after a stop, on another screen or when the page is loaded anew. `open`: only those
 * that are not finished. `stamp`: read again whenever it changes.
 */
export function ScanHistory({ songs, stamp, open = false }: { songs: readonly FindSong[]; stamp: unknown; open?: boolean }) {
  const tx = useTx();
  const [read, setRead] = useState<Read | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all([
      adminApi<{ learned: LearnedSummary[] }>('/dance/learned'),
      adminApi<{ links: Record<string, SongLinkView[]> }>('/dance/learned-links'),
      adminApi<{ attempts: LearnAttempt[] }>('/dance/learn-attempts'),
      adminApi<{ scans: ScanRun[] }>('/dance/scans'),
    ]).then(
      ([learned, links, attempts, scans]) => {
        if (!live) return;
        setRead({ learned: learned.learned, links: links.links, attempts: attempts.attempts, scans: scans.scans });
        setFailed(false);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [stamp]);
  const all = useMemo(() => (read ? scanRows(songs, read) : []), [songs, read]);
  const rows = open ? all.filter((row) => row.end !== 'done') : all;
  if (failed && !read) return <p className="text-sm text-muted" data-testid="scan-history-failed">{tx('스캔 기록을 불러오지 못했습니다. 새로고침해 주세요.', 'The scans could not be loaded. Reload the page.')}</p>;
  if (!read || (open && rows.length === 0)) return null;
  const counts = (Object.keys(ENDS) as ScanEnd[]).flatMap((end) => {
    const count = rows.filter((row) => row.end === end).length;
    return count > 0 ? [`${tx(...ENDS[end].text)} ${count}`] : [];
  });
  const when = (at: string) => new Date(at).toLocaleString(tx('ko-KR', 'en-GB'), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  return (
    <section className="rounded-skin-md border border-line bg-surface p-3" aria-label={tx('지금까지 스캔한 영상', 'Scanned so far')} data-testid="scan-history" data-count={rows.length}>
      <h3 className="font-bold">
        {open ? tx(`스캔했지만 아직 완료되지 않은 영상 ${rows.length}개`, `${rows.length} scanned, not finished`) : tx(`지금까지 스캔한 영상 ${rows.length}개`, `${rows.length} scanned so far`)}
        {rows.length > 0 && !open ? <span className="ms-2 text-sm font-normal text-muted">{counts.join(' · ')}</span> : null}
      </h3>
      <ul className={LIST_BOX}>
        {rows.map((row) => (
          <li key={row.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line py-2 text-sm last:border-b-0" data-testid="scan-row" data-end={row.end} data-video-id={row.danceVideoId}>
            <Badge tone={ENDS[row.end].tone}>{tx(...ENDS[row.end].text)}</Badge>
            <span className="w-12 font-bold tabular-nums">{row.score === null ? '' : tx(`${row.score}점`, `${row.score}`)}</span>
            <span className="min-w-48 flex-1">
              <a className="gk-focusable font-semibold hover:underline" href={row.end === 'done' ? '#/dance-songs' : hashTo('dance', row.songVideoId, row.danceVideoId)} translate="no">
                {row.song || row.dance}
              </a>
              {row.song ? <span className="block break-words text-muted" translate="no">{row.dance}</span> : null}
              {whyText(tx, row) || cutText(tx, row) ? <span className="block">{[whyText(tx, row), cutText(tx, row)].filter(Boolean).join(' ')}</span> : null}
            </span>
            <time className="text-muted tabular-nums" dateTime={row.at}>{when(row.at)}</time>
          </li>
        ))}
        {rows.length === 0 ? <li className="py-2 text-sm text-muted">{tx('아직 스캔한 영상이 없습니다.', 'Nothing has been scanned yet.')}</li> : null}
      </ul>
    </section>
  );
}
