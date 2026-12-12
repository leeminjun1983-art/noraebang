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
