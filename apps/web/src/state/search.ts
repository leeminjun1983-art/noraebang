'use client';

import { create } from 'zustand';
import { parseBookAnswer, parseKaraokeChart, parseSearchResult, parseVideoList, parseVideoLookup, SEARCH_ERRORS, type BookAnswer, type BookSong, type KaraokeChartView, type VideoLookup } from '@gk/search/api';
import { sanitizeSearchStatus, type PublicSearchStatus } from '@gk/settings/public';
import { AppError, COMMON_ERRORS, isAppError, parseYouTubeVideoId, type PlaybackOutcome, type Video } from '@gk/shared-types';
import { api } from '@/lib/api';
import { useConfig } from './config';
import { readJson, writeJson } from '@gk/user-prefs';
import { useLibrary } from './library';
import { browserStore } from './prefs';

export type LoadStatus = 'idle' | 'loading' | 'done' | 'error';

/** Client-side code for "the pasted text is not a YouTube link". */
export const LINK_INVALID = 'LINK_INVALID';

export interface LinkState {
  status: LoadStatus;
  videoId: string | null;
  lookup: VideoLookup | null;
  errorCode: string | null;
}

export interface HomeState {
  status: LoadStatus;
  country: string | null;
  quickSearches: string[];
  popular: Video[];
  /** The country's noraebang chart; it takes the place of `popular`. */
  chart: KaraokeChartView | null;
}

interface SearchState {
  /** Text in the search box. */
  input: string;
  /** The query whose results are shown. */
  query: string;
  status: LoadStatus;
  results: Video[];
  /** D-250: what the songbook has of the query: songs to choose from. Null: `results` are of a search. */
  book: BookAnswer | null;
  /** The song of the book whose videos `results` are; the book, when there is one, is behind it. */
  song: BookSong | null;
  partial: boolean;
  sample: boolean;
  errorCode: string | null;
  /** "Add by link" lookup. */
  link: LinkState;
  /** Start-screen content: quick searches and popular songs. */
  home: HomeState;
  /** What the server last said about the search provider (null = not heard yet). */
  provider: PublicSearchStatus | null;
  setInput: (text: string) => void;
  /** Looks the text up in the songbook, and searches YouTube when that has nothing or `online` is asked for. */
  search: (text: string, country: string | null, options?: { online?: boolean }) => Promise<void>;
  /** The videos of a song of the book; searched for when none of those known plays here. */
  openSong: (song: BookSong, country: string | null) => Promise<void>;
  /** From a song's videos back to the songs. */
  closeSong: () => void;
  lookupLink: (text: string, country: string | null) => Promise<void>;
  /** Back to the start screen (recommendations). */
  clear: () => void;
  clearLink: () => void;
  /** Start-screen lists: popular songs of `country`, quick searches in the screen language `locale`. */
  loadHome: (country: string | null, locale?: string) => Promise<void>;
  /**
   * The player of this browser just showed whether a video can be played here: mark it in the
   * lists on screen right away (a refused video moves to the end and is labelled).
   */
  markPlayback: (videoId: string, status: PlaybackOutcome) => void;
}

/** Videos that cannot be played here go last; everything else keeps its order. */
function blockedLast(videos: Video[]): Video[] {
  const rank = (video: Video) => (video.playback === 'blocked' ? 2 : video.playback === 'suspect' ? 1 : 0);
  return [0, 1, 2].flatMap((level) => videos.filter((video) => rank(video) === level));
}

/**
 * What the player of this device itself showed. It outranks what the server says: the server calls
 * a video refused only after two visitors reported it, but a device that saw the refusal knows —
 * a new search or a reload must not turn "cannot be played" back into a guess. Kept on this
 * device only (video id, outcome, time), for as long as the server would trust the same report.
 */
