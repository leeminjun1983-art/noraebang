'use client';

import type { DanceProblem, PanelId, ProblemBoard } from '@/lib/learn/problems';
import { PANEL_PROBLEMS } from '@/lib/learn/problems';
import { useTx } from '@/lib/tx';
import { PANEL_NAMES, PROBLEM_NAMES } from './ProblemPanel';

const panelOf = (problem: DanceProblem): PanelId => (Object.keys(PANEL_PROBLEMS) as PanelId[]).find((id) => (PANEL_PROBLEMS[id] as readonly DanceProblem[]).includes(problem)) ?? 'motion';

/** D-157 — what is still wrong over all songs, the most frequent first: what the program itself should learn to do better. */
export function ProblemList({ board }: { board: ProblemBoard }) {
  const tx = useTx();
  const most = Math.max(1, ...board.kinds.map((kind) => kind.open));
  return (
    <section className="flex flex-col gap-2 rounded-skin-md border border-line bg-surface p-3" aria-label={tx('남은 문제', 'Problems left')} data-testid="problem-list">
      <h3 className="font-display text-lg font-bold">{tx('남은 문제 (많은 순서)', 'Problems left (most frequent first)')}</h3>
      <p className="text-sm text-muted">{tx('자동으로 고치지 못한 문제입니다. 위에 있는 것부터 프로그램을 고치면 효과가 큽니다.', 'What could not be put right automatically. Improving the program for the first ones helps most.')}</p>
      {board.kinds.length === 0 ? <p className="text-sm">{tx('아직 기록된 문제가 없습니다.', 'Nothing recorded yet.')}</p> : null}
      <ul className="flex flex-col gap-1 text-sm">
        {board.kinds.map((kind) => (
          <li key={kind.problem} className="grid grid-cols-[11rem_minmax(0,1fr)_10rem] items-center gap-2 max-sm:grid-cols-1" data-testid="problem-kind" data-problem={kind.problem} data-open={kind.open} data-fixed={kind.fixed}>
            <span>{tx(...PANEL_NAMES[panelOf(kind.problem)])}: <b>{tx(...PROBLEM_NAMES[kind.problem])}</b></span>
            <span className="h-2 rounded-skin-pill bg-surface-alt" aria-hidden="true"><span className="block h-2 rounded-skin-pill bg-warning" style={{ width: `${(kind.open / most) * 100}%` }} /></span>
            <span className="text-muted">{tx(`남음 ${kind.open} · 고침 ${kind.fixed}`, `${kind.open} left · ${kind.fixed} fixed`)}</span>
          </li>
        ))}
      </ul>
      {board.avoided.length > 0 ? (
        <p className="text-sm" data-testid="problem-avoided">
          <b>{tx('자동으로 고를 때 뒤로 미루는 채널', 'Channels taken last')}</b>: <span translate="no">{board.avoided.map((one) => `${one.channelTitle} (${one.videos})`).join(', ')}</span>
        </p>
      ) : null}
    </section>
  );
}
