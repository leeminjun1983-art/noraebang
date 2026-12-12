'use client';

import { useEffect, useMemo, useState } from 'react';
import { LOCALES, SELECTABLE_COUNTRIES, countryDisplayName, isLocaleCode } from '@gk/i18n';
import { Button, Dialog, Notice, SelectField, TextField, toast } from '@gk/ui';
import { NICKNAME_MAX, cleanNickname } from '@gk/user-prefs';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { useConfig, useSearchCountry } from '@/state/config';
import { usePrefs } from '@/state/prefs';
import { switchLocale } from './LanguageDialog';
import { SkinPicker } from './SkinDialog';

const AUTO = '';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-b border-line py-4 first:pt-0 last:border-b-0 last:pb-0">
      <h3 className="font-display text-base font-bold">{title}</h3>
      {children}
    </section>
  );
}

/**
 * M17 user settings. Everything is stored in this browser only (no account).
 * Feature modules add their own sections through `extra` (e.g. clearing favorites / history).
 */
export function SettingsDialog({ open, onClose, extra }: { open: boolean; onClose: () => void; extra?: React.ReactNode }) {
  const t = useT();
  const locale = useLocale();
  const prefs = usePrefs((state) => state.prefs);
  const update = usePrefs((state) => state.update);
  const reset = usePrefs((state) => state.reset);
  const version = useConfig((state) => state.config.version);
  const status = useConfig((state) => state.status);
  const { estimate } = useSearchCountry(locale);
  const [nickname, setNickname] = useState(prefs.nickname);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (open) {
      setNickname(prefs.nickname);
      setConfirmReset(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-sync only when the dialog opens
  }, [open]);

  const countryOptions = useMemo(() => {
    const collator = new Intl.Collator(locale);
    const list = SELECTABLE_COUNTRIES.map((code) => ({ value: code, label: countryDisplayName(code, locale) })).sort((a, b) => collator.compare(a.label, b.label));
    const auto = estimate ? `${t('common.auto')} — ${t('settings.countryAuto', { country: countryDisplayName(estimate, locale) })}` : t('common.auto');
    return [{ value: AUTO, label: auto }, ...list];
  }, [locale, estimate, t]);

  const saveNickname = () => {
    const clean = cleanNickname(nickname);
    setNickname(clean);
    if (clean !== prefs.nickname) update({ nickname: clean });
  };

  return (
    <Dialog open={open} onClose={onClose} title={t('settings.title')} closeLabel={t('common.close')} variant="sheet" size="lg" testId="settings-dialog">
      {status === 'unreachable' ? (
        <Notice tone="warning" className="mb-4" testId="server-unreachable">
          {t('settings.serverUnreachable')}
        </Notice>
      ) : null}

      <Section title={t('settings.language')}>
        <SelectField
          label={t('settings.language')}
          hint={t('settings.languageAuto')}
          value={locale}
          data-testid="settings-language"
          onChange={(event) => {
            const next = event.target.value;
            if (isLocaleCode(next)) switchLocale(next, locale);
          }}
          options={LOCALES.map((item) => ({ value: item.code, label: item.name }))}
        />
        <SelectField
          label={t('settings.country')}
          hint={t('settings.countryHint')}
          value={prefs.country ?? AUTO}
          data-testid="settings-country"
          onChange={(event) => update({ country: event.target.value === AUTO ? null : event.target.value })}
          options={countryOptions}
        />
      </Section>

      <Section title={t('settings.skin')}>
        <SkinPicker />
      </Section>

      <Section title={t('settings.nickname')}>
        <TextField
          label={t('settings.nickname')}
          hint={t('settings.nicknameHint')}
          value={nickname}
          maxLength={NICKNAME_MAX}
          autoComplete="nickname"
          placeholder={t('settings.nicknameDefault')}
          data-testid="settings-nickname"
          onChange={(event) => setNickname(event.target.value)}
          onBlur={saveNickname}
          onKeyDown={(event) => {
            if (event.key === 'Enter') saveNickname();
          }}
        />
      </Section>

      <Section title={t('settings.data')}>
        <p className="text-sm text-muted">{t('settings.privacy')}</p>
        <div className="flex flex-wrap gap-2">
          {extra}
          {confirmReset ? (
            <Notice
              tone="warning"
              className="w-full"
              title={t('settings.resetConfirm')}
              testId="settings-reset-confirm"
              action={
                <>
                  <Button
                    variant="danger"
                    data-testid="settings-reset-yes"
                    onClick={() => {
                      reset();
                      setNickname('');
                      setConfirmReset(false);
                      toast.show(t('settings.resetDone'), { tone: 'success' });
                    }}
                  >
                    {t('common.reset')}
                  </Button>
                  <Button onClick={() => setConfirmReset(false)}>{t('common.cancel')}</Button>
                </>
              }
            />
          ) : (
            <Button icon="restart" data-testid="settings-reset" onClick={() => setConfirmReset(true)}>
              {t('settings.reset')}
            </Button>
          )}
        </div>
      </Section>

      <Section title={t('settings.about')}>
        <p className="text-sm text-muted">{t('settings.youtubeNotice')}</p>
        <p className="text-sm text-muted" data-testid="app-version">
          {t('settings.version', { version })}
        </p>
      </Section>
    </Dialog>
  );
}
