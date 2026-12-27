'use client';

import { Button, EmptyState, Panel } from '@gk/ui';
import { LIST_BOX } from '@/components/Board';
import { Loadable, SectionHeader, useAdminData } from '@/components/Loadable';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';

interface AuditEntry {
  id: number;
  at: string;
  actor: string;
  action: string;
  target: string;
  before: unknown;
  after: unknown;
  note: string;
}

const ACTION_LABELS: Record<string, [string, string]> = {
  'setting.update': ['설정 변경', 'Setting changed'],
  'setting.reset': ['기본값 복원', 'Restored to defaults'],
  'setting.reset_all': ['전체 기본값 복원', 'All settings restored'],
  'admin.login': ['관리자 로그인', 'Admin login'],
  'admin.login_failed': ['로그인 실패', 'Failed login'],
  'factory.start': ['공장 작업 시작', 'Factory work started'],
  'factory.end': ['공장 작업 끝남', 'Factory work ended'],
  'errors.clear': ['오류 기록 삭제', 'Error log cleared'],
  'search.cache_clear': ['검색 결과 저장분 삭제', 'Search cache cleared'],
  'lyrics.create': ['가사 등록', 'Lyrics registered'],
  'lyrics.update': ['가사 수정', 'Lyrics changed'],
  'lyrics.delete': ['가사 삭제', 'Lyrics removed'],
  'lyrics.bind': ['가사를 영상에 연결', 'Lyrics linked to a video'],
  'lyrics.unbind': ['가사와 영상 연결 해제', 'Lyrics unlinked from a video'],
  'dance.create': ['안무 등록', 'Choreography registered'],
  'dance.update': ['안무 수정', 'Choreography changed'],
  'dance.delete': ['안무 삭제', 'Choreography removed'],
  'dance.block': ['영상의 댄스 코치 끄기', 'Dance Coach switched off for a video'],
  'dance.unblock': ['영상의 댄스 코치 다시 켜기', 'Dance Coach switched back on for a video'],
  'pronunciation.override': ['발음 교정 저장', 'Pronunciation correction saved'],
  'pronunciation.override_delete': ['발음 교정 삭제', 'Pronunciation correction removed'],
  'pronunciation.cache_clear': ['발음 변환 저장분 삭제', 'Pronunciation cache cleared'],
  'rooms.end': ['룸 종료 (운영자)', 'Room ended by the operator'],
};

/** §17 관리자 설정 변경 이력. */
export function AuditSection() {
  const tx = useTx();
  const { lang } = useAdminLang();
  const state = useAdminData<{ entries: AuditEntry[] }>('/audit?limit=200');
  return (
    <div>
      <SectionHeader
        title={tx('변경 이력', 'Change history')}
        description={tx('관리자 설정 변경과 로그인 기록입니다. 변경 전·후 값을 확인할 수 있습니다.', 'Admin setting changes and logins, with the values before and after each change.')}
        actions={
          <Button icon="restart" onClick={() => void state.reload()}>
            {tx('새로고침', 'Refresh')}
          </Button>
        }
      />
      <Loadable state={state}>
        {({ entries }) =>
          entries.length === 0 ? (
            <EmptyState icon="history" title={tx('아직 기록이 없습니다', 'No records yet')} testId="audit-empty" />
          ) : (
            <Panel testId="audit-list">
              <ul className={`divide-y divide-line ${LIST_BOX}`}>
                {entries.map((entry) => {
                  const label = ACTION_LABELS[entry.action];
                  const hasValues = entry.before !== null || entry.after !== null;
                  return (
                    <li key={entry.id} className="p-3" data-testid="audit-entry" data-action={entry.action} data-target={entry.target}>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                        <p className="font-semibold">
                          {label ? tx(label[0], label[1]) : entry.action}
                          {entry.target ? <code className="ms-2 rounded bg-surface-alt px-1.5 py-0.5 font-mono text-xs">{entry.target}</code> : null}
                        </p>
                        <p className="text-sm text-muted">
                          {formatDateTime(entry.at, lang)} · {entry.actor}
                        </p>
                      </div>
                      {entry.note ? <p className="text-sm text-muted">{entry.note}</p> : null}
                      {hasValues ? (
                        <details className="mt-1">
                          <summary className="gk-focusable cursor-pointer rounded text-sm text-primary-text">{tx('변경 전·후 값 보기', 'Show before / after')}</summary>
                          <div className="mt-2 grid gap-2 md:grid-cols-2">
                            <pre className="max-h-64 overflow-auto rounded-skin-sm bg-surface-alt p-2 text-xs">
                              <span className="text-muted">{tx('이전', 'Before')}</span>
                              {'\n'}
                              {JSON.stringify(entry.before, null, 2)}
                            </pre>
                            <pre className="max-h-64 overflow-auto rounded-skin-sm bg-surface-alt p-2 text-xs">
                              <span className="text-muted">{tx('이후', 'After')}</span>
                              {'\n'}
                              {JSON.stringify(entry.after, null, 2)}
                            </pre>
                          </div>
                        </details>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )
        }
      </Loadable>
    </div>
  );
}
