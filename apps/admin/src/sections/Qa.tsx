'use client';

import { useMemo, useState } from 'react';
import { GATE_REASON_LABELS, QA_STATUSES, QA_STATUS_LABELS, summarizeModules, type EvaluatedItem, type QaReport, type QaStatus } from '@gk/quality-check';
import { Badge, Button, Notice, Panel, Segmented, cn } from '@gk/ui';
import { Board } from '@/components/Board';
import { Facts, Loadable, SectionHeader, useAdminData } from '@/components/Loadable';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';

interface QaPayload {
  source: 'file' | 'none';
  report: QaReport;
  running: { version: string; gitSha: string; fingerprint: string };
  matchesRunningBuild: boolean | null;
  problem?: 'missing' | 'unreadable';
}

const TONE: Record<QaStatus, 'success' | 'danger' | 'neutral' | 'warning' | 'primary'> = {
  pass: 'success',
  fail: 'danger',
  not_run: 'neutral',
  needs_external: 'warning',
  needs_device: 'primary',
};

type Filter = 'all' | 'pass' | 'fail' | 'not_run';

function StatusBadge({ status }: { status: QaStatus }) {
  const { lang } = useAdminLang();
  return <Badge tone={TONE[status]}>{QA_STATUS_LABELS[status][lang]}</Badge>;
}

function ItemRow({ item }: { item: EvaluatedItem }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2" data-testid={`qa-item-${item.id}`} data-status={item.status}>
      <code className="w-24 shrink-0 font-mono text-xs text-muted">{item.id}</code>
      <span className="min-w-0 flex-1 basis-60">{item.title[lang]}</span>
      {item.critical ? <Badge tone="accent">{tx('핵심', 'Core')}</Badge> : null}
      {item.security ? <Badge tone="accent">{tx('보안', 'Security')}</Badge> : null}
      {item.kind === 'feature' || item.kind === 'scenario' ? (
        <span className="text-sm text-muted">{tx(`테스트 ${item.tests.length}건`, `${item.tests.length} test(s)`)}</span>
      ) : null}
      <StatusBadge status={item.status} />
      {item.note ? <p className="w-full ps-0 text-sm text-muted sm:ps-[6.75rem]">{item.kind === 'device' ? item.note : (item.note.split(' / ')[lang === 'ko' ? 0 : 1] ?? item.note)}</p> : null}
    </li>
  );
}

function ItemList({ items, testId }: { items: EvaluatedItem[]; testId?: string }) {
  return (
    <ul className="divide-y divide-line" data-testid={testId}>
      {items.map((item) => (
        <ItemRow key={item.id} item={item} />
      ))}
    </ul>
  );
}

/** §1 규칙 8, §17 — 기능별 완료 상태와 검수 근거 (M16). 통과한 테스트가 없는 기능은 완료로 표시하지 않는다. */
export function QaSection() {
  const tx = useTx();
  const { lang } = useAdminLang();
  const state = useAdminData<QaPayload>('/qa');
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<string | null>(null);
  const [allBlockers, setAllBlockers] = useState(false);

  return (
    <div>
      <SectionHeader
        title={tx('검수 결과', 'QA results')}
        description={tx(
          '자동 검수(pnpm qa)가 실제로 실행한 테스트 결과입니다. 통과한 테스트가 없는 기능은 "미실행"으로 남고 완료로 표시하지 않습니다.',
          'Results of the tests actually executed by the QA run (pnpm qa). A feature without a passing test stays "Not run" and is never shown as complete.',
        )}
        actions={
          <Button icon="restart" onClick={() => void state.reload()} data-testid="qa-reload">
            {tx('새로고침', 'Refresh')}
          </Button>
        }
      />
      <Loadable state={state}>
        {(payload) => <QaBody payload={payload} filter={filter} setFilter={setFilter} open={open} setOpen={setOpen} allBlockers={allBlockers} setAllBlockers={setAllBlockers} lang={lang} />}
      </Loadable>
    </div>
  );
}

interface BodyProps {
  payload: QaPayload;
  filter: Filter;
  setFilter: (filter: Filter) => void;
  open: string | null;
  setOpen: (module: string | null) => void;
  allBlockers: boolean;
  setAllBlockers: (value: boolean) => void;
  lang: 'ko' | 'en';
}

