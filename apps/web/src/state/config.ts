'use client';

import { create } from 'zustand';
import { guessCountry, type CountrySource } from '@gk/i18n';
import { defaultPublicConfig, sanitizePublicConfig, type FeatureName, type PublicConfig } from '@gk/settings/public';
import { resolveSkins } from '@gk/themes';
import { readJson, writeJson } from '@gk/user-prefs';
import { api } from '@/lib/api';
import { APP_VERSION } from '@/lib/env';
import { browserStore, usePrefs } from './prefs';

const CACHE_KEY = 'gk.config.v1';

/** Accept only a well-formed payload; anything unexpected falls back to safe defaults field by field. */
const parseConfig = (raw: unknown): PublicConfig | null => sanitizePublicConfig(raw, APP_VERSION);

export type ConfigStatus = 'loading' | 'ready' | 'unreachable';

interface ConfigState {
  config: PublicConfig;
  status: ConfigStatus;
  /** Signals available only in the browser, used to estimate the search country. */
  device: { timeZone: string | null; languages: readonly string[] };
  load: () => Promise<void>;
}

export const useConfig = create<ConfigState>((set) => ({
  config: defaultPublicConfig(APP_VERSION),
  status: 'loading',
  device: { timeZone: null, languages: [] },
  load: async () => {
    let timeZone: string | null = null;
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
    } catch {
      timeZone = null;
    }
    const languages = typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language].filter(Boolean)) : [];
    const cached = parseConfig(readJson(browserStore(), CACHE_KEY));
    set((state) => ({ device: { timeZone, languages }, config: cached ?? state.config }));
    try {
      const fresh = parseConfig(await api<unknown>('/api/config', { timeoutMs: 8000 }));
      if (!fresh) throw new Error('Malformed config payload');
      writeJson(browserStore(), CACHE_KEY, fresh);
      set({ config: fresh, status: 'ready' });
    } catch {
      // The app keeps working on cached / default settings (work order §17: bad or missing
      // operator settings must never stop the whole service).
      set({ status: 'unreachable' });
    }
  },
}));

/** Seconds between the attempts to reach a server that did not answer: 5, 10, 20 … at most a minute. */
const RETRY_FIRST_MS = 5_000;
const RETRY_MOST_MS = 60_000;

/**
 * D-176 — while the server cannot be reached, ask again by itself: after a while, and at once when
 * the device is back online or the page is looked at again. A free server that was asleep answers
 * after the first attempt gave up, and the warning would otherwise stay until someone pressed the
 * button. A hidden page does not ask. Returns the function that stops it.
 */
export function keepReachingServer(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = RETRY_FIRST_MS;
  let asking = false;
  let stopped = false;
  const away = () => useConfig.getState().status === 'unreachable';
  const rest = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const schedule = () => {
    rest();
    if (!away() || document.visibilityState === 'hidden') return;
    timer = setTimeout(() => void ask(), wait);
    wait = Math.min(wait * 2, RETRY_MOST_MS);
  };
  const ask = async () => {
    if (asking || !away() || document.visibilityState === 'hidden') return;
    rest();
    asking = true;
    await useConfig.getState().load();
    asking = false;
    if (!stopped) schedule();
  };
  const wake = () => void ask();
  const unsubscribe = useConfig.subscribe((state, before) => {
    if (state.status === before.status) return;
    wait = RETRY_FIRST_MS;
    if (!asking) schedule();
  });
  schedule();
  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', wake);
  return () => {
    stopped = true;
    rest();
    unsubscribe();
    window.removeEventListener('online', wake);
    document.removeEventListener('visibilitychange', wake);
  };
}

export function useFeature(name: FeatureName): boolean {
  return useConfig((state) => state.config.features[name]);
}

/** Skins currently offered by the operator and the skin that is actually applied. */
export function useSkins(): { skins: ReturnType<typeof resolveSkins>['skins']; activeId: string; defaultId: string } {
  const themes = useConfig((state) => state.config.themes);
  const chosen = usePrefs((state) => state.prefs.skin);
  const { skins, defaultId } = resolveSkins(themes);
  const activeId = chosen && skins.some((skin) => skin.id === chosen) ? chosen : defaultId;
  return { skins, activeId, defaultId };
}

/**
 * Country used to prioritise search results: the user's explicit choice, otherwise an estimate
 * (CDN header → time zone → browser language → UI language default). Never a restriction.
 */
export function useSearchCountry(locale: string): { country: string | null; source: CountrySource | 'user'; estimate: string | null } {
  const chosen = usePrefs((state) => state.prefs.country);
  const serverHint = useConfig((state) => state.config.geo.country);
  const device = useConfig((state) => state.device);
  const guess = guessCountry({ serverHint, timeZone: device.timeZone, languages: device.languages, locale });
  if (chosen) return { country: chosen, source: 'user', estimate: guess.country };
  return { country: guess.country, source: guess.source, estimate: guess.country };
}
