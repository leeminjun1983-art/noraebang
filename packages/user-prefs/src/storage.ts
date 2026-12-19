/** Minimal storage interface (a subset of the Web Storage API) so logic can be tested without a browser. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function memoryStore(initial: Record<string, string> = {}): KeyValueStore & { dump(): Record<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
    dump: () => Object.fromEntries(data),
  };
}

/**
 * localStorage when it works, otherwise an in-memory store (private browsing, disabled storage,
 * server rendering). The app keeps working; data simply does not persist.
 */
export function safeLocalStorage(): KeyValueStore {
  try {
    const storage = globalThis.localStorage;
    const probe = '__gk_probe__';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    const fallback = memoryStore();
    return {
      getItem: (key) => {
        try {
          return storage.getItem(key);
        } catch {
          return fallback.getItem(key);
        }
      },
      setItem: (key, value) => {
        try {
          storage.setItem(key, value);
        } catch {
          // Quota exceeded or storage revoked: keep the value for this session only.
          fallback.setItem(key, value);
        }
      },
      removeItem: (key) => {
        try {
          storage.removeItem(key);
        } catch {
          fallback.removeItem(key);
        }
      },
    };
  } catch {
    return memoryStore();
  }
}

export function readJson(store: KeyValueStore, key: string): unknown {
  const raw = store.getItem(key);
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

export function writeJson(store: KeyValueStore, key: string, value: unknown): void {
  store.setItem(key, JSON.stringify(value));
}

export const STORAGE_KEYS = {
  prefs: 'gk.prefs.v1',
  favorites: 'gk.favorites.v1',
  history: 'gk.history.v1',
  searches: 'gk.searches.v1',
  lyricOffsets: 'gk.lyricOffsets.v1',
  danceTempos: 'gk.danceTempos.v1',
  danceVideoOffsets: 'gk.danceVideoOffsets.v1',
  /** Plain mirrors read by the inline boot scripts before the app loads. */
  skinMirror: 'gk.skin',
  localeMirror: 'gk.locale',
} as const;
