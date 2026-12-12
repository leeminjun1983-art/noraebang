'use client';

import { create } from 'zustand';

/** Panels of the start screen. Phones show one at a time (bottom tabs); larger screens show all. */
export type StageTab = 'search' | 'queue' | 'library';
export type BrowseView = 'search' | 'library';

interface UiState {
  /** The panel shown on a phone. */
  tab: StageTab;
  /** What the "find songs" area shows on larger screens, where the queue is always visible. */
  browse: BrowseView;
  show: (tab: StageTab) => void;
}

export const useUi = create<UiState>((set) => ({
  tab: 'search',
  browse: 'search',
  show: (tab) => set((state) => ({ tab, browse: tab === 'queue' ? state.browse : tab })),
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
