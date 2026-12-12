import { VIDEO_KINDS, VideoIdSchema, type Video, type VideoKind } from '@gk/shared-types';
import { readJson, STORAGE_KEYS, writeJson, type KeyValueStore } from './storage';

/** A song kept in favorites or history. Stored only in this browser — there are no accounts. */
export interface SavedSong {
  videoId: string;
  title: string;
  channelTitle: string;
  durationSec: number | null;
  kind: VideoKind;
  songTitle: string;
  artist: string;
  /** When it was saved / last played (epoch ms). */
  at: number;
}

export const MAX_FAVORITES = 200;
export const MAX_HISTORY = 100;
export const MAX_RECENT_SEARCHES = 15;

export function toSavedSong(video: Pick<Video, 'videoId' | 'title' | 'channelTitle' | 'durationSec' | 'kind' | 'songTitle' | 'artist'>, at: number): SavedSong {
  return {
    videoId: video.videoId,
    title: video.title,
    channelTitle: video.channelTitle,
    durationSec: video.durationSec,
    kind: video.kind,
    songTitle: video.songTitle,
    artist: video.artist,
    at,
  };
}

function sanitizeSong(raw: unknown): SavedSong | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!VideoIdSchema.safeParse(r.videoId).success) return null;
  if (typeof r.title !== 'string' || r.title.trim() === '') return null;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  return {
    videoId: r.videoId as string,
    title: r.title.slice(0, 300),
    channelTitle: text(r.channelTitle, 200),
    durationSec: typeof r.durationSec === 'number' && Number.isFinite(r.durationSec) && r.durationSec >= 0 ? Math.floor(r.durationSec) : null,
    kind: VIDEO_KINDS.includes(r.kind as VideoKind) ? (r.kind as VideoKind) : 'other',
    songTitle: text(r.songTitle, 200),
    artist: text(r.artist, 200),
    at: typeof r.at === 'number' && Number.isFinite(r.at) ? r.at : 0,
  };
}

function sanitizeSongs(raw: unknown, max: number): SavedSong[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SavedSong[] = [];
  for (const item of raw) {
    const song = sanitizeSong(item);
    if (!song || seen.has(song.videoId)) continue;
    seen.add(song.videoId);
    out.push(song);
    if (out.length >= max) break;
  }
  return out;
}

// ---- Favorites ----------------------------------------------------------------------------

export function isFavorite(list: readonly SavedSong[], videoId: string): boolean {
  return list.some((s) => s.videoId === videoId);
}

/** Add or remove a favorite. Newest first. */
export function toggleFavorite(list: readonly SavedSong[], song: SavedSong): SavedSong[] {
  if (isFavorite(list, song.videoId)) return list.filter((s) => s.videoId !== song.videoId);
  return [song, ...list].slice(0, MAX_FAVORITES);
}

export function loadFavorites(store: KeyValueStore): SavedSong[] {
  return sanitizeSongs(readJson(store, STORAGE_KEYS.favorites), MAX_FAVORITES);
}

export function saveFavorites(store: KeyValueStore, list: readonly SavedSong[]): void {
  writeJson(store, STORAGE_KEYS.favorites, list.slice(0, MAX_FAVORITES));
}

// ---- Recently played ------------------------------------------------------------------------

/** Put a song at the top of the history (moving it up if it is already there). */
export function addToHistory(list: readonly SavedSong[], song: SavedSong): SavedSong[] {
  return [song, ...list.filter((s) => s.videoId !== song.videoId)].slice(0, MAX_HISTORY);
}

export function loadHistory(store: KeyValueStore): SavedSong[] {
  return sanitizeSongs(readJson(store, STORAGE_KEYS.history), MAX_HISTORY);
}

export function saveHistory(store: KeyValueStore, list: readonly SavedSong[]): void {
  writeJson(store, STORAGE_KEYS.history, list.slice(0, MAX_HISTORY));
}

// ---- Recent searches ------------------------------------------------------------------------

export function addRecentSearch(list: readonly string[], query: string): string[] {
  const q = query.trim().replace(/\s+/g, ' ').slice(0, 100);
  if (!q) return [...list];
  const lower = q.toLowerCase();
  return [q, ...list.filter((item) => item.toLowerCase() !== lower)].slice(0, MAX_RECENT_SEARCHES);
}

export function loadRecentSearches(store: KeyValueStore): string[] {
  const raw = readJson(store, STORAGE_KEYS.searches);
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string' && v.trim() !== '').map((v) => v.slice(0, 100)).slice(0, MAX_RECENT_SEARCHES);
}

export function saveRecentSearches(store: KeyValueStore, list: readonly string[]): void {
  writeJson(store, STORAGE_KEYS.searches, list.slice(0, MAX_RECENT_SEARCHES));
}

export function clearLibrary(store: KeyValueStore, what: 'favorites' | 'history'): void {
  if (what === 'favorites') store.removeItem(STORAGE_KEYS.favorites);
  else {
    store.removeItem(STORAGE_KEYS.history);
    store.removeItem(STORAGE_KEYS.searches);
  }
}
