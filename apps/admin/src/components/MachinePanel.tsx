'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Badge, cn } from '@gk/ui';
import { minutes, type StepId } from '@gk/dance-board';
import { adminApi } from '@/lib/api';
import { factoryLine, type Station } from '@/lib/board';
import { scanProgress } from '@/lib/learn/progress';
import type { ScanRun } from '@/lib/learn/scan-log';
import type { MapSources } from '@/lib/map';
import { useTx } from '@/lib/tx';
import { ScanHistory } from '@/sections/dance/ScanHistory';
import { useRunningWatch } from './Factory';

/** The address of one machine on the live board: `#/map/scan`. */
export const machineHref = (step: StepId): string => `#/map/${step}`;

const DOES: Record<StepId, [string, string]> = {
  karaoke: ['우리 앱에서 재생되는 일반 반주 영상으로 바꾸는 곳입니다. 서버가 저절로 합니다.', 'Finds an ordinary backing track that plays here. The server does it by itself.'],
  dance: ['한 명이 추고 온몸이 보이는 안무 영상을 고르는 곳입니다.', 'Chooses a dance video of one person, seen from head to foot.'],
  timing: ['노래와 춤을 함께 들어 시작 시간을 맞추는 곳입니다.', 'Hears song and dance together and finds the start.'],
  scan: ['영상에서 춤 동작을 읽는 곳입니다. 한 곡에 15분쯤 걸립니다.', 'Reads the moves off the video, in about 15 minutes a song.'],
  check: ['읽은 동작의 점수를 보고 완료하는 곳입니다.', 'Looks at the score of the moves and finishes the song.'],
  mv: ['뮤직비디오를 찾아 노래에 맞추는 곳입니다.', 'Finds the music video and times it to the song.'],
};
const READ_MS = 15_000;
const SHOWN = 8;

/** The scans the server knows of, read again while this is open; null: not read yet, or not to be had. */
function useScans(wanted: boolean): ScanRun[] | null {
  const [scans, setScans] = useState<ScanRun[] | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const read = () => {
      if (document.visibilityState === 'visible') adminApi<{ scans: ScanRun[] }>('/dance/scans').then((answer) => live && setScans(answer.scans), () => live && setScans(null));
    };
    read();
    const timer = setInterval(read, READ_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [wanted]);
  return scans;
}

/** Whether all is well at the machine, in one sentence. */
function Verdict({ station, scans }: { station: Station; scans: ScanRun[] | null }) {
  const tx = useTx();
  const run = station.id === 'scan' && station.state === 'running' && scans ? scanProgress(scans) : null;
  const [tone, text]: ['success' | 'warning' | 'muted', string] =
    station.state === 'running'
      ? run?.silent
        ? ['warning', tx(`${Math.floor(run.agoSec / 60)}분 넘게 진행 기록이 없습니다. 작업 창에서 영상이 재생되고 있는지 봐 주세요.`, `No progress for over ${Math.floor(run.agoSec / 60)} min. See whether the video plays in the window that works.`)]
        : ['success', tx('잘 돌아가고 있습니다.', 'It runs as it should.')]
      : station.state === 'queued'
        ? ['muted', tx('다른 기계가 도는 중입니다. 차례가 오면 저절로 합니다.', 'Another machine runs. It goes on by itself in turn.')]
        : station.state === 'idle'
          ? ['muted', tx('지금 할 곡이 없습니다.', 'No song is here now.')]
          : [station.state === 'stopped' ? 'warning' : 'muted', tx(station.sign?.[0].join(' ') ?? '', station.sign?.[1].join(' ') ?? '')];
  return (
    <div className="flex flex-col gap-1" role="status" data-testid="machine-verdict" data-tone={tone}>
      <p className={cn('font-bold', tone === 'success' ? 'text-success' : tone === 'warning' ? 'text-warning' : 'text-muted')}>{text}</p>
      {station.state === 'running' && station.now ? <p className="break-words font-semibold" translate="no">{station.now}</p> : null}
      {run ? (
        <p className="text-sm tabular-nums" data-testid="machine-progress" data-seconds={run.seconds}>
          {tx(`${run.pass}번째 스캔 · 영상 ${minutes(run.seconds)}까지 읽음 · ${run.agoSec}초 전 기록`, `Reading ${run.pass} · ${minutes(run.seconds)} read · told ${run.agoSec} s ago`)}
        </p>
      ) : null}
    </div>
  );
}

/**
 * D-197 — one machine of the live board, opened: whether it runs as it should, what it works on, which
 * songs wait and which cannot go on. It only looks: the work goes on. `beside`: next to a video that is
 * being read, where nothing may cover it and no link may lead away.
 */
