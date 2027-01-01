'use client';

import { setBackHandler, silentBack } from '@gk/ui';
import { useSearch } from '@/state/search';
import { useUi, type StageTab } from '@/state/ui';

/**
 * The phone's Back button on the start screen. The tabs and the search results are screens of one
 * page, so each move between them adds a history entry; Back then returns to the screen before
 * (results → home, lyrics → queue → home), and only on the first screen does it leave the app.
 * Typing, playing, reserving and the skin add nothing, and Back never cancels a reservation or
 * leaves a room. Dialogs are closed first (`@gk/ui` back-stack).
 */
interface NavEntry {
  tab: StageTab;
  /** Search results were on screen (rather than the home content). */
  results: boolean;
  /** This entry was added when the results appeared: clearing them in the page takes it away again. */
  forResults?: boolean;
  /** The videos of one song of the songbook were on screen, in front of the list of songs (D-251). */
  song?: boolean;
}

const KEY = 'gkNav';

/**
 * Set by "Home" while search results are open: home takes the results' place in the history
 * instead of adding a step, so Back does not show an emptied results screen (D-099).
 */
let homeReplacesResults = false;

const entryOf = (state: unknown): NavEntry | null => {
  const value = state && typeof state === 'object' ? (state as Record<string, unknown>)[KEY] : undefined;
  return value && typeof value === 'object' ? (value as NavEntry) : null;
};

const snapshot = (): NavEntry => ({ tab: useUi.getState().tab, results: useSearch.getState().status !== 'idle' });
const inSong = (state: { song: unknown; book: unknown }): boolean => state.song !== null && state.book !== null;

const write = (entry: NavEntry, mode: 'push' | 'replace') => {
  const base: unknown = window.history.state;
  const state = { ...(base && typeof base === 'object' ? (base as Record<string, unknown>) : {}), [KEY]: entry };
  // Only our key: a dialog's own entry marker is not carried into a new screen.
  delete (state as Record<string, unknown>).gkLayer;
  if (mode === 'push') window.history.pushState(state, '');
  else window.history.replaceState(state, '');
};

/** Starts following the screens of the start page. Returns the function that stops it. */
export function startNavHistory(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  // The first screen: Back from here leaves the app, as the phone expects.
  if (!entryOf(window.history.state)) write(snapshot(), 'replace');
  let applying = false;

  const stopBack = setBackHandler((state) => {
    const entry = entryOf(state) ?? { tab: 'home' as StageTab, results: false };
    applying = true;
    try {
      if (useUi.getState().tab !== entry.tab) useUi.getState().show(entry.tab);
      if (!entry.results && useSearch.getState().status !== 'idle') useSearch.getState().clear();
      else if (!entry.song && inSong(useSearch.getState())) useSearch.getState().closeSong();
      window.scrollTo({ top: 0 });
    } finally {
      applying = false;
    }
  });

  const stopUi = useUi.subscribe((state, previous) => {
    if (applying || state.tab === previous.tab) return;
    const replace = homeReplacesResults && entryOf(window.history.state)?.forResults === true;
    homeReplacesResults = false;
    write(snapshot(), replace ? 'replace' : 'push');
  });

  const stopSearch = useSearch.subscribe((state, previous) => {
    if (applying) return;
    const was = previous.status !== 'idle';
    const now = state.status !== 'idle';
    if (was && now && inSong(previous) !== inSong(state)) {
      if (inSong(state)) write({ ...snapshot(), song: true }, 'push');
      else if (entryOf(window.history.state)?.song) silentBack();
      return;
    }
    if (was === now) return;
    if (now) {
      write({ ...snapshot(), forResults: true }, 'push');
      return;
    }
    // The results were closed in the page ("Home", ✕): their entry goes away, so the next Back
    // does what the user expects instead of seeming to do nothing.
    const current = entryOf(window.history.state);
    if (current?.forResults && current.tab === useUi.getState().tab) silentBack();
    else write(snapshot(), 'replace');
  });

  return () => {
    stopBack();
    stopUi();
    stopSearch();
  };
}

/**
 * "Home" (the logo, or the home tab again): the phone's home screen (D-099) at the top of the page,
 * with no search results left open behind it. Larger screens show the start content of the search.
 */
export function goHome(): void {
  homeReplacesResults = useSearch.getState().status !== 'idle' && useUi.getState().tab !== 'home';
  useUi.getState().show('home');
  homeReplacesResults = false;
  if (useSearch.getState().status !== 'idle') useSearch.getState().clear();
  window.scrollTo({ top: 0 });
}
