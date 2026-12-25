'use client';

import { Icon, cn } from '@gk/ui';
import { danceLine, nodeById, stuckOf, STEPS, type Cell, type Station } from '@/lib/board';
import type { MapNode, MapSources, MapTone } from '@/lib/map';
import { useTx } from '@/lib/tx';

const LAMP: Record<MapTone, string> = { danger: 'bg-danger', warning: 'bg-warning', primary: 'bg-primary', success: 'bg-success', neutral: 'bg-line' };
const EDGE: Record<MapTone, string> = { danger: 'border-danger', warning: 'border-warning', primary: 'border-primary', success: 'border-success', neutral: 'border-line' };
const INK: Record<MapTone, string> = { danger: 'text-danger', warning: 'text-warning', primary: 'text-primary-text', success: 'text-success', neutral: 'text-muted' };
const WORD: Record<MapTone, [string, string]> = { danger: ['막힘', 'Stuck'], warning: ['확인 필요', 'Needs you'], primary: ['남은 일 있음', 'Work left'], success: ['정상', 'Fine'], neutral: ['없음', 'Nothing'] };
const COLUMNS = 'grid grid-cols-[minmax(0,1.5fr)_repeat(6,minmax(0,1fr))]';
const ROWS = 5;

function Belt() {
  return <span aria-hidden="true" className="gk-belt absolute -start-2 top-1/2 h-1 w-4 -translate-y-1/2" />;
}

function StationBox({ station, first }: { station: Station; first: boolean }) {
  const tx = useTx();
  const { done, total, problem, you, waiting, tone } = station;
  const share = (n: number) => `${total > 0 ? (n / total) * 100 : 0}%`;
  return (
    <div className="relative px-1.5">
      {first ? null : <Belt />}
      <a href={station.href} className={cn('gk-focusable flex h-full flex-col gap-1 rounded-skin-md border-2 bg-surface px-3 py-2 hover:bg-surface-alt', EDGE[tone])}>
        <span className="flex items-center gap-2 text-sm font-semibold">
          <span className={cn('h-3 w-3 shrink-0 rounded-full', LAMP[tone])} aria-hidden="true" />
          <span className="truncate">{tx(...station.title)}</span>
        </span>
        <span className="font-display text-2xl font-bold tabular-nums leading-none">
          {done}
          <span className="text-sm font-semibold text-muted">{tx(` / ${total}곡`, ` / ${total}`)}</span>
        </span>
        <span className="flex h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
          <span className="bg-success" style={{ width: share(done) }} />
          <span className="bg-danger" style={{ width: share(problem) }} />
          <span className="bg-warning" style={{ width: share(you) }} />
          <span className="bg-primary" style={{ width: share(waiting) }} />
        </span>
        <span className={cn('truncate text-xs font-semibold', INK[tone])}>
          {problem > 0 ? tx(`막힘 ${problem}곡`, `${problem} stuck`) : you > 0 ? tx(`확인 필요 ${you}곡`, `${you} need you`) : waiting > 0 ? tx(`차례 기다림 ${waiting}곡`, `${waiting} waiting`) : tx(...WORD[tone])}
        </span>
      </a>
    </div>
  );
}

function CellMark({ cell }: { cell: Cell }) {
  if (cell === 'none') return <span className="h-0.5 w-3 rounded-full bg-line" />;
  const look = { done: 'bg-success/20 text-success', problem: 'bg-danger/20 text-danger', you: 'bg-warning/20 text-warning', waiting: 'bg-primary/25 text-primary-text' }[cell];
  const icon = { done: 'check', problem: 'close', you: 'alert', waiting: 'more' } as const;
  return (
    <span className={cn('grid h-6 w-6 place-items-center rounded-full text-sm', look)}>
      <Icon name={icon[cell]} />
    </span>
  );
}

function MiniNode({ node }: { node: MapNode }) {
  const tx = useTx();
  return (
    <a href={node.href} className={cn('gk-focusable flex min-w-0 flex-auto items-center gap-2 rounded-skin-md border bg-surface px-2.5 py-2 hover:bg-surface-alt', node.tone === 'success' ? 'border-line' : EDGE[node.tone])}>
      <span className={cn('h-3 w-3 shrink-0 rounded-full', LAMP[node.tone])} aria-hidden="true" />
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold">{tx(...node.title)}</span>
        <span className={cn('block truncate text-xs', INK[node.tone])}>{tx(...node.value)}</span>
      </span>
    </a>
  );
}

