'use client';

import { useEffect } from 'react';
import { LOCALES, isLocaleCode, matchLocale } from '@gk/i18n';
import { STORAGE_KEYS } from '@gk/user-prefs';
import { LogoMark } from './AppHeader';

/** Language to open for this visitor: an earlier explicit choice first, then the browser languages. */
export function preferredLocale(): string {
  let saved: string | null = null;
  try {
    saved = window.localStorage.getItem(STORAGE_KEYS.localeMirror);
  } catch {
    saved = null;
  }
  if (isLocaleCode(saved)) return saved;
  const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
  return matchLocale(languages);
}

/**
 * Language-neutral landing stub. The API server normally redirects "/" itself (HTTP 302 based on
 * Accept-Language); this page does the same in the browser when the files are served by a plain
 * static host. The language links also work without JavaScript.
 */
export function LocaleRedirect({ subPath = '' }: { subPath?: string }) {
  useEffect(() => {
    const { search, hash } = window.location;
    window.location.replace(`/${preferredLocale()}/${subPath}${search}${hash}`);
  }, [subPath]);

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-6 p-6 text-center" data-testid="locale-redirect">
      <LogoMark className="h-16 w-16" />
      <h1 className="font-display text-2xl font-bold">Global Karaoke</h1>
      <span role="status" className="gk-spin h-6 w-6 rounded-full border-2 border-line border-t-primary-text" aria-label="Loading" />
      <nav aria-label="Language" className="flex flex-wrap justify-center gap-2">
        {LOCALES.map((locale) => (
          <a
            key={locale.code}
            href={`/${locale.code}/${subPath}`}
            lang={locale.code}
            className="gk-focusable inline-flex min-h-11 items-center rounded-skin-pill border border-line bg-surface-alt px-4 font-semibold"
          >
            {locale.name}
          </a>
        ))}
      </nav>
    </main>
  );
}
