'use client';

import { create } from 'zustand';
import {
  DEFAULT_PREFS,
  loadPrefs,
  resetPrefs,
  safeLocalStorage,
  sanitizePrefs,
  savePrefs,
  STORAGE_KEYS,
  type DancePrefs,
  type KeyValueStore,
  type LyricsPrefs,
  type MicPrefs,
  type UserPrefs,
} from '@gk/user-prefs';

let store: KeyValueStore | null = null;

/** localStorage (or an in-memory fallback when storage is blocked). Client only. */
export function browserStore(): KeyValueStore {
  return (store ??= safeLocalStorage());
}

const LOCALE_COOKIE = 'gk_locale';

/** The server reads this cookie to open "/" in the language the user picked. */
function writeLocaleCookie(locale: string | null): void {
  try {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = locale
      ? `${LOCALE_COOKIE}=${encodeURIComponent(locale)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
      : `${LOCALE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  } catch {
    // Cookies may be disabled; the language still works through the URL.
  }
}

type TopLevelPatch = Partial<Pick<UserPrefs, 'locale' | 'country' | 'skin' | 'nickname' | 'preferredVersion'>>;

interface PrefsState {
  prefs: UserPrefs;
  /** False until the saved values were read (first client render uses defaults, like the server). */
  hydrated: boolean;
  hydrate: () => void;
  update: (patch: TopLevelPatch) => void;
  updateLyrics: (patch: Partial<LyricsPrefs>) => void;
  updateDance: (patch: Partial<DancePrefs>) => void;
  updateMic: (patch: Partial<MicPrefs>) => void;
  reset: () => void;
}

export const usePrefs = create<PrefsState>((set, get) => {
  const commit = (next: UserPrefs) => {
    const clean = sanitizePrefs(next);
    savePrefs(browserStore(), clean);
    if (clean.locale !== get().prefs.locale) writeLocaleCookie(clean.locale);
    set({ prefs: clean });
  };
  return {
    prefs: DEFAULT_PREFS,
    hydrated: false,
    hydrate: () => set({ prefs: loadPrefs(browserStore()), hydrated: true }),
    update: (patch) => commit({ ...get().prefs, ...patch }),
    updateLyrics: (patch) => commit({ ...get().prefs, lyrics: { ...get().prefs.lyrics, ...patch } }),
    updateDance: (patch) => commit({ ...get().prefs, dance: { ...get().prefs.dance, ...patch } }),
    updateMic: (patch) => commit({ ...get().prefs, mic: { ...get().prefs.mic, ...patch } }),
    reset: () => {
      writeLocaleCookie(null);
      set({ prefs: resetPrefs(browserStore()) });
    },
  };
});

/** Keep several tabs of the same browser in sync. Returns a cleanup function. */
export function syncPrefsAcrossTabs(): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEYS.prefs) usePrefs.getState().hydrate();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
