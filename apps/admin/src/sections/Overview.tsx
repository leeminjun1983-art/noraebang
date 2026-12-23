'use client';

import { Badge, Button, Notice, Panel, Spinner } from '@gk/ui';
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
          <Button icon="restart" onClick={() => void Promise.all([state.reload(), review.reload()])} data-testid="status-reload">
            {tx('새로고침', 'Refresh')}
          </Button>
        }
      />
      <div className="mb-4" data-testid="overview-review">
        {review.data ? (
          review.data.channels.length > 0 ? (
            <ReviewToday data={review.data} />
          ) : (
            <Notice
              tone="info"
              quiet
              title={tx('검수할 채널이 아직 없습니다', 'No channels to review yet')}
              testId="overview-review-none"
              action={
                <a className="gk-focusable inline-flex min-h-11 items-center gap-2 rounded-skin-md border border-line bg-surface-alt px-4 font-semibold text-fg hover:border-primary-text" href="#/review" data-testid="overview-review-go">
                  {tx('노래방영상검수에서 채널 등록', 'Register a channel in Karaoke video review')}
                </a>
              }
            >
              {tx('노래방 채널을 등록하면 새 영상을 매일 가져오고, 오늘의 검수 현황이 여기에 나옵니다.', 'Register a noraebang channel: its new uploads are read every day and today’s review state appears here.')}
            </Notice>
          )
        ) : review.error ? (
          <Notice
            tone="warning"
            title={tx('검수 현황을 불러오지 못했습니다', 'Could not load the review state')}
            testId="overview-review-error"
            action={
              <Button onClick={() => void review.reload()} data-testid="overview-review-retry">
                {tx('다시 시도', 'Try again')}
              </Button>
            }
          >
            {review.error}
          </Notice>
        ) : (
          <Spinner label={tx('검수 현황을 불러오는 중…', 'Loading the review state…')} />
        )}
      </div>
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
