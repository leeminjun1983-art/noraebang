'use client';

import { useEffect, useState, type ReactNode } from 'react';
import type { SettingKey, SettingValue } from '@gk/settings';
import { Badge, Button, Notice, Panel, Spinner } from '@gk/ui';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';
import { useSetting, type SettingEditor } from '@/lib/useSetting';

export interface SettingCardProps<K extends SettingKey> {
  settingKey: K;
  /** Friendly form for the setting. Without it only the JSON editor is shown. */
  children?: (editor: SettingEditor<K> & { draft: SettingValue<K> }) => ReactNode;
  /** Optional heading override (defaults to the setting's registered title). */
  title?: string;
  description?: string;
}

/**
 * One operator setting: form, validation messages, save / discard / restore-default.
 * Every setting can also be edited as JSON ("advanced"), so nothing is ever unreachable.
 * Saving is validated on the server; a rejected value changes nothing (work order §17).
 */
export function SettingCard<K extends SettingKey>({ settingKey, children, title, description }: SettingCardProps<K>) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const editor = useSetting(settingKey);
  const { meta, draft, dirty, loading, saving, issues, error, savedAt } = editor;
  const [advanced, setAdvanced] = useState(!children);
  const [json, setJson] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  // Keep the JSON text in step with the form unless the operator is typing invalid JSON.
  useEffect(() => {
    if (draft !== null && jsonError === null) setJson(JSON.stringify(draft, null, 2));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jsonError intentionally not a trigger
  }, [draft]);

  useEffect(() => {
    if (!savedAt) return;
    setJustSaved(true);
    const timer = setTimeout(() => setJustSaved(false), 4000);
    return () => clearTimeout(timer);
  }, [savedAt]);

  const heading = title ?? (meta ? (lang === 'ko' ? meta.titleKo : meta.title) : settingKey);

  return (
    <Panel
      testId={`setting-${settingKey}`}
      title={heading}
      actions={
        <>
          {meta?.usingDefault ? <Badge>{tx('기본값 사용 중', 'Using defaults')}</Badge> : <Badge tone="primary">{tx('사용자 지정', 'Customised')}</Badge>}
          {dirty ? <Badge tone="warning">{tx('저장 안 됨', 'Unsaved')}</Badge> : null}
        </>
      }
    >
      <div className="flex flex-col gap-4 p-4">
        <p className="text-sm text-muted">
          {description ?? (meta ? (lang === 'ko' ? meta.descriptionKo : meta.description) : '')} <code className="rounded bg-surface-alt px-1.5 py-0.5 font-mono text-xs">{settingKey}</code>
        </p>

        {loading && !meta ? <Spinner label={tx('불러오는 중…', 'Loading…')} /> : null}

        {meta && meta.storedIssues.length > 0 ? (
          <Notice tone="warning" title={tx('저장된 값에 문제가 있어 기본값으로 동작 중입니다', 'The stored value is invalid, so the defaults are in effect')} testId={`setting-${settingKey}-stored-issues`}>
            <ul className="list-disc ps-5">
              {meta.storedIssues.map((issue, index) => (
                <li key={index}>
                  <code className="font-mono">{issue.path || '(root)'}</code>: {issue.message}
                </li>
              ))}
            </ul>
          </Notice>
        ) : null}

        {draft !== null && meta ? (
          <>
            {children && !advanced ? children({ ...editor, draft }) : null}

            {advanced ? (
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`json-${settingKey}`} className="text-sm font-medium text-muted">
                  JSON
                </label>
                <textarea
                  id={`json-${settingKey}`}
                  data-testid={`setting-${settingKey}-json`}
                  spellCheck={false}
                  value={json}
                  rows={Math.min(24, Math.max(6, json.split('\n').length + 1))}
                  onChange={(event) => {
                    const text = event.target.value;
                    setJson(text);
                    try {
                      editor.setDraft(JSON.parse(text) as SettingValue<K>);
                      setJsonError(null);
                    } catch (cause) {
                      setJsonError(cause instanceof Error ? cause.message : String(cause));
                    }
                  }}
                  className="gk-focusable w-full rounded-skin-md border border-line bg-surface-alt p-3 font-mono text-sm"
                />
                {jsonError ? (
                  <p role="alert" className="text-sm text-danger">
                    {tx('JSON 형식 오류', 'Invalid JSON')}: {jsonError}
                  </p>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}

        {issues.length > 0 ? (
          <Notice tone="danger" title={tx('저장하지 못했습니다 — 변경된 내용이 없습니다', 'Not saved — nothing was changed')} testId={`setting-${settingKey}-issues`}>
            <ul className="list-disc ps-5">
              {issues.map((issue, index) => (
                <li key={index}>
                  <code className="font-mono">{issue.path || '(root)'}</code>: {issue.message}
                </li>
              ))}
            </ul>
          </Notice>
        ) : error ? (
          <Notice tone="danger" testId={`setting-${settingKey}-error`}>
            {error}
          </Notice>
        ) : null}

        {justSaved && !dirty ? (
          <Notice tone="success" testId={`setting-${settingKey}-saved`}>
            {tx('저장했습니다. 변경 이력에 기록되었습니다.', 'Saved. The change was recorded in the history.')}
          </Notice>
        ) : null}

        {confirmRestore ? (
          <Notice
            tone="warning"
            title={tx('이 설정을 기본값으로 되돌릴까요?', 'Restore this setting to its defaults?')}
            action={
              <>
                <Button
                  variant="danger"
                  data-testid={`setting-${settingKey}-restore-confirm`}
                  onClick={async () => {
                    setConfirmRestore(false);
                    setJsonError(null);
                    await editor.restoreDefault();
                  }}
                >
                  {tx('기본값 복원', 'Restore defaults')}
                </Button>
                <Button onClick={() => setConfirmRestore(false)}>{tx('취소', 'Cancel')}</Button>
              </>
            }
          />
        ) : null}

        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <Button variant="primary" icon="check" disabled={!dirty || saving || jsonError !== null} data-testid={`setting-${settingKey}-save`} onClick={() => void editor.save()}>
            {saving ? tx('저장 중…', 'Saving…') : tx('저장', 'Save')}
          </Button>
          <Button
            disabled={!dirty || saving}
            data-testid={`setting-${settingKey}-discard`}
            onClick={() => {
              setJsonError(null);
              editor.discard();
            }}
          >
            {tx('되돌리기', 'Discard changes')}
          </Button>
          <Button icon="restart" disabled={saving || !meta || meta.usingDefault} data-testid={`setting-${settingKey}-restore`} onClick={() => setConfirmRestore(true)}>
            {tx('기본값 복원', 'Restore defaults')}
          </Button>
          {children ? (
            <Button variant="ghost" pressed={advanced} data-testid={`setting-${settingKey}-advanced`} onClick={() => setAdvanced((value) => !value)} className="ms-auto">
              {tx('고급 (JSON)', 'Advanced (JSON)')}
            </Button>
          ) : null}
        </div>

        {meta?.updatedAt ? (
          <p className="text-xs text-muted">
            {tx('마지막 변경', 'Last change')}: {formatDateTime(meta.updatedAt, lang)} · {meta.updatedBy ?? '—'}
          </p>
        ) : null}
      </div>
    </Panel>
  );
}