function QaBody({ payload, filter, setFilter, open, setOpen, allBlockers, setAllBlockers, lang }: BodyProps) {
  const tx = useTx();
  const { report } = payload;
  const modules = useMemo(() => summarizeModules(report), [report]);
  const titles = useMemo(() => new Map(report.items.map((item) => [item.id, item.title[lang]])), [report, lang]);
  const byKind = (kind: EvaluatedItem['kind']) => report.items.filter((item) => item.kind === kind);
  const blockers = allBlockers ? report.gate.blockers : report.gate.blockers.slice(0, 8);
  const hasReport = payload.source === 'file';

  return (
    <div className="flex flex-col gap-4">
      {!hasReport ? (
        <Notice tone="warning" testId="qa-no-report" title={tx('검수 보고서가 없습니다', 'There is no QA report')}>
          {payload.problem === 'unreadable'
            ? tx('보고서 파일을 읽을 수 없습니다. "pnpm qa"를 다시 실행하세요. 결과를 확인할 수 없으므로 모든 기능을 "미실행"으로 표시합니다.', 'The report file could not be read. Run "pnpm qa" again. As nothing can be verified, every feature is shown as "Not run".')
            : tx('"pnpm qa"를 실행하면 결과가 여기에 표시됩니다. 검수 전이므로 모든 기능을 "미실행"으로 표시합니다.', 'Run "pnpm qa" to see results here. Until then every feature is shown as "Not run".')}
        </Notice>
      ) : payload.matchesRunningBuild === false ? (
        <Notice tone="warning" testId="qa-mismatch" title={tx('이 보고서는 지금 실행 중인 버전의 결과가 아닙니다', 'This report was not made for the running version')}>
          {tx('보고서를 만든 뒤 코드가 바뀌었습니다. 현재 버전을 확인하려면 검수를 다시 실행하세요.', 'The code changed after the report was made. Run QA again to verify the current version.')}
        </Notice>
      ) : payload.matchesRunningBuild === null ? (
        <Notice tone="info" testId="qa-unknown-match">
          {tx('실행 중인 서버가 빌드 정보 없이 시작돼(개발 모드) 보고서와 버전이 일치하는지 확인할 수 없습니다.', 'The server runs without build information (development mode), so it cannot be told whether the report matches it.')}
        </Notice>
      ) : null}

      <Board
        cards={[
          {
            id: 'qa-decision',
            title: tx('배포 판정', 'Decision'),
            value: report.gate.ok ? tx('배포 가능', 'Allowed') : tx('배포 차단', 'Blocked'),
            detail: tx(`막는 이유 ${report.gate.blockers.length}건`, `${report.gate.blockers.length} reasons`),
            tone: report.gate.ok ? 'success' : 'danger',
            content: (
              <>
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title={tx('배포 판정', 'Deploy decision')} testId="qa-gate">
          <div className="p-4">
            <p className="mb-3 flex flex-wrap items-center gap-2 text-lg font-bold" data-testid="qa-gate-state" data-ok={String(report.gate.ok)}>
              <Badge tone={report.gate.ok ? 'success' : 'danger'}>{report.gate.ok ? tx('배포 가능', 'Deployment allowed') : tx('배포 차단', 'Deployment blocked')}</Badge>
              {!report.gate.ok ? <span className="text-base font-normal text-muted">{tx(`사유 ${report.gate.blockers.length}건`, `${report.gate.blockers.length} reason(s)`)}</span> : null}
            </p>
            <Facts
              items={[
                { label: tx('검수 시각', 'QA run at'), value: report.generatedAt ? formatDateTime(report.generatedAt, lang) : tx('실행한 적 없음', 'Never'), testId: 'qa-generated-at' },
                { label: tx('검수한 코드 버전', 'Tested code revision'), value: <code className="font-mono">{report.codeVersion || '—'}</code>, testId: 'qa-code-version' },
                { label: tx('실행 중인 버전', 'Running version'), value: <code className="font-mono">{`${payload.running.version} · ${payload.running.gitSha || '—'}`}</code> },
                {
                  label: tx('보고서와 실행 버전 일치', 'Report matches running build'),
                  value: payload.matchesRunningBuild === true ? <Badge tone="success">{tx('일치', 'Yes')}</Badge> : payload.matchesRunningBuild === false ? <Badge tone="warning">{tx('불일치', 'No')}</Badge> : <Badge>{tx('확인 불가', 'Unknown')}</Badge>,
                  testId: 'qa-match',
                },
                { label: tx('자동 테스트', 'Automated tests'), value: tx(`${report.totals.tests}건 중 ${report.totals.passed}건 통과`, `${report.totals.passed} of ${report.totals.tests} passed`), testId: 'qa-totals' },
                { label: tx('실패한 테스트', 'Failed tests'), value: report.totals.failed, testId: 'qa-failed-tests' },
              ]}
            />
          </div>
        </Panel>

        <Panel title={tx('항목별 판정 합계', 'Items by state')} testId="qa-counts">
          <ul className="grid grid-cols-1 gap-2 p-4 sm:grid-cols-2">
            {QA_STATUSES.map((status) => (
              <li key={status} className="flex items-center justify-between gap-3 rounded-skin-sm border border-line px-3 py-2">
                <StatusBadge status={status} />
                <span className="font-display text-xl font-bold tabular-nums" data-testid={`qa-count-${status}`}>
                  {report.counts[status]}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      {report.gate.blockers.length > 0 ? (
        <Panel title={tx('배포 차단 사유', 'Why deployment is blocked')} testId="qa-blockers">
          <ul className="divide-y divide-line">
            {blockers.map((blocker, index) => (
              <li key={`${blocker.reason}-${index}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2" data-testid="qa-blocker" data-reason={blocker.reason}>
                <Badge tone="danger">{GATE_REASON_LABELS[blocker.reason]?.[lang] ?? blocker.reason}</Badge>
                <span className="min-w-0 flex-1 break-words text-sm">{blocker.itemId ? `${blocker.itemId} ${titles.get(blocker.itemId) ?? ''}` : blocker.detail}</span>
              </li>
            ))}
          </ul>
          {report.gate.blockers.length > 8 ? (
            <div className="p-3">
              <Button variant="ghost" onClick={() => setAllBlockers(!allBlockers)} data-testid="qa-blockers-toggle">
                {allBlockers ? tx('접기', 'Show fewer') : tx(`${report.gate.blockers.length}건 모두 보기`, `Show all ${report.gate.blockers.length}`)}
              </Button>
            </div>
          ) : null}
        </Panel>
      ) : null}

      {report.failures.length > 0 ? (
        <Panel title={tx('실패 기록', 'Failure records')} testId="qa-failures">
          <ul className="divide-y divide-line">
            {report.failures.map((failure, index) => (
              <li key={index} className="p-4" data-testid="qa-failure">
                <p className="font-semibold">{failure.title}</p>
                <p className="mt-1 text-sm text-muted">
                  {failure.items.join(', ') || tx('기능 번호 없음', 'no feature id')} · <code className="font-mono">{failure.file}</code> · {formatDateTime(failure.at, lang)} · <code className="font-mono">{failure.codeVersion}</code>
                </p>
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-skin-sm bg-surface-alt p-2 text-xs">{failure.message}</pre>
                <p className="mt-2 text-sm">
                  {tx('재현 방법', 'Reproduce')}: <code className="break-all font-mono text-xs">{failure.reproduce}</code>
                </p>
                {failure.attachments.length > 0 ? (
                  <p className="mt-1 text-sm text-muted">
                    {tx('첨부', 'Attachments')}: {failure.attachments.join(', ')}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

              </>
            ),
          },
          {
            id: 'qa-features',
            title: tx('모듈별 기능', 'Features'),
            value: tx(`통과 ${report.counts.pass}`, `${report.counts.pass} passed`),
            detail: tx(`실패 ${report.counts.fail}`, `${report.counts.fail} failed`),
            tone: report.counts.fail > 0 ? 'danger' : undefined,
            content: (
              <>
      <Panel
        title={tx('모듈별 기능 현황', 'Features by module')}
        testId="qa-modules"
        actions={
          <Segmented<Filter>
            label={tx('표시할 판정', 'Show')}
            value={filter}
            onChange={setFilter}
            testId="qa-filter"
            options={[
              { value: 'all', label: tx('전체', 'All') },
              { value: 'pass', label: tx('통과', 'Passed') },
              { value: 'fail', label: tx('실패', 'Failed') },
              { value: 'not_run', label: tx('미실행', 'Not run') },
            ]}
          />
        }
      >
        <ul className="divide-y divide-line">
          {modules.map((module) => {
            const features = report.items.filter((item) => item.kind === 'feature' && item.module === module.module && (filter === 'all' || item.status === filter));
            const expanded = open === module.module;
            const percent = module.total > 0 ? Math.round((module.counts.pass / module.total) * 100) : 0;
            return (
              <li key={module.module} data-testid={`qa-module-${module.module}`}>
                <button
                  type="button"
                  className="gk-focusable flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-start hover:bg-surface-alt"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : module.module)}
                  data-testid={`qa-module-toggle-${module.module}`}
                >
                  <code className="w-10 shrink-0 font-mono text-sm text-muted">{module.module}</code>
                  <span className="min-w-0 flex-1 basis-48 font-semibold">{module.title[lang]}</span>
                  <span className="text-sm text-muted">{tx(`${module.stage}단계`, `Stage ${module.stage}`)}</span>
                  <span className="flex items-center gap-2 text-sm tabular-nums" data-testid={`qa-module-progress-${module.module}`}>
                    <span className="inline-block h-2 w-24 overflow-hidden rounded-full bg-surface-alt" aria-hidden="true">
                      <span className={cn('block h-full', module.counts.fail > 0 ? 'bg-danger' : 'bg-success')} style={{ width: `${percent}%` }} />
                    </span>
                    {tx(`${module.total}개 중 ${module.counts.pass}개 통과`, `${module.counts.pass} of ${module.total} passed`)}
                  </span>
                  {module.counts.fail > 0 ? <Badge tone="danger">{tx(`실패 ${module.counts.fail}`, `${module.counts.fail} failed`)}</Badge> : null}
                </button>
                {expanded ? (
                  features.length > 0 ? (
                    <div className="border-t border-line bg-surface-alt/40">
                      <ItemList items={features} />
                    </div>
                  ) : (
                    <p className="border-t border-line px-4 py-3 text-sm text-muted">{tx('이 조건에 해당하는 기능이 없습니다.', 'No feature matches this filter.')}</p>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      </Panel>

              </>
            ),
          },
          {
            id: 'qa-use',
            title: tx('사용자 시나리오', 'Scenarios'),
            value: tx(`${byKind('scenario').length}개`, `${byKind('scenario').length}`),
            content: (
              <>
      <Panel title={tx('사용자 시나리오 (작업지시서 19.3)', 'User scenarios (work order §19.3)')} testId="qa-scenarios">
        <ItemList items={byKind('scenario')} />
      </Panel>

              </>
            ),
          },
          {
            id: 'qa-hand',
            title: tx('직접 확인할 것', 'To check by hand'),
            value: tx(`${byKind('external').length + byKind('device').length}개`, `${byKind('external').length + byKind('device').length}`),
            detail: tx('외부 서비스·실기기', 'Services, real devices'),
            content: (
              <>
      <Panel title={tx('외부 서비스 설정이 필요한 항목', 'Items that need an external service')} testId="qa-external">
        <p className="px-4 pt-3 text-sm text-muted">
          {tx('외부 계정이나 계약이 있어야 확인할 수 있는 항목입니다. 준비되기 전에는 완료로 표시하지 않습니다.', 'These can only be verified with an external account or contract and are not shown as complete before that.')}
        </p>
        <ItemList items={byKind('external')} />
      </Panel>

      <Panel title={tx('실기기 검사가 필요한 항목', 'Items that need a real device')} testId="qa-device">
        <p className="px-4 pt-3 text-sm text-muted">
          {tx('사람이 실제 기기로 확인해야 하는 항목입니다. 절차는 docs/DEVICE_TESTS.md 에 있습니다.', 'A person has to check these on real hardware. The procedure is in docs/DEVICE_TESTS.md.')}
        </p>
        <ItemList items={byKind('device')} />
      </Panel>

              </>
            ),
          },
          {
            id: 'qa-runs',
            title: tx('실행 단계', 'Run steps'),
            value: tx(`${report.steps.length}단계`, `${report.steps.length}`),
            content: (
              <>
      {report.steps.length > 0 ? (
        <Panel title={tx('실행 단계', 'Run steps')} testId="qa-steps">
          <ul className="divide-y divide-line">
            {report.steps.map((step) => (
              <li key={step.name} className="flex flex-wrap items-center gap-3 px-4 py-2">
                <span className="min-w-0 flex-1">{step.name}</span>
                <span className="text-sm tabular-nums text-muted">{(step.durationMs / 1000).toFixed(1)}s</span>
                <Badge tone={step.ok ? 'success' : 'danger'}>{step.ok ? tx('성공', 'OK') : tx('실패', 'Failed')}</Badge>
                {step.detail ? <p className="w-full text-sm text-muted">{step.detail}</p> : null}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {report.untagged.length > 0 || report.unknownTags.length > 0 ? (
        <Panel title={tx('기능 번호와 연결되지 않은 테스트', 'Tests not linked to a feature')} testId="qa-untagged">
          <p className="p-4 text-sm text-muted">
            {tx(`${report.untagged.length}건의 테스트가 기능 번호 없이 실행됐습니다.`, `${report.untagged.length} test(s) ran without a feature id.`)}
            {report.unknownTags.length > 0 ? ` ${tx('등록부에 없는 번호', 'Unknown ids')}: ${report.unknownTags.join(', ')}` : ''}
          </p>
        </Panel>
      ) : null}
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
