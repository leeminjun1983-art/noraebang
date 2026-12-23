'use client';

import { useState } from 'react';
import { SETTING_KEYS, SETTINGS } from '@gk/settings';
import { Button, Notice } from '@gk/ui';
import { SectionHeader } from '@/components/Loadable';
import { Board } from '@/components/Board';
import { SettingCard } from '@/components/SettingCard';
import { adminApi } from '@/lib/api';
import { useTx } from '@/lib/tx';

/**
 * Every registered setting as validated JSON, plus "restore everything".
 * This is the safety net of §17: whatever was changed, the operator can always get back to a
 * working configuration from here.
 */
export function AllSettingsSection() {
  const tx = useTx();
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [generation, setGeneration] = useState(0);

  const resetAll = async () => {
    setConfirm(false);
    try {
      await adminApi('/settings/reset-all', { method: 'POST', body: { confirm: 'RESET' } });
      setMessage({ tone: 'success', text: tx('모든 설정을 기본값으로 복원했습니다.', 'All settings were restored to their defaults.') });
      setGeneration((value) => value + 1);
    } catch (cause) {
      setMessage({ tone: 'danger', text: cause instanceof Error ? cause.message : String(cause) });
    }
  };

  return (
    <div>
      <SectionHeader
        title={tx('전체 설정 (고급)', 'All settings (advanced)')}
        description={tx(
          '등록된 모든 설정을 JSON으로 직접 편집합니다. 저장할 때 서버가 검증하며, 잘못된 값은 저장되지 않습니다.',
          'Edit every registered setting directly as JSON. The server validates on save; invalid values are never stored.',
        )}
        actions={
          <Button icon="restart" variant="danger" onClick={() => setConfirm(true)} data-testid="settings-reset-all">
            {tx('전체 기본값 복원', 'Restore all defaults')}
          </Button>
        }
      />
      {confirm ? (
        <Notice
          tone="warning"
          className="mb-4"
          title={tx('모든 설정을 기본값으로 되돌릴까요? 변경 이력에는 남습니다.', 'Restore every setting to its default? The change is kept in the history.')}
          action={
            <>
              <Button variant="danger" onClick={() => void resetAll()} data-testid="settings-reset-all-confirm">
                {tx('전체 복원', 'Restore all')}
              </Button>
              <Button onClick={() => setConfirm(false)}>{tx('취소', 'Cancel')}</Button>
            </>
          }
        />
      ) : null}
      {message ? (
        <Notice tone={message.tone} className="mb-4" testId="settings-reset-all-result">
          {message.text}
        </Notice>
      ) : null}
      <div className="flex flex-col gap-4" key={generation}>
        <Board cards={SETTING_KEYS.map((key) => ({ id: key, title: key, value: <span className="text-base">{tx(SETTINGS[key].titleKo, SETTINGS[key].title)}</span>, content: <SettingCard settingKey={key} /> }))} />
      </div>
    </div>
  );
}