const LINES: Array<[string, string, string[]]> = [
  ['노래 준비', 'Songs', ['search', 'review', 'mv', 'pronunciation']],
  ['손님·서버', 'Visitors, server', ['rooms', 'server', 'errors']],
];

export function LiveBoard({ sources, readAt }: { sources: MapSources; readAt: string }) {
  const tx = useTx();
  const line = danceLine(sources);
  const stuck = stuckOf(sources);
  const danger = stuck.filter((entry) => entry.tone === 'danger');
  const left = line ? line.rows.length - ROWS : 0;
  return (
    <div className="flex flex-col gap-3" data-testid="live-board">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="font-display text-xl font-bold">{tx('전체 현황판', 'Live board')}</h2>
        <span className={cn('rounded-skin-pill px-3 py-1 text-sm font-bold', danger.length > 0 ? 'bg-danger/20 text-danger' : 'bg-success/20 text-success')}>
          {danger.length > 0 ? tx(`막힌 곳 ${danger.length}군데`, `${danger.length} stuck`) : tx('모두 정상', 'All fine')}
        </span>
        <span className="flex gap-3 text-xs text-muted">
          {(['success', 'primary', 'warning', 'danger'] as const).map((tone) => (
            <span key={tone} className="inline-flex items-center gap-1">
              <span className={cn('h-2.5 w-2.5 rounded-full', LAMP[tone])} aria-hidden="true" />
              {tx(...WORD[tone])}
            </span>
          ))}
        </span>
        <span className="ms-auto text-xs text-muted">{readAt}</span>
      </div>

      <div className="grid grid-cols-2 gap-3">
        {LINES.map(([ko, en, ids]) => (
          <section key={en} className="rounded-skin-md border border-line p-2.5">
            <h3 className="mb-2 text-sm font-bold text-muted">{tx(ko, en)}</h3>
            <div className="flex gap-2">{ids.map((id) => <MiniNode key={id} node={nodeById(sources, id)} />)}</div>
          </section>
        ))}
      </div>

      {line ? (
        <section className="rounded-skin-md border border-line p-2.5">
          <div className={COLUMNS}>
            <div className="flex flex-col justify-center pe-2">
              <h3 className="font-display text-base font-bold">{tx('춤 영상 만들기', 'Dance songs')}</h3>
              <p className="text-sm text-muted">{tx(`${line.songs}곡 중 ${line.finished}곡 완성`, `${line.finished} of ${line.songs} finished`)}</p>
            </div>
            {line.stations.map((station, i) => <StationBox key={station.id} station={station} first={i === 0} />)}
          </div>
          <ul className="mt-2">
            {line.rows.slice(0, ROWS).map((row) => (
              <li key={row.id}>
                <a href={row.href} className={cn(COLUMNS, 'gk-focusable items-center border-t border-line py-1.5 hover:bg-surface-alt')}>
                  <span className="min-w-0 pe-2">
                    <span className="block truncate text-sm font-semibold" translate="no">{row.name}</span>
                    {row.text ? <span className="block truncate text-xs text-muted">{tx(...row.text)}</span> : <span className="block text-xs text-success">{tx('완성', 'Finished')}</span>}
                  </span>
                  {STEPS.map((step) => <span key={step} className="grid place-items-center"><CellMark cell={row.cells[step]} /></span>)}
                </a>
              </li>
            ))}
          </ul>
          {left > 0 ? <p className="border-t border-line pt-2 text-sm text-muted">{tx(`나머지 ${left}곡 더 보기`, `${left} more`)}</p> : null}
        </section>
      ) : null}

      <section className="rounded-skin-md border border-line p-2.5">
        <h3 className="mb-2 text-sm font-bold text-muted">{tx('지금 막히거나 내가 볼 것', 'What is stuck or needs you')}</h3>
        <ul className="grid grid-cols-3 gap-2">
          {stuck.slice(0, 6).map((entry) => (
            <li key={entry.where[1] + entry.text[1]}>
              <a href={entry.href} className="gk-focusable flex h-full items-center gap-3 rounded-skin-md bg-surface px-3 py-2 hover:bg-surface-alt">
                <span className={cn('font-display text-2xl font-bold tabular-nums', INK[entry.tone])}>{entry.count}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs text-muted">{tx(...entry.where)}</span>
                  <span className="block truncate text-sm font-semibold">{tx(...entry.text)}</span>
                </span>
                <Icon name="chevronRight" className="shrink-0 text-muted" />
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