const SEEN_KEY = 'gk.playback.seen.v1';
const SEEN_MAX = 200;
const SEEN_TTL_MS: Record<PlaybackOutcome, number> = { blocked: 7 * 86_400_000, ok: 30 * 86_400_000 };
let seenHere: Map<string, { status: PlaybackOutcome; at: number }> | null = null;
function seen(): Map<string, { status: PlaybackOutcome; at: number }> {
  if (seenHere) return seenHere;
  seenHere = new Map();
  const stored = readJson(browserStore(), SEEN_KEY);
  if (Array.isArray(stored)) {
    for (const item of stored as unknown[]) {
      if (!Array.isArray(item)) continue;
      const [videoId, status, at] = item as unknown[];
      if (typeof videoId === 'string' && (status === 'ok' || status === 'blocked') && typeof at === 'number') seenHere.set(videoId, { status, at });
    }
  }
  return seenHere;
}
function rememberSeen(videoId: string, status: PlaybackOutcome): void {
  const map = seen();
  map.delete(videoId);
  map.set(videoId, { status, at: Date.now() });
  while (map.size > SEEN_MAX) map.delete(map.keys().next().value as string);
  writeJson(browserStore(), SEEN_KEY, [...map].map(([id, entry]) => [id, entry.status, entry.at]));
}
const withSeen = (video: Video): Video => {
  const entry = seen().get(video.videoId);
  if (!entry || Date.now() - entry.at > SEEN_TTL_MS[entry.status] || video.playback === entry.status) return video;
  return { ...video, playback: entry.status, trusted: entry.status === 'blocked' ? false : video.trusted };
};

/** A chart song whose video does not play on this device is searched for instead. */
const playableChart = (chart: KaraokeChartView, look: (video: Video) => Video): KaraokeChartView => ({
  ...chart,
  songs: chart.songs.map((song) => {
    const video = song.video && look(song.video);
    return video === song.video ? song : { ...song, video: video?.playback === 'blocked' ? null : video };
  }),
});

const IDLE_LINK: LinkState = { status: 'idle', videoId: null, lookup: null, errorCode: null };

const countryParam = (country: string | null) => (country && /^[A-Za-z]{2}$/.test(country) ? `country=${country.toUpperCase()}` : '');
const codeOf = (error: unknown): string => (isAppError(error) ? error.code : COMMON_ERRORS.INTERNAL_ERROR);
const malformed = () => new AppError(COMMON_ERRORS.INTERNAL_ERROR, 'Malformed search response', { module: 'M02' });

/** Only an answer to the newest request may change the screen. */
let searchRun = 0;
let searchAbort: AbortController | null = null;
let linkRun = 0;
let homeRun = 0;

/**
 * Searches and the start screen both report whether search works (ready, quota used up, not
 * connected). Answers can arrive in any order, so each request takes a ticket when it starts and
 * only an answer to a request started later than the one last heard from may change that state:
 * a start screen asked for before a search does not undo what the search found out.
 */
let providerTicket = 0;
let providerHeard = 0;
function newerThanHeard(ticket: number): boolean {
  if (ticket < providerHeard) return false;
  providerHeard = ticket;
  return true;
}

/** What the songbook has; null when it has nothing or cannot be asked — then YouTube is searched, as without a book. */
async function askBook(query: string, country: string | null, signal: AbortSignal): Promise<BookAnswer | null> {
  const params = [`q=${encodeURIComponent(query)}`, countryParam(country)].filter(Boolean).join('&');
  const raw = await api<unknown>(`/api/search/book?${params}`, { signal, timeoutMs: 5_000 }).catch(() => null);
  return parseBookAnswer((raw as { book?: unknown } | null)?.book);
}

/** The known videos of a song of the book that may play here, best first. */
export async function bookVideos(song: BookSong, country: string | null, signal?: AbortSignal): Promise<Video[]> {
  const params = [`title=${encodeURIComponent(song.title)}`, `artist=${encodeURIComponent(song.artist)}`, countryParam(country)].filter(Boolean).join('&');
  const raw = await api<unknown>(`/api/search/book/song?${params}`, { ...(signal ? { signal } : {}), timeoutMs: 10_000 }).catch(() => null);
  return parseVideoList((raw as { videos?: unknown } | null)?.videos).map(withSeen);
}

