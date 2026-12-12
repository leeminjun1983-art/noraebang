'use client';

import { useEffect, useState } from 'react';
import { isLocaleCode } from '@gk/i18n';
import { LogoMark } from './AppHeader';
import { preferredLocale } from './LocaleRedirect';

export interface NotFoundTexts {
  title: string;
  body: string;
  home: string;
  dir: 'ltr' | 'rtl';
}

/** 404 page content. The language comes from the URL when it starts with one, else from the visitor. */
export function NotFoundContent({ texts }: { texts: Record<string, NotFoundTexts> }) {
  const [locale, setLocale] = useState('en');
  useEffect(() => {
    const first = window.location.pathname.split('/')[1];
    const next = isLocaleCode(first) ? first : preferredLocale();
    setLocale(next);
    document.documentElement.lang = next;
  }, []);
  const text = texts[locale] ?? texts.en!;
  return (
    <main dir={text.dir} className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 p-6 text-center" data-testid="not-found">
      <LogoMark className="h-16 w-16" />
      <p className="font-display text-5xl font-bold text-primary-text">404</p>
      <h1 className="font-display text-2xl font-bold">{text.title}</h1>
      <p className="text-muted">{text.body}</p>
      <a href={`/${locale}/`} className="gk-focusable inline-flex min-h-11 items-center rounded-skin-pill bg-primary px-5 font-semibold text-on-primary">
        {text.home}
      </a>
    </main>
  );
}
