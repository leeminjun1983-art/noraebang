'use client';

import { Segmented } from '@gk/ui';
import { MIC_HOLDS } from '@gk/user-prefs';
import { useT } from '@/i18n/I18nProvider';
import { usePrefs } from '@/state/prefs';

/** D-253 — how the phone is held while singing: at the mouth like an ordinary call, or like a speakerphone. */
export function MicHold({ disabled = false, testId }: { disabled?: boolean; testId: string }) {
  const t = useT();
  const hold = usePrefs((store) => store.prefs.mic.hold);
  const updateMic = usePrefs((store) => store.updateMic);
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <p className="font-semibold">{t('mic.hold')}</p>
      <Segmented label={t('mic.hold')} value={hold} options={MIC_HOLDS.map((value) => ({ value, label: t(`mic.hold.${value}`) }))} onChange={(next) => updateMic({ hold: next })} testId={testId} />
      <p className="text-sm text-muted">{t(`mic.hold.${hold}.hint`)}</p>
    </fieldset>
  );
}
