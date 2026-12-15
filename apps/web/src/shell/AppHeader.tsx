'use client';

import './shell.css';
import { useState, type ReactNode } from 'react';
import { getLocaleInfo } from '@gk/i18n';
import { Button, cn } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { LanguageDialog } from './LanguageDialog';
import { SettingsDialog } from './SettingsDialog';
import { SkinDialog } from './SkinDialog';

/** Simple original mark: a microphone inside a rounded square, drawn with skin colors. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true" className={className}>
      <rect x="1" y="1" width="38" height="38" rx="11" fill="rgb(var(--gk-color-primary))" />
      <g fill="none" stroke="rgb(var(--gk-color-on-primary))" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="16" y="8" width="8" height="14" rx="4" />
        <path d="M11.500 19a8.500 8.500 0 0 0 17 0M20 27.500V32M15.500 32h9" />
      </g>
    </svg>
  );
}

export interface AppHeaderProps {
  /** Usually the search box (work order §3.1: logo, search box, language, skin, settings). */
  center?: ReactNode;
  /** Extra actions placed before the language button (e.g. room status). */
  actions?: ReactNode;
  /** Extra sections for the settings dialog, provided by feature modules. */
  settingsExtra?: ReactNode;
  /** Where the logo links to; defaults to the localized start screen. */
  homeHref?: string;
  /**
   * `md`: on phones the header scrolls away with the page (the start screen keeps the video on
   * screen instead); from tablet size up it stays on top. `tall`: on top everywhere except a low
   * screen (a phone on its side, under 520px high), where it would take too much of the page.
   * Default: always on top.
   */
  stickyFrom?: 'always' | 'md' | 'tall';
}

export function AppHeader({ center, actions, settingsExtra, homeHref, stickyFrom = 'always' }: AppHeaderProps) {
  const t = useT();
  const locale = useLocale();
  const [dialog, setDialog] = useState<'language' | 'skin' | 'settings' | null>(null);
  const close = () => setDialog(null);

  return (
    <header className={cn('gk-app-header pt-safe z-30 border-b border-line bg-canvas/95 backdrop-blur', stickyFrom === 'md' ? 'md:sticky md:top-0' : stickyFrom === 'tall' ? 'gk-app-header--tall top-0 md:sticky' : 'sticky top-0')} data-testid="app-header">
      <div className="mx-auto flex w-full max-w-[120rem] flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 md:flex-nowrap md:px-5">
        <a href={homeHref ?? `/${locale}/`} className="gk-focusable order-1 flex shrink-0 items-center gap-2 rounded-skin-md" data-testid="app-logo">
          <LogoMark />
          {/* Phones: the mark alone, so that the buttons and the search box need two rows, not three. */}
          <span className="font-display text-lg font-bold leading-tight tracking-tight max-[479px]:sr-only">{t('app.name')}</span>
        </a>

        {center ? <div className="order-3 w-full min-w-0 md:order-2 md:mx-2 md:w-auto md:flex-1">{center}</div> : <div className="order-2 hidden flex-1 md:block" />}

        <div className="order-2 ms-auto flex shrink-0 items-center gap-1 md:order-3 md:ms-0">
          {actions}
          <Button variant="ghost" icon="globe" onClick={() => setDialog('language')} aria-label={`${t('nav.language')}: ${getLocaleInfo(locale).name}`} data-testid="open-language" className="min-w-11 px-2.5">
            <span className="text-sm font-bold uppercase max-[359px]:hidden" aria-hidden="true">
              {locale}
            </span>
          </Button>
          <Button variant="ghost" icon="palette" iconOnly onClick={() => setDialog('skin')} aria-label={t('nav.skin')} data-testid="open-skin" />
          <Button variant="ghost" icon="settings" iconOnly onClick={() => setDialog('settings')} aria-label={t('nav.settings')} data-testid="open-settings" />
        </div>
      </div>

      <LanguageDialog open={dialog === 'language'} onClose={close} />
      <SkinDialog open={dialog === 'skin'} onClose={close} />
      <SettingsDialog open={dialog === 'settings'} onClose={close} extra={settingsExtra} />
    </header>
  );
}
