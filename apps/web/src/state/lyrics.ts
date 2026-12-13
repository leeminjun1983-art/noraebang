'use client';

import { create } from 'zustand';
import { readLyricsResponse, type LyricsMatch, type PublicLyrics } from '@gk/lyrics/client';
import { readLyricsPronunciation, type LyricsPronunciation, type PairSupport, type TargetScript } from '@gk/pronunciation';
import { COMMON_ERRORS, isAppError } from '@gk/shared-types';
import { loadLyricOffsets, saveLyricOffset } from '@gk/user-prefs';
import { api } from '@/lib/api';
import { reportError } from '@/lib/report-error';
import { browserStore } from './prefs';

/**
 *  idle     no song on screen
 *  loading  asking the server
 *  ready    lyrics are on screen
 *  none     this song has no lyrics the service may show (or lyrics are switched off)
 *  error    the server could not be asked — playback goes on, a retry is offered
 */
export type LyricsStatus = 'idle' | 'loading' | 'ready' | 'none' | 'error';

export interface PronunciationEntry {
  status: 'loading' | 'ready' | 'error';
  data: LyricsPronunciation | null;
}

/** What identifies a song for lyrics: the video, and the title / performer it was found with. */
export interface LyricsSong {
  videoId: string;
  title: string;
  artist: string;
}

interface LyricsState {
  /** The song the rest of the state belongs to. */
  key: string | null;
  status: LyricsStatus;
  /** Why the lyrics could not be asked for (status 'error'): the error code, e.g. NETWORK_ERROR. */
  errorCode: string | null;
  lyrics: PublicLyrics | null;
  matchedBy: LyricsMatch | null;
  /** What each script can offer for these lyrics; null when pronunciation lyrics are switched off. */
  support: PairSupport[] | null;
  pronunciation: Partial<Record<TargetScript, PronunciationEntry>>;
  /** Sync corrections of this browser, in seconds per video. */
  offsets: Record<string, number>;
  load: (song: LyricsSong | null, options?: { force?: boolean }) => Promise<void>;
  loadPronunciation: (target: TargetScript, options?: { force?: boolean }) => Promise<void>;
  hydrateOffsets: () => void;
  setOffset: (videoId: string, seconds: number) => void;
}

const EMPTY = { status: 'idle' as const, errorCode: null as string | null, lyrics: null, matchedBy: null, support: null, pronunciation: {} };

const keyOf = (song: LyricsSong): string => `${song.videoId}\n${song.title}\n${song.artist}`;

export const useLyrics = create<LyricsState>((set, get) => ({
  key: null,
  ...EMPTY,
  offsets: {},

  load: async (song, options = {}) => {
    if (!song) {
      if (get().key !== null) set({ key: null, ...EMPTY });
      return;
    }
    const key = keyOf(song);
    const current = get();
    if (current.key === key && !options.force && current.status !== 'error') return;
    set({ key, ...EMPTY, status: 'loading' });
    const query = new URLSearchParams({ videoId: song.videoId });
    if (song.title) query.set('title', song.title.slice(0, 300));
    if (song.artist) query.set('artist', song.artist.slice(0, 200));
    try {
      const answer = readLyricsResponse(await api<unknown>(`/api/lyrics?${query.toString()}`));
      if (get().key !== key) return; // another song started meanwhile
      if (!answer) throw new Error('Malformed lyrics payload');
      if (!answer.lyrics) set({ ...EMPTY, status: 'none' });
      else set({ status: 'ready', lyrics: answer.lyrics, matchedBy: answer.matchedBy, support: answer.pronunciation, pronunciation: {} });
    } catch (error) {
      if (get().key !== key) return;
      // Switched off by the operator: the same as "no lyrics", not a failure.
      const off = isAppError(error) && error.code === COMMON_ERRORS.FEATURE_DISABLED;
      const errorCode = isAppError(error) ? error.code : COMMON_ERRORS.INTERNAL_ERROR;
      set({ ...EMPTY, status: off ? 'none' : 'error', errorCode: off ? null : errorCode });
      // "The server cannot be reached" is shown as such; anything else is a fault the operator
      // should see in the error log (the cause used to be recorded nowhere).
      if (!off && errorCode !== COMMON_ERRORS.NETWORK_ERROR && errorCode !== COMMON_ERRORS.RATE_LIMITED) {
        reportError(error instanceof Error ? error : new Error('Lyrics could not be loaded'), { module: 'M05', code: errorCode, level: 'warn' });
      }
    }
  },

  loadPronunciation: async (target, options = {}) => {
    const { key, lyrics, pronunciation } = get();
    if (!lyrics || key === null) return;
    const existing = pronunciation[target];
    if (existing && !(options.force && existing.status === 'error')) return;
    const put = (entry: PronunciationEntry) => {
      // Only for the lyrics that are still on screen.
      if (get().key === key && get().lyrics?.id === lyrics.id) set((state) => ({ pronunciation: { ...state.pronunciation, [target]: entry } }));
    };
    put({ status: 'loading', data: null });
    try {
      const raw = await api<unknown>(`/api/lyrics/${encodeURIComponent(lyrics.id)}/pronunciation?target=${target}`, { timeoutMs: 30_000 });
      const data = readLyricsPronunciation(raw, { lyricsId: lyrics.id, target, lineCount: lyrics.lines.length });
      put(data ? { status: 'ready', data } : { status: 'error', data: null });
    } catch {
      put({ status: 'error', data: null });
    }
  },

  hydrateOffsets: () => set({ offsets: loadLyricOffsets(browserStore()) }),
  setOffset: (videoId, seconds) => set({ offsets: saveLyricOffset(browserStore(), videoId, seconds) }),
}));
