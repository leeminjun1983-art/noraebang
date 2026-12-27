'use client';

import type { ReactNode, RefObject } from 'react';
import { minutes } from '@/lib/learn/finds';
import type { LearnSession } from '@/lib/learn/session';
import type { LearnProgress } from '@/lib/learn/types';
import { useTx } from '@/lib/tx';
import { ChecksTable } from './ChecksTable';
import { clock } from './QualityPanel';
import { RunStatus } from './RunStatus';

/** As wide as the window allows while the whole player stays on screen: it is only read when wholly visible. */
export const SCAN_PLAYER_WIDTH = 'min(100%, calc((100vh - 9rem) * 16 / 9))';

/** Beside the player while a video is scanned (scrolling stops the reading): the figure read and how far it is. */
export function ScanSide({ figure, progress, seconds, session, top, children }: { figure: RefObject<HTMLCanvasElement | null>; progress: LearnProgress | null; /** Length of the video, when known. */ seconds: number | null; session: LearnSession | null; /** D-190: in reach without scrolling. */ top?: ReactNode; children?: ReactNode }) {
  const tx = useTx();
  const length = seconds ? ` / ${minutes(seconds)}` : '';
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-sm font-semibold text-warning">{tx('다른 탭으로 옮기거나 화면을 내리지 마세요', 'Do not switch tabs or scroll')}</p>
      {top}
      <RunStatus />
      <canvas ref={figure} width={480} height={270} className="aspect-video w-full max-w-md rounded-skin-sm border border-line bg-surface text-accent" aria-hidden="true" />
      {progress ? (
        <p className="text-sm" data-testid="motion-progress" data-frames={progress.frames} data-rate={progress.rate}>
          {progress.hidden ? <b className="text-warning">{tx('영상이 화면에 다 보여야 읽을 수 있습니다. ', 'The whole video must be on screen. ')}</b> : null}
          {tx(`${clock(progress.seconds)}${length} 읽음 · 보이는 사람 ${progress.people}명 · 재생 속도 ${progress.rate}배 (이 컴퓨터가 읽는 속도에 맞춤)`, `${clock(progress.seconds)}${length} read · ${progress.people} in view · ${progress.rate}× (as fast as this computer reads)`)}
          {session?.readsDetail === false ? tx(' · 손가락·표정은 못 읽는 중', ' · not reading fingers and face') : null}
          {session?.secondProblem ? tx(' · 두 번째 판독은 쓰지 못함', ' · second reading not used') : null}
        </p>
      ) : null}
      {progress?.checks ? (
        <div className="[contain:inline-size]">
          <ChecksTable checks={progress.checks} live reading testId="motion-live-checks" />
        </div>
      ) : null}
      {children}
    </div>
  );
}
