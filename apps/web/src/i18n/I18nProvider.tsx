'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { createTranslator, type LocaleCode, type Messages, type Translator } from '@gk/i18n';

interface I18nValue {
  t: Translator;
  locale: LocaleCode;
  dir: 'ltr' | 'rtl';
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ locale, dir, messages, children }: { locale: LocaleCode; dir: 'ltr' | 'rtl'; messages: Messages; children: ReactNode }) {
  const value = useMemo<I18nValue>(() => ({ t: createTranslator(locale, messages), locale, dir }), [locale, dir, messages]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useT() must be used inside <I18nProvider>');
  return value;
}

/** Translator for the active UI language. */
export function useT(): Translator {
  return useI18n().t;
}

export function useLocale(): LocaleCode {
  return useI18n().locale;
}

export function useDir(): 'ltr' | 'rtl' {
  return useI18n().dir;
}
