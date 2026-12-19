'use client';

import { create } from 'zustand';

/**
 * Panels of the start screen. Phones show one at a time (bottom tabs); larger screens show several.
 * `home` is the phone's own start screen (D-099): no search box, the ways into the app instead.
 */
export type StageTab = 'home' | 'search' | 'queue' | 'lyrics' | 'library' | 'dance';
/**
 * What the side column shows on larger screens, where the queue is always visible. Tablets show
 * the lyrics there too; wide screens have room for the lyrics under the video.
 */
export type BrowseView = 'search' | 'library' | 'lyrics' | 'dance';

/** Dance mode (work order §14.1) is on while the dance coach is the chosen view. */
export const isDanceMode = (state: { browse: BrowseView }): boolean => state.browse === 'dance';

export type LibraryView = 'favorites' | 'history';

interface UiState {
  /** The panel shown on a phone. */
  tab: StageTab;
  browse: BrowseView;
  /** Which list the library shows (home's "recently played" opens it on the history). */
  libraryView: LibraryView;
  show: (tab: StageTab) => void;
  showLibrary: (view: LibraryView) => void;
}

export const useUi = create<UiState>((set) => ({
  tab: 'home',
  browse: 'search',
  libraryView: 'favorites',
  // The queue leaves the side column of larger screens as it was; home is the start, the search there.
  show: (tab) => set((state) => ({ tab, browse: tab === 'queue' ? state.browse : tab === 'home' ? 'search' : tab })),
  showLibrary: (libraryView) => set({ libraryView, tab: 'library', browse: 'library' }),
}));

export const SEARCH_INPUT_ID = 'gk-search-input';
export const LINK_INPUT_ID = 'gk-link-input';

/** Bring a field into view and put the cursor in it (e.g. "Search for a song" on the finished screen). */
export function focusField(id: string): void {
  // After the current render, so the panel that contains the field is visible first.
  requestAnimationFrame(() => {
    const field = document.getElementById(id) as HTMLInputElement | null;
    if (!field) return;
    field.scrollIntoView({ block: 'center', behavior: 'auto' });
    field.focus({ preventScroll: true });
    field.select?.();
  });
}

export function openSearch(): void {
  useUi.getState().show('search');
  focusField(SEARCH_INPUT_ID);
}
