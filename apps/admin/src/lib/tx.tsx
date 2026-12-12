'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type AdminLang = 'ko' | 'en';
const STORAGE_KEY = 'gk.admin.lang';

interface LangValue {
  lang: AdminLang;
  setLang: (lang: AdminLang) => void;
}

const LangContext = createContext<LangValue>({ lang: 'en', setLang: () => undefined });

/** The dashboard is bilingual (Korean / English); every label is written as a pair next to its use. */
export function AdminLangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AdminLang>('en');
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      saved = null;
    }
    const next: AdminLang = saved === 'ko' || saved === 'en' ? saved : navigator.language.toLowerCase().startsWith('ko') ? 'ko' : 'en';
    setLangState(next);
    document.documentElement.lang = next;
  }, []);
  const value = useMemo<LangValue>(
    () => ({
      lang,
      setLang: (next) => {
        setLangState(next);
        document.documentElement.lang = next;
        try {
          window.localStorage.setItem(STORAGE_KEY, next);
        } catch {
          // not persisted — fine
        }
      },
    }),
    [lang],
  );
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export type Tx = (ko: string, en: string) => string;

export function useAdminLang(): LangValue {
  return useContext(LangContext);
}

/** `tx('한국어', 'English')` → the text for the dashboard's current language. */
export function useTx(): Tx {
  const { lang } = useContext(LangContext);
  return useCallback((ko: string, en: string) => (lang === 'ko' ? ko : en), [lang]);
}

export function formatDateTime(value: string | number | null | undefined, lang: AdminLang): string {
  if (value === null || value === undefined) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'medium' }).format(date);
}
