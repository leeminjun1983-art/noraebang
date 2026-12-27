'use client';

import { cn } from '@gk/ui';
import type { StepId } from '@gk/dance-board';
import { STEPS, factoryLine, type Station } from '@/lib/board';
import { CANVAS, INK, MUTED, WINDOWS } from './Factory';
import type { MapSources } from '@/lib/map';
import { useTx } from '@/lib/tx';

const WORDS: Record<Station['state'], [string, string]> = {
  running: ['작동 중', 'Running'],
  queued: ['다음 차례', 'In turn'],
  stopped: ['멈춤', 'Stopped'],
  idle: ['쉬는 중', 'Idle'],
  unread: ['모름', 'Not known'],
};

/**
 * D-196 — the factory in one row, above the video a machine works on: the player has to stay as large as
 * it was and wholly on screen, so the drawing itself (`Factory`) is shown only while no video is read.
 */
export function FactoryStrip({ sources, opened = null, onStop }: { sources: MapSources; /** D-197: the machine that is looked at. */ opened?: StepId | null; /** This window does the work: its switch comes first. */ onStop?: () => void }) {
  const tx = useTx();
  const line = factoryLine(sources);
  // D-166: what stands still looks so.
  const moves = (sources.running?.length ?? 0) > 0;
  const store = (id: 'products' | 'review', title: string, count: number | undefined, tone: string) => (
    <li className={cn('flex w-24 shrink-0 flex-col justify-center rounded-skin-md border-2 bg-canvas px-2 text-center', tone)} data-testid={`strip-${id}`} data-count={count ?? ''}>
      <span className="truncate text-xs font-semibold text-fg">{title}</span>
      <span className="font-display text-xl font-bold tabular-nums">{count ?? '–'}</span>
    </li>
  );
  return (
    <div className="factory flex h-[4.5rem] shrink-0 items-stretch gap-2" data-testid="factory-strip">
      {onStop ? <button type="button" onClick={onStop} aria-pressed="true" className="gk-focusable flex shrink-0 items-center gap-2 rounded-skin-md border-2 border-success bg-surface px-3 text-start hover:bg-surface-alt" data-testid="strip-power">
        <svg viewBox="-24 -24 48 48" className="h-11 w-11" aria-hidden="true">
          <circle r="22" fill={INK.success} />
          <path d="M0-13V0M-8-8A11 11 0 1 0 8-8" fill="none" stroke={CANVAS} strokeWidth="4" strokeLinecap="round" />
        </svg>
        <span className="flex flex-col">
          <span className="font-bold">{tx('공장 도는 중', 'Running')}</span>
          <span className="text-xs font-semibold text-success">{tx('누르면 멈춤', 'Press to stop')}</span>
        </span>
      </button> : null}
      <div className="no-scrollbar min-w-0 flex-1 overflow-x-auto">
        <div className="relative h-full min-w-[58rem]">
        {/* The belt from machine to machine, seen between them. */}
        <svg className="absolute inset-x-0 top-1/2 h-3 w-full -translate-y-1/2" aria-hidden="true">
          <path d="M0 6H4000" stroke={MUTED} strokeOpacity="0.35" strokeWidth="12" />
          <path className={moves ? 'f-pipe' : undefined} d="M0 6H4000" stroke={moves ? INK.success : MUTED} strokeWidth="4" strokeDasharray="4 14" strokeLinecap="round" />
        </svg>
        <ol className="relative flex h-full gap-3">
        {STEPS.map((id, i) => {
          const station = line?.stations[i];
          const state = station?.state ?? 'unread';
          const runs = state === 'running';
          return (
            <li key={id} className={cn('flex min-w-0', runs ? 'flex-[1.6]' : 'flex-1')}>
              <a href={`#/map/${id}`} aria-current={opened === id ? 'true' : undefined} className={cn('gk-focusable flex min-w-0 flex-1 items-center gap-2 rounded-skin-md border-2 px-2 hover:bg-surface-alt', opened === id ? 'bg-surface-alt' : 'bg-surface', runs ? 'border-success' : opened === id ? 'border-primary' : 'border-line')} data-testid={`strip-${id}`} data-state={state}>
              {runs ? (
                <svg viewBox="-48 -36 96 72" className="hidden h-12 w-16 shrink-0 overflow-hidden rounded-skin-sm bg-canvas xl:block" aria-hidden="true">
                  {WINDOWS[id]}
                </svg>
              ) : null}
              <span className="flex min-w-0 flex-col">
                <span className={cn('truncate text-sm font-bold', !runs && 'text-muted')}>{station ? tx(...station.title) : ''}</span>
                <span className={cn('truncate text-xs font-semibold', runs ? 'text-success' : 'text-muted')}>
                  {tx(...WORDS[state])}
                  {!runs && station && station.held.length > 0 ? tx(` · ${station.held.length}곡`, ` · ${station.held.length}`) : ''}
                </span>
              </span>
              </a>
            </li>
          );
        })}
        {store('products', tx('제품 창고', 'Finished'), line?.products.length, 'border-success text-success')}
        {store('review', tx('검수 대상', 'To look at'), line?.review.length, line && line.review.length > 0 ? 'border-warning text-warning' : 'border-line text-muted')}
        </ol>
        </div>
      </div>
    </div>
  );
}
