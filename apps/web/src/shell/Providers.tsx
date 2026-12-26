'use client';

import { useEffect, type ReactNode } from 'react';
import type { LocaleCode, Messages } from '@gk/i18n';
import { DEFAULT_SKIN_ID, SKINS, resolveSkins, skinsToCss } from '@gk/themes';
import { ErrorBoundary, Notice, Button, ToastViewport } from '@gk/ui';
import { I18nProvider, useT } from '@/i18n/I18nProvider';
import { installGlobalErrorReporting, reportError } from '@/lib/report-error';
import { keepReachingServer, useConfig } from '@/state/config';
import { syncPrefsAcrossTabs, usePrefs } from '@/state/prefs';

const RUNTIME_STYLE_ID = 'gk-skins-runtime';

/**
 * Applies the active skin to <html data-skin> and, when the operator changed the default skin or
 * adjusted colors, injects the adjusted token values. Skins are data, so this is the only place
 * that reacts to a skin change — no component knows which skin is active.
 */
function useApplySkin(): void {
  const themes = useConfig((state) => state.config.themes);
  const chosen = usePrefs((state) => state.prefs.skin);
  const hydrated = usePrefs((state) => state.hydrated);

  useEffect(() => {
    if (!hydrated) return;
    const { skins, defaultId } = resolveSkins(themes);
    const activeId = chosen && skins.some((skin) => skin.id === chosen) ? chosen : defaultId;
    document.documentElement.setAttribute('data-skin', activeId);

    const customised = defaultId !== DEFAULT_SKIN_ID || Object.keys(themes.overrides).length > 0;
    let style = document.getElementById(RUNTIME_STYLE_ID) as HTMLStyleElement | null;
    if (customised) {
      if (!style) {
        style = document.createElement('style');
        style.id = RUNTIME_STYLE_ID;
        document.head.appendChild(style);
      }
      // All built-in skins stay defined (with overrides applied) so previews keep working.
      const all = SKINS.map((skin) => skins.find((s) => s.id === skin.id) ?? skin);
      style.textContent = skinsToCss(all, defaultId);
    } else if (style) {
      style.remove();
    }
  }, [themes, chosen, hydrated]);
}

function Bootstrap() {
  useApplySkin();
  useEffect(() => {
    usePrefs.getState().hydrate();
    void useConfig.getState().load();
    const stopReaching = keepReachingServer();
    const stopReporting = installGlobalErrorReporting();
    const stopSync = syncPrefsAcrossTabs();
    return () => {
      stopReaching();
      stopReporting();
      stopSync();
    };
  }, []);
  return null;
}

function Toasts() {
  const t = useT();
  return <ToastViewport closeLabel={t('common.close')} />;
}

/** Last line of defence: a crash in one screen shows a recoverable message instead of a blank page. */
function RootBoundary({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    <ErrorBoundary
      onError={(error) => reportError(error, { module: 'CORE', code: 'RENDER_ERROR' })}
      fallback={(_error, reset) => (
        <div className="mx-auto flex min-h-screen max-w-lg items-center p-4">
          <Notice tone="danger" title={t('error.boundary.title')} testId="root-error" action={<Button onClick={reset}>{t('error.boundary.retry')}</Button>}>
            {t('error.generic')}
          </Notice>
        </div>
      )}
    >
      {children}
    </ErrorBoundary>
  );
}

export function Providers({ locale, dir, messages, children }: { locale: LocaleCode; dir: 'ltr' | 'rtl'; messages: Messages; children: ReactNode }) {
  return (
    <I18nProvider locale={locale} dir={dir} messages={messages}>
      <Bootstrap />
      <RootBoundary>{children}</RootBoundary>
      <Toasts />
    </I18nProvider>
  );
}
