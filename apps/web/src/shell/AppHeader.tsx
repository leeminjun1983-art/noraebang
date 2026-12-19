'use client';

import './shell.css';
import { useState, type ReactNode } from 'react';
import { getLocaleInfo } from '@gk/i18n';
import { Button, cn } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { LanguageDialog } from './LanguageDialog';
import { SettingsDialog } from './SettingsDialog';
import { SkinDialog } from './SkinDialog';

/**
 * The app's mark: the same picture as the installed app icon (`public/icon.svg`), so the page and
 * the home screen show one symbol.
 */
export function LogoMark({ className }: { className?: string }) {
  return <img src="/icon.svg" alt="" width={40} height={40} aria-hidden="true" decoding="async" data-testid="logo-mark" className={cn('h-10 w-10 rounded-[24%] object-cover', className)} />;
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
  /** On the start screen the logo goes home within the page (the video keeps playing) instead of reloading it. */
  onHome?: () => void;
}

export function AppHeader({ center, actions, settingsExtra, homeHref, stickyFrom = 'always', onHome }: AppHeaderProps) {
  const t = useT();
  const locale = useLocale();
  const [dialog, setDialog] = useState<'language' | 'skin' | 'settings' | null>(null);
  const close = () => setDialog(null);

  return (
    <header className={cn('gk-app-header pt-safe z-30 border-b border-line bg-canvas/95 backdrop-blur', stickyFrom === 'md' ? 'md:sticky md:top-0' : stickyFrom === 'tall' ? 'gk-app-header--tall top-0 md:sticky' : 'sticky top-0')} data-testid="app-header">
      <div className="mx-auto flex w-full max-w-[120rem] flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 md:flex-nowrap md:px-5">
        <a
          href={homeHref ?? `/${locale}/`}
          className="gk-focusable order-1 flex shrink-0 items-center gap-2 rounded-skin-md"
          data-testid="app-logo"
          aria-label={onHome ? t('nav.homeOf', { app: t('app.name') }) : undefined}
          onClick={
            onHome
              ? (event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                  event.preventDefault();
                  onHome();
                }
              : undefined
          }
        >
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
