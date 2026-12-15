'use client';

import { create } from 'zustand';
import {
  addRecentSearch,
  addToHistory,
  clearLibrary,
  loadFavorites,
  loadHistory,
  loadRecentSearches,
  saveFavorites,
  saveHistory,
  saveRecentSearches,
  STORAGE_KEYS,
  toggleFavorite,
  toSavedSong,
  type SavedSong,
} from '@gk/user-prefs';
import { browserStore } from './prefs';
import type { SongLike } from './session';

/**
 * M17 favorites, recently played songs and recent searches. Everything stays in this browser
 * (there are no accounts) and can be deleted by the user at any time.
 */
interface LibraryState {
  favorites: SavedSong[];
  history: SavedSong[];
  searches: string[];
  hydrated: boolean;
  hydrate: () => void;
  /** Add or remove a favorite; returns true when the song is a favorite afterwards. */
  toggleFavorite: (song: SongLike) => boolean;
  addHistory: (song: SongLike) => void;
  addSearch: (query: string) => void;
  clear: (what: 'favorites' | 'history' | 'searches') => void;
  /** Put back a list of recent searches (undo of clearing them). */
  restoreSearches: (searches: string[]) => void;
}

export const useLibrary = create<LibraryState>((set, get) => ({
  favorites: [],
  history: [],
  searches: [],
  hydrated: false,
  hydrate: () => {
    const store = browserStore();
    set({ favorites: loadFavorites(store), history: loadHistory(store), searches: loadRecentSearches(store), hydrated: true });
  },
  toggleFavorite: (song) => {
    if (!get().hydrated) get().hydrate();
    // A song needs a title to be listed later; one added by link gets it when it plays.
    if (!song.title.trim()) return false;
    const favorites = toggleFavorite(get().favorites, toSavedSong(song, Date.now()));
    saveFavorites(browserStore(), favorites);
    set({ favorites });
    return favorites.some((item) => item.videoId === song.videoId);
  },
  addHistory: (song) => {
    if (!get().hydrated) get().hydrate();
    if (!song.title.trim()) return;
    const history = addToHistory(get().history, toSavedSong(song, Date.now()));
    saveHistory(browserStore(), history);
    set({ history });
  },
  addSearch: (query) => {
    if (!get().hydrated) get().hydrate();
    const searches = addRecentSearch(get().searches, query);
    saveRecentSearches(browserStore(), searches);
    set({ searches });
  },
  clear: (what) => {
    const store = browserStore();
    if (what === 'favorites') {
      clearLibrary(store, 'favorites');
      set({ favorites: [] });
    } else if (what === 'history') {
      clearLibrary(store, 'history'); // recently played and recent searches
      set({ history: [], searches: [] });
    } else {
      saveRecentSearches(store, []);
      set({ searches: [] });
    }
  },
  restoreSearches: (searches) => {
    // Searches made since the list was cleared stay on top; the old ones come back under them.
    const merged = [...searches].reverse().concat([...get().searches].reverse()).reduce<string[]>((list, query) => addRecentSearch(list, query), []);
    saveRecentSearches(browserStore(), merged);
    set({ searches: merged });
  },
}));

const LIBRARY_KEYS: readonly string[] = [STORAGE_KEYS.favorites, STORAGE_KEYS.history, STORAGE_KEYS.searches];

/** Keep several tabs of this browser in sync. Returns a cleanup function. */
export function syncLibraryAcrossTabs(): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || LIBRARY_KEYS.includes(event.key)) useLibrary.getState().hydrate();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
