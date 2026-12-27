'use client';

import { PUBLISH_SCORE } from '@gk/dance-coach';
import { Badge } from '@gk/ui';
import { useRunLog, type RunEnd } from '@/lib/learn/run-log';
import { useTx } from '@/lib/tx';

const ENDS: Record<RunEnd['end'], { text: [string, string]; tone: 'success' | 'warning' | 'neutral' }> = {
  done: { text: ['완료', 'Done'], tone: 'success' },
  held: { text: ['보류', 'On hold'], tone: 'warning' },
  passed: { text: ['건너뜀', 'Passed over'], tone: 'neutral' },
};

/** How many songs of the run ended which way. */
function useCounts(): string {
  const tx = useTx();
  const { ends } = useRunLog();
  const count = (end: RunEnd['end']) => ends.filter((one) => one.end === end).length;
  return (['done', 'held', 'passed'] as const).flatMap((end) => (count(end) > 0 ? [`${tx(...ENDS[end].text)} ${count(end)}`] : [])).join(' · ');
}

/** D-188 — beside the scanned video: what became of the song before, which song and reading this is, and what follows. */
export function RunStatus() {
  const tx = useTx();
  const { now, ends } = useRunLog();
  const counts = useCounts();
  const last = ends.at(-1);
  if (!now) return null;
  return (
    <dl className="flex flex-col gap-2 rounded-skin-sm border border-line bg-surface p-2 text-sm [contain:inline-size]" data-testid="run-status" data-index={now.index} data-total={now.total} data-pass={now.pass}>
      <div data-testid="run-last" data-end={last?.end ?? ''}>
        <dt className="text-xs text-muted">{tx('방금 끝난 곡', 'Just ended')}</dt>
        {last ? (
          <dd>
            <Badge tone={ENDS[last.end].tone}>{tx(...ENDS[last.end].text)}</Badge> <span className="font-semibold break-words" translate="no">{last.name}</span>
            <span className="block text-muted">{last.text}</span>
          </dd>
        ) : (
          <dd className="text-muted">{tx('아직 없음', 'None yet')}</dd>
        )}
      </div>
      <div data-testid="run-now">
        <dt className="text-xs text-muted">{tx(`지금 ${now.index}번째 / 전체 ${now.total}곡`, `Now: song ${now.index} of ${now.total}`)}</dt>
        <dd>
          <span className="font-semibold break-words" translate="no">{now.name}</span>
          <span className="block text-primary" data-testid="run-pass">
            {now.pass === 1
              ? tx('1번째 스캔', '1st reading')
              : now.before === null
                ? tx(`${now.pass}번째 스캔: 앞에서 잘 안 보여 더 천천히`, `Reading ${now.pass}: not seen well before, slower now`)
                : tx(`${now.pass}번째 스캔: 앞에서 ${now.before}점, ${PUBLISH_SCORE}점이 필요해 더 천천히`, `Reading ${now.pass}: ${now.before} before, ${PUBLISH_SCORE} needed, slower now`)}
          </span>
        </dd>
      </div>
      <div data-testid="run-next">
        <dt className="text-xs text-muted">{tx('다음 곡', 'Next')}</dt>
        <dd className="break-words" translate="no">{now.next || tx('없음', 'None')}</dd>
      </div>
      {counts ? <p className="font-semibold" data-testid="run-counts">{counts}</p> : null}
    </dl>
  );
}

/** What became of every song of the run, once it has ended or while it waits. */
export function RunResults() {
  const tx = useTx();
  const { ends } = useRunLog();
  const counts = useCounts();
  if (ends.length === 0) return null;
  return (
    <section className="rounded-skin-md border border-line bg-surface p-3 text-sm" aria-label={tx('이번 작업 결과', 'This run')} data-testid="run-results" data-count={ends.length}>
      <h3 className="font-bold">
        {tx('이번 작업 결과', 'This run')} <span className="font-normal text-muted">{counts}</span>
      </h3>
      <ul className="mt-1 flex max-h-56 flex-col overflow-y-auto">
        {ends.map((one, index) => (
          // The same song can come twice in one run.
          <li key={index} className="flex flex-wrap items-baseline gap-x-2 border-t border-line py-1 first:border-t-0" data-testid="run-result" data-end={one.end}>
            <Badge tone={ENDS[one.end].tone}>{tx(...ENDS[one.end].text)}</Badge>
            <span className="font-semibold" translate="no">{one.name}</span>
            <span className="text-muted">{one.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
