'use client';

import { Badge, Button, Panel } from '@gk/ui';
import { Facts, Loadable, SectionHeader, useAdminData } from '@/components/Loadable';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';
import { ReviewToday, type ReviewPayload } from './Review';

interface StatusPayload {
  build: { version: string; gitSha: string; buildTime: string };
  environment: string;
  node: string;
  uptimeSec: number;
  memoryMb: { rss: number; heapUsed: number };
  database: { kind: string; ok: boolean };
  errors: { lastHour: number; last24h: number; total: number };
}

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${d > 0 ? `${d}d ` : ''}${h}h ${m}m`;
}

/** §17 서비스 상태 + 배포 버전. */
export function OverviewSection() {
  const tx = useTx();
  const { lang } = useAdminLang();
  const state = useAdminData<StatusPayload>('/status');
  // What the review engine has waiting today — shown first, so the operator sees it on arrival.
  const review = useAdminData<ReviewPayload>('/review');
  return (
    <div>
      <SectionHeader
        title={tx('서비스 상태', 'Service status')}
        description={tx('서버, 데이터베이스, 배포 버전의 현재 상태입니다.', 'Current state of the server, database and deployed version.')}
        actions={
          <Button icon="restart" onClick={() => void state.reload()} data-testid="status-reload">
            {tx('새로고침', 'Refresh')}
          </Button>
        }
      />
      {review.data ? (
        <div className="mb-4">
          <ReviewToday data={review.data} />
        </div>
      ) : null}
      <Loadable state={state}>
        {(status) => (
          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title={tx('서버', 'Server')} testId="status-server">
              <div className="p-4">
                <Facts
                  items={[
                    { label: tx('상태', 'State'), value: <Badge tone="success">{tx('정상 동작', 'Running')}</Badge> },
                    { label: tx('실행 환경', 'Environment'), value: status.environment },
                    { label: tx('가동 시간', 'Uptime'), value: formatUptime(status.uptimeSec) },
                    { label: 'Node.js', value: status.node },
                    { label: tx('메모리 (RSS)', 'Memory (RSS)'), value: `${status.memoryMb.rss} MB` },
                    {
                      label: tx('데이터베이스', 'Database'),
                      value: (
                        <span className="inline-flex items-center gap-2">
                          {status.database.kind === 'pg' ? 'PostgreSQL' : tx('내장 DB (PGlite)', 'Embedded (PGlite)')}
                          <Badge tone={status.database.ok ? 'success' : 'danger'}>{status.database.ok ? tx('연결됨', 'Connected') : tx('오류', 'Error')}</Badge>
                        </span>
                      ),
                      testId: 'status-database',
                    },
                  ]}
                />
              </div>
            </Panel>
            <Panel title={tx('배포 버전', 'Deployed version')} testId="status-version">
              <div className="p-4">
                <Facts
                  items={[
                    { label: tx('버전', 'Version'), value: status.build.version, testId: 'status-build-version' },
                    { label: tx('코드 버전 (git)', 'Code revision (git)'), value: <code className="font-mono">{status.build.gitSha || '—'}</code> },
                    { label: tx('빌드 시각', 'Built at'), value: status.build.buildTime ? formatDateTime(status.build.buildTime, lang) : '—' },
                  ]}
                />
              </div>
            </Panel>
            <Panel title={tx('오류 요약', 'Errors')} testId="status-errors">
              <div className="p-4">
                <Facts
                  items={[
                    { label: tx('최근 1시간', 'Last hour'), value: status.errors.lastHour },
                    { label: tx('최근 24시간', 'Last 24 hours'), value: status.errors.last24h },
                    { label: tx('보관 중인 기록', 'Stored records'), value: status.errors.total },
                  ]}
                />
              </div>
            </Panel>
          </div>
        )}
      </Loadable>
    </div>
  );
}