export function MachinePanel({ step, sources, beside = false }: { step: StepId; sources: MapSources; beside?: boolean }) {
  const tx = useTx();
  useRunningWatch();
  const scanned = step === 'scan' || step === 'check';
  const scans = useScans(scanned);
  const line = factoryLine(sources);
  const station = line?.stations.find((one) => one.id === step);
  if (!line || !station) return <p className="text-muted">{tx('기계 상태를 불러오지 못했습니다.', 'The machine could not be read.')}</p>;
  // The song it works on does not wait.
  const waiting = station.held.filter((song) => station.state !== 'running' || song.name !== station.now);
  const stuck = line.review.flatMap((song) => song.faults.filter((fault) => fault.at === step).map((fault) => ({ id: song.id, name: song.name, href: song.href, text: fault.text })));
  // D-245: those without a music video are finished all the same: here is where one can still be given.
  if (step === 'mv') for (const song of [...line.products, ...line.review]) if (song.shown && song.film && !station.held.some((one) => one.id === song.id)) stuck.push({ id: song.id, name: song.name, href: `#/dance-videos/check/${encodeURIComponent(song.id)}/mv`, text: song.film });
  const list = (id: string, title: string, rows: Array<{ id: string; name: string; href: string; text: [string, string] }>, ink: string, none: string) => (
    <section className="rounded-skin-md border border-line bg-surface p-3" aria-label={title} data-testid={`machine-${id}`} data-count={rows.length}>
      <h3 className="font-bold">{title} <span className={cn('tabular-nums', rows.length > 0 && ink)}>{rows.length}</span></h3>
      {rows.length === 0 ? <p className="text-sm text-muted">{none}</p> : null}
      <ul className="flex flex-col">
        {rows.slice(0, SHOWN).map((row) => {
          const inside: ReactNode = (
            <>
              <span className="break-words font-semibold" translate="no">{row.name}</span>
              <span className={ink}>{tx(...row.text)}</span>
            </>
          );
          return (
            <li key={row.id} className="border-t border-line text-sm first:border-t-0" data-song={row.id}>
              {beside ? <span className="flex flex-col py-1.5">{inside}</span> : <a href={row.href} className="gk-focusable flex min-h-11 flex-col justify-center rounded-skin-sm py-1.5 hover:bg-surface-alt">{inside}</a>}
            </li>
          );
        })}
      </ul>
      {rows.length > SHOWN ? <p className="text-sm text-muted">{tx(`외 ${rows.length - SHOWN}곡`, `and ${rows.length - SHOWN} more`)}</p> : null}
    </section>
  );
  return (
    <section className="flex flex-col gap-3" aria-label={tx(...station.title)} data-testid="machine-panel" data-machine={step} data-state={station.state}>
      <a href="#/map" className="gk-focusable inline-flex min-h-11 items-center self-start rounded-skin-pill border border-line bg-surface px-4 text-sm font-semibold hover:bg-surface-alt" data-testid="machine-back">
        {beside ? tx('← 지금 하는 작업 보기', '← What runs now') : tx('← 공장 전체 보기', '← The whole factory')}
      </a>
      <div className={cn('flex flex-col gap-2 rounded-skin-md border-2 bg-surface p-3', station.state === 'running' ? 'border-success' : 'border-line')}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display text-xl font-bold">{tx(...station.title)}</h2>
          <Badge tone={station.state === 'running' ? 'success' : station.state === 'stopped' ? 'warning' : 'neutral'}>
            {station.state === 'running' ? tx('작동 중', 'Running') : station.state === 'queued' ? tx('다음 차례', 'In turn') : station.state === 'stopped' ? tx('멈춤', 'Stopped') : station.state === 'idle' ? tx('쉬는 중', 'Idle') : tx('모름', 'Not known')}
          </Badge>
          <span className="text-sm text-muted">{tx(`${station.passed}곡 통과`, `${station.passed} songs through`)}</span>
        </div>
        <Verdict station={station} scans={scans} />
        <p className="text-sm text-muted">{tx(...DOES[step])}</p>
        {beside ? null : (
          <a href={station.href} className="gk-focusable inline-flex min-h-11 items-center self-start text-sm font-semibold underline" data-testid="machine-menu">
            {tx('이 일을 직접 하는 메뉴 열기', 'Open the menu where this is done by hand')}
          </a>
        )}
      </div>
      <div className={cn('grid items-start gap-3', !beside && 'lg:grid-cols-2')}>
        {list('waiting', tx('기다리는 곡', 'Waiting'), waiting, 'text-primary-text', tx('기다리는 곡이 없습니다.', 'No song waits.'))}
        {list('stuck', step === 'mv' ? tx('뮤직비디오 없이 완성된 곡', 'Finished without a music video') : tx('봐 주어야 하는 곡', 'For you to look at'), stuck, 'text-warning', tx('막힌 곡이 없습니다.', 'None is stuck.'))}
      </div>
      {scanned && !beside ? <ScanHistory songs={sources.finds ?? []} stamp={scans ? `${scans[0]?.id} ${scans[0]?.result}` : null} /> : null}
    </section>
  );
}