/** True when the text is a YouTube address (a bare word is always treated as a search). */
export function looksLikeYouTubeLink(text: string): boolean {
  return /(^|[/.\s])(youtube\.com|youtube-nocookie\.com|youtu\.be)\//i.test(text.trim());
}

export const useSearch = create<SearchState>((set, get) => ({
  input: '',
  query: '',
  status: 'idle',
  results: [],
  book: null,
  song: null,
  partial: false,
  sample: false,
  errorCode: null,
  link: IDLE_LINK,
  home: { status: 'idle', country: null, quickSearches: [], popular: [], chart: null },
  provider: null,

  setInput: (text) => set({ input: text.slice(0, 200) }),

  search: async (text, country, options = {}) => {
    const query = text.trim().replace(/\s+/g, ' ').slice(0, 200);
    if (!query) return;
    const run = ++searchRun;
    const ticket = ++providerTicket;
    searchAbort?.abort();
    const abort = new AbortController();
    searchAbort = abort;
    set({ input: query, query, status: 'loading', results: [], book: null, song: null, partial: false, errorCode: null, link: IDLE_LINK });
    if (!options.online) {
      const book = await askBook(query, country, abort.signal);
      if (run !== searchRun) return;
      if (book) {
        if (useConfig.getState().config.features.favorites) useLibrary.getState().addSearch(query);
        // The song and its singer were both named: there is nothing to choose.
        if (book.exact) return get().openSong(book.songs[0]!, country);
        set({ status: 'done', book });
        return;
      }
    }
    try {
      const params = [`q=${encodeURIComponent(query)}`, countryParam(country)].filter(Boolean).join('&');
      const parsed = parseSearchResult(await api<unknown>(`/api/search?${params}`, { signal: abort.signal }));
      if (!parsed) throw malformed();
      if (run !== searchRun) return;
      set({
        status: 'done',
        results: blockedLast(parsed.results.map(withSeen)),
        partial: parsed.partial,
        sample: parsed.sample,
        provider: newerThanHeard(ticket) ? { state: 'ready', sample: parsed.sample } : get().provider,
      });
      if (useConfig.getState().config.features.favorites) useLibrary.getState().addSearch(query);
    } catch (error) {
      if (run !== searchRun) return;
      const errorCode = codeOf(error);
      const provider = get().provider;
      const sample = provider?.sample ?? false;
      const heard =
        errorCode === SEARCH_ERRORS.SEARCH_PROVIDER_NOT_CONFIGURED
          ? ({ state: 'not_configured', sample } as const)
          : errorCode === SEARCH_ERRORS.SEARCH_QUOTA_EXCEEDED
            ? ({ state: 'quota_exceeded', sample } as const)
            : null;
      set({ status: 'error', errorCode, provider: heard && newerThanHeard(ticket) ? heard : provider });
    }
  },

  openSong: async (song, country) => {
    const run = ++searchRun;
    searchAbort?.abort();
    const abort = new AbortController();
    searchAbort = abort;
    set({ song, status: 'loading', results: [], partial: false, errorCode: null, link: IDLE_LINK });
    const videos = await bookVideos(song, country, abort.signal);
    if (run !== searchRun) return;
    if (videos.some((video) => video.playback !== 'blocked')) {
      set({ status: 'done', results: blockedLast(videos) });
      return;
    }
    const { book, query, input } = get();
    const searched = get().search(`${song.title} ${song.artist}`, country, { online: true });
    // Still the same song of the same list, with the words the visitor typed.
    set({ book, song, query, input });
    await searched;
  },

  closeSong: () => {
    if (!get().book) return;
    searchRun += 1;
    searchAbort?.abort();
    searchAbort = null;
    set({ song: null, status: 'done', results: [], partial: false, errorCode: null });
  },

  lookupLink: async (text, country) => {
    const videoId = parseYouTubeVideoId(text);
    const run = ++linkRun;
    if (!videoId) {
      set({ link: { status: 'error', videoId: null, lookup: null, errorCode: LINK_INVALID } });
      return;
    }
    set({ link: { status: 'loading', videoId, lookup: null, errorCode: null } });
    try {
      const params = countryParam(country);
      const lookup = parseVideoLookup(await api<unknown>(`/api/videos/${encodeURIComponent(videoId)}${params ? `?${params}` : ''}`));
      if (!lookup || lookup.video.videoId !== videoId) throw malformed();
      if (run !== linkRun) return;
      set({ link: { status: 'done', videoId, lookup: { ...lookup, video: withSeen(lookup.video) }, errorCode: null } });
    } catch (error) {
      if (run !== linkRun) return;
      const errorCode = codeOf(error);
      // The server said no: the video does not exist, or the operator turned the feature off.
      const refused: readonly string[] = [SEARCH_ERRORS.SEARCH_VIDEO_NOT_FOUND, COMMON_ERRORS.FEATURE_DISABLED, COMMON_ERRORS.VALIDATION_FAILED];
      if (refused.includes(errorCode)) {
        set({ link: { status: 'error', videoId, lookup: null, errorCode } });
        return;
      }
      // The server could not be asked (offline, busy): the id alone is enough for the player, so
      // the song can still be added. It is titled when it plays and skipped if it cannot be played.
      const video: Video = { videoId, title: '', channelId: '', channelTitle: '', durationSec: null, kind: 'other', trusted: false, songTitle: '', artist: '' };
      set({ link: { status: 'done', videoId, lookup: { video, known: false, playable: true, reason: null }, errorCode: null } });
    }
  },

  markPlayback: (videoId, status) => {
    rememberSeen(videoId, status);
    const { results, home, link } = get();
    const mark = (video: Video): Video => (video.videoId === videoId && video.playback !== status ? { ...video, playback: status, trusted: status === 'blocked' ? false : video.trusted } : video);
    const known = results.some((video) => video.videoId === videoId) || home.chart?.songs.some((song) => song.video?.videoId === videoId) || home.popular.some((video) => video.videoId === videoId) || link.lookup?.video.videoId === videoId;
    if (!known) return;
    set({
      results: blockedLast(results.map(mark)),
      home: { ...home, popular: home.popular.map(mark).filter((video) => video.playback !== 'blocked'), chart: home.chart && playableChart(home.chart, mark) },
      link: link.lookup ? { ...link, lookup: { ...link.lookup, video: mark(link.lookup.video) } } : link,
    });
  },

  clear: () => {
    searchRun += 1;
    searchAbort?.abort();
    searchAbort = null;
    set({ input: '', query: '', status: 'idle', results: [], book: null, song: null, partial: false, errorCode: null, link: IDLE_LINK });
  },

  clearLink: () => {
    linkRun += 1;
    set({ link: IDLE_LINK });
  },

  loadHome: async (country, locale) => {
    const run = ++homeRun;
    const ticket = ++providerTicket;
    set((state) => ({ home: { ...state.home, status: 'loading' } }));
    try {
      const params = [countryParam(country), locale ? `lang=${encodeURIComponent(locale)}` : ''].filter(Boolean).join('&');
      const raw = await api<unknown>(`/api/search/home${params ? `?${params}` : ''}`, { timeoutMs: 10_000 });
      if (run !== homeRun) return;
      const body = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
      const quickSearches = Array.isArray(body.quickSearches)
        ? body.quickSearches.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.slice(0, 100)).slice(0, 12)
        : [];
      const chart = parseKaraokeChart(body.chart);
      set({
        home: { status: 'done', country, quickSearches, popular: parseVideoList(body.popular, 12).map(withSeen).filter((video) => video.playback !== 'blocked'), chart: chart && playableChart(chart, withSeen) },
        provider: body.search !== undefined && newerThanHeard(ticket) ? sanitizeSearchStatus(body.search) : get().provider,
      });
    } catch {
      if (run !== homeRun) return;
      // Recommendations are optional: without them the start screen still offers search and links.
      set({ home: { status: 'error', country, quickSearches: [], popular: [], chart: null } });
    }
  },
}));
