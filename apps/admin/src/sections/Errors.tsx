'use client';

import { useState } from 'react';
import { Badge, Button, EmptyState, Notice, Panel, Segmented } from '@gk/ui';
import { LIST_BOX } from '@/components/Board';
import { Facts, Loadable, SectionHeader, useAdminData } from '@/components/Loadable';
import { adminApi } from '@/lib/api';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';

interface ErrorEntry {
  id: number;
  at: string;
  source: 'server' | 'client';
  level: 'error' | 'warn';
  module: string;
  code: string;
  message: string;
  context: unknown;
  version: string;
}

interface ErrorsPayload {
  entries: ErrorEntry[];
  stats: { lastHour: number; last24h: number; total: number };
}

type SourceFilter = 'all' | 'server' | 'client';

/** §17 오류 로그 (M18). 브라우저와 서버에서 발생한 오류를 함께 보여준다. */
export function ErrorsSection() {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [source, setSource] = useState<SourceFilter>('all');
  const [confirmClear, setConfirmClear] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const state = useAdminData<ErrorsPayload>(`/errors?limit=200${source === 'all' ? '' : `&source=${source}`}`);

  const clear = async () => {
    setConfirmClear(false);
    setActionError(null);
    try {
      await adminApi('/errors', { method: 'DELETE' });
      await state.reload();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <div>
      <SectionHeader
        title={tx('오류 기록', 'Error log')}
        description={tx(
          '사용자 브라우저와 서버에서 발생한 오류입니다. 닉네임·검색어·토큰 같은 개인 정보는 수집하지 않습니다.',
          'Errors from users’ browsers and from the server. Personal data such as nicknames, search text or tokens is not collected.',
        )}
        actions={
          <>
            <Button icon="restart" onClick={() => void state.reload()} data-testid="errors-reload">
              {tx('새로고침', 'Refresh')}
            </Button>
            <Button icon="trash" variant="danger" onClick={() => setConfirmClear(true)} data-testid="errors-clear">
              {tx('모두 삭제', 'Clear all')}
            </Button>
          </>
        }
      />
      {confirmClear ? (
        <Notice
          tone="warning"
          className="mb-4"
          title={tx('오류 기록을 모두 삭제할까요? 되돌릴 수 없습니다.', 'Delete every error record? This cannot be undone.')}
          action={
            <>
              <Button variant="danger" onClick={() => void clear()} data-testid="errors-clear-confirm">
                {tx('삭제', 'Delete')}
              </Button>
              <Button onClick={() => setConfirmClear(false)}>{tx('취소', 'Cancel')}</Button>
            </>
          }
        />
      ) : null}
      {actionError ? (
        <Notice tone="danger" className="mb-4">
          {actionError}
        </Notice>
      ) : null}
      <div className="mb-4">
        <Segmented<SourceFilter>
          label={tx('발생 위치', 'Source')}
          value={source}
          onChange={setSource}
          testId="errors-source"
          options={[
            { value: 'all', label: tx('전체', 'All') },
            { value: 'client', label: tx('브라우저', 'Browser') },
            { value: 'server', label: tx('서버', 'Server') },
          ]}
        />
      </div>
      <Loadable state={state}>
        {({ entries, stats }) => (
          <div className="flex flex-col gap-4">
            <Panel>
              <div className="p-4">
                <Facts
                  items={[
                    { label: tx('최근 1시간', 'Last hour'), value: stats.lastHour, testId: 'errors-last-hour' },
                    { label: tx('최근 24시간', 'Last 24 hours'), value: stats.last24h },
                    { label: tx('보관 중인 기록', 'Stored records'), value: stats.total, testId: 'errors-total' },
                  ]}
                />
              </div>
            </Panel>
            {entries.length === 0 ? (
              <EmptyState icon="check" title={tx('기록된 오류가 없습니다', 'No errors recorded')} testId="errors-empty" />
            ) : (
              <Panel testId="errors-list">
                <ul className={`divide-y divide-line ${LIST_BOX}`}>
                  {entries.map((entry) => (
                    <li key={entry.id} className="p-3" data-testid="error-entry">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={entry.level === 'error' ? 'danger' : 'warning'}>{entry.level === 'error' ? tx('오류', 'Error') : tx('경고', 'Warning')}</Badge>
                        <Badge>{entry.source === 'client' ? tx('브라우저', 'Browser') : tx('서버', 'Server')}</Badge>
                        {entry.module ? <Badge tone="primary">{entry.module}</Badge> : null}
                        {entry.code ? <code className="font-mono text-xs">{entry.code}</code> : null}
                        <span className="ms-auto text-sm text-muted">
                          {formatDateTime(entry.at, lang)} · v{entry.version}
                        </span>
                      </div>
                      <p className="mt-1 break-words font-mono text-sm">{entry.message}</p>
                      {entry.context ? (
                        <details className="mt-1">
                          <summary className="gk-focusable cursor-pointer rounded text-sm text-primary-text">{tx('상세 정보', 'Details')}</summary>
                          <pre className="mt-2 max-h-64 overflow-auto rounded-skin-sm bg-surface-alt p-2 text-xs">{JSON.stringify(entry.context, null, 2)}</pre>
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
          </div>
        )}
      </Loadable>
    </div>
  );
}
