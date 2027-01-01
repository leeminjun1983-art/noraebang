'use client';

import { useEffect, useState } from 'react';
import { LOCALES, isLocaleCode } from '@gk/i18n';
import { Button, Dialog, Icon, Notice, SelectField, TextField, toast } from '@gk/ui';
import { SONG_VERSIONS, type SongVersion } from '@gk/shared-types';
import { DEFAULT_PREFS, NICKNAME_MAX, cleanNickname } from '@gk/user-prefs';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { useConfig, useFeature } from '@/state/config';
import { MicSound } from '@/features/mic/MicSound';
import { usePrefs } from '@/state/prefs';
import { useRoom } from '@/state/room';
import { AUTO_COUNTRY, useCountryOptions } from './country-options';
import { switchLocale } from './LanguageDialog';
import { SkinPicker } from './SkinDialog';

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
  const updateDance = usePrefs((state) => state.updateDance);
  const danceOn = useFeature('danceCoach');
  const carOn = useFeature('carMode');
  // A screen plays the microphones of phones; how they sound is set on each phone.
  const micOn = useFeature('microphone');
  const isScreen = useRoom((state) => state.me?.device === 'screen');
  const danceChanged = (Object.keys(DEFAULT_PREFS.dance) as Array<keyof typeof DEFAULT_PREFS.dance>).some((key) => prefs.dance[key] !== DEFAULT_PREFS.dance[key]);
  const version = useConfig((state) => state.config.version);
  const status = useConfig((state) => state.status);
  const [nickname, setNickname] = useState(prefs.nickname);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (open) {
      setNickname(prefs.nickname);
      setConfirmReset(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-sync only when the dialog opens
  }, [open]);

  const countryOptions = useCountryOptions();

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
          value={prefs.country ?? AUTO_COUNTRY}
          data-testid="settings-country"
          onChange={(event) => update({ country: event.target.value === AUTO_COUNTRY ? null : event.target.value })}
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

      <Section title={t('settings.preferredVersion')}>
        <SelectField
          label={t('settings.preferredVersion')}
          hint={t('settings.preferredVersionHint')}
          value={prefs.preferredVersion}
          data-testid="settings-preferred-version"
          onChange={(event) => {
            const next = event.target.value as SongVersion;
            if (SONG_VERSIONS.includes(next)) update({ preferredVersion: next });
          }}
          options={SONG_VERSIONS.map((version) => ({ value: version, label: t.raw(`search.version.${version}`) }))}
        />
      </Section>

      {micOn && !isScreen ? (
        <Section title={t('mic.sound.title')}>
          <MicSound />
        </Section>
      ) : null}

      {carOn ? (
        <Section title={t('car.title')}>
          <p className="text-sm text-muted">{t('car.intro')}</p>
          <div>
            <a href={`/${locale}/car/`} className="gk-focusable inline-flex min-h-11 items-center gap-2 rounded-skin-pill border border-line bg-surface-alt px-4 font-semibold text-fg hover:border-primary-text" data-testid="settings-car-open">
              <Icon name="car" />
              {t('car.open')}
            </a>
          </div>
        </Section>
      ) : null}

      {danceOn ? (
        <Section title={t('dance.title')}>
          <p className="text-sm text-muted">{t('settings.danceHint')}</p>
          <div>
            {/* Work order §15: the chosen character is kept until it is reset here. */}
            <Button
              icon="restart"
              disabled={!danceChanged}
              data-testid="settings-dance-reset"
              onClick={() => {
                updateDance({ ...DEFAULT_PREFS.dance });
                toast.show(t('settings.danceResetDone'), { tone: 'success' });
              }}
            >
              {t('settings.danceReset')}
            </Button>
          </div>
        </Section>
      ) : null}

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

      {/* What is kept where, and the terms that apply to the YouTube search and player (YouTube API Services). */}
      <Section title={t('settings.termsTitle')}>
        <p className="text-sm text-muted" data-testid="settings-about-server">
          {t('settings.aboutServer')}
        </p>
        <p className="text-sm text-muted">{t('settings.aboutYoutube')}</p>
        <p className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <a className="gk-focusable inline-flex min-h-11 items-center text-primary-text underline" href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer" data-testid="settings-youtube-terms">
            {t('settings.youtubeTerms')}
          </a>
          <a className="gk-focusable inline-flex min-h-11 items-center text-primary-text underline" href="https://policies.google.com/privacy" target="_blank" rel="noreferrer" data-testid="settings-google-privacy">
            {t('settings.googlePrivacy')}
          </a>
        </p>
      </Section>
    </Dialog>
  );
}
