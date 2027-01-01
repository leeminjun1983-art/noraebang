import { PLAYBACK_STATUSES, SONG_VERSIONS, VIDEO_KINDS, isVideoId, type PlaybackStatus, type SongVersion, type Video, type VideoKind, type VideoVersion } from '@gk/shared-types';
import type { SearchOutcome } from './engine';
import type { ExclusionReason } from './rank';

export { SEARCH_ERRORS, type SearchErrorCode } from './errors';

/**
 * Shapes of the public search API, shared by the server (which produces them) and the browser
 * (which reads them). The readers below accept only well-formed data: a malformed answer yields
 * `null` / an empty list instead of breaking the screen.
 *
 * This file imports types only, so `@gk/search/api` adds almost nothing to the browser bundle.
 */

/** Body of `GET /api/search`. */
export interface SearchApiResult extends SearchOutcome {
  /** True when every provider answer came from the cache. */
  cached: boolean;
  /** True for the built-in sample catalog — not real search results. */
  sample: boolean;
}

/** Body of `GET /api/videos/:id` ("add by link"). */
export interface VideoLookup {
  video: Video;
  /** False when the provider could not be asked and only the id (and maybe the title) is known. */
  known: boolean;
  /** False when the provider reports that the video cannot be played in an embedded player here. */
  playable: boolean;
  reason: ExclusionReason | null;
}

/** D-177 — the country's noraebang chart on the start screen (`chart` of `GET /api/search/home`). */
export interface KaraokeChartView {
  /** Who publishes the chart ("TJ"). */
  source: string;
  /** `video`: what plays the song here; null when none is known yet (the song is then searched for). */
  songs: Array<{ rank: number; title: string; artist: string; video: Video | null }>;
}

/** D-251 — what the songbook (singers and songs, not videos) says to a search: `book` of `GET /api/search/book`. */
export interface BookSong {
  title: string;
  artist: string;
  /** KY's number of the song, where its maker's title tells it. */
  ky?: number;
}
export interface BookSinger {
  name: string;
  /** Songs in the book. */
  count: number;
}
export interface BookAnswer {
  query: string;
  /** The singer whose name was searched, with their songs: the first `own` are theirs, the rest those of a member alone or as a guest. */
  singer: (BookSinger & { own: number; songs: BookSong[] }) | null;
  /** Singers whose names only begin with, or hold, what was searched. */
  singers: BookSinger[];
  /** Songs of that name by whichever singer; exact names first. */
  songs: BookSong[];
  /** All matching songs, also those beyond the list's end. */
  songCount: number;
  /** One song was named together with its singer. */
  exact: boolean;
}

/** What the browser keeps of a search answer. */
export interface SearchResultView {
  query: string;
  country: string | null;
  results: Video[];
  partial: boolean;
  sample: boolean;
}

const EXCLUSION_REASONS: readonly ExclusionReason[] = ['keyword', 'channel', 'duration', 'not_embeddable', 'region_blocked', 'live'];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');

export function parseVideo(raw: unknown): Video | null {
  if (!isRecord(raw) || !isVideoId(raw.videoId)) return null;
  return {
    videoId: raw.videoId,
    title: text(raw.title, 300),
    channelId: text(raw.channelId, 64),
    channelTitle: text(raw.channelTitle, 200),
    durationSec: typeof raw.durationSec === 'number' && Number.isFinite(raw.durationSec) && raw.durationSec >= 0 ? Math.floor(raw.durationSec) : null,
    kind: VIDEO_KINDS.includes(raw.kind as VideoKind) ? (raw.kind as VideoKind) : 'other',
    trusted: raw.trusted === true,
    ...(PLAYBACK_STATUSES.includes(raw.playback as PlaybackStatus) ? { playback: raw.playback as PlaybackStatus } : {}),
    songTitle: text(raw.songTitle, 200),
    artist: text(raw.artist, 200),
    ...(SONG_VERSIONS.includes(raw.version as SongVersion) ? { version: raw.version as SongVersion } : {}),
    ...(Array.isArray(raw.versions) ? versionsOf(raw.versions) : {}),
  };
}

/** The versions listed on a card: well-formed entries only, at most one per version. */
function versionsOf(raw: unknown[]): { versions?: VideoVersion[] } {
  const versions: VideoVersion[] = [];
  for (const item of raw.slice(0, SONG_VERSIONS.length * 2)) {
    if (!isRecord(item) || !isVideoId(item.videoId) || !SONG_VERSIONS.includes(item.version as SongVersion)) continue;
    if (versions.some((entry) => entry.version === item.version || entry.videoId === item.videoId)) continue;
    versions.push({
      videoId: item.videoId,
      version: item.version as SongVersion,
      title: text(item.title, 300),
      durationSec: typeof item.durationSec === 'number' && Number.isFinite(item.durationSec) && item.durationSec >= 0 ? Math.floor(item.durationSec) : null,
      ...(PLAYBACK_STATUSES.includes(item.playback as PlaybackStatus) ? { playback: item.playback as PlaybackStatus } : {}),
    });
  }
  return versions.length > 1 ? { versions } : {};
}

/** Well-formed videos of a list, in order, without repeats. */
export function parseVideoList(raw: unknown, max = 100): Video[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const videos: Video[] = [];
  for (const item of raw) {
    const video = parseVideo(item);
    if (!video || seen.has(video.videoId)) continue;
    seen.add(video.videoId);
    videos.push(video);
    if (videos.length >= max) break;
  }
  return videos;
}

/** Null when there is no chart (or nothing well-formed in it). */
export function parseKaraokeChart(raw: unknown): KaraokeChartView | null {
  if (!isRecord(raw) || !Array.isArray(raw.songs)) return null;
  const songs = raw.songs.slice(0, 100).flatMap((item) => {
    if (!isRecord(item) || !Number.isInteger(item.rank) || !text(item.title, 200)) return [];
    return [{ rank: item.rank as number, title: text(item.title, 200), artist: text(item.artist, 200), video: parseVideo(item.video) }];
  });
  return songs.length > 0 ? { source: text(raw.source, 40), songs } : null;
}

export function parseSearchResult(raw: unknown): SearchResultView | null {
  if (!isRecord(raw) || !Array.isArray(raw.results)) return null;
  return {
    query: text(raw.query, 200),
    country: typeof raw.country === 'string' && /^[A-Z]{2}$/.test(raw.country) ? raw.country : null,
    results: parseVideoList(raw.results),
    partial: raw.partial === true,
    sample: raw.sample === true,
  };
}

export function parseVideoLookup(raw: unknown): VideoLookup | null {
  if (!isRecord(raw)) return null;
  const video = parseVideo(raw.video);
  if (!video) return null;
  const reason = EXCLUSION_REASONS.includes(raw.reason as ExclusionReason) ? (raw.reason as ExclusionReason) : null;
  return { video, known: raw.known === true, playable: raw.playable !== false, reason };
}

function parseBookSongs(raw: unknown): BookSong[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 500).flatMap((item) => (isRecord(item) && text(item.title, 200) && text(item.artist, 200) ? [{ title: text(item.title, 200), artist: text(item.artist, 200), ...(typeof item.ky === 'number' && Number.isInteger(item.ky) && item.ky > 0 ? { ky: item.ky } : {}) }] : []));
}
const parseBookSinger = (raw: unknown): BookSinger | null =>
  isRecord(raw) && text(raw.name, 200) ? { name: text(raw.name, 200), count: typeof raw.count === 'number' && raw.count > 0 ? Math.floor(raw.count) : 0 } : null;

/** Null when the book has nothing of what was searched. */
export function parseBookAnswer(raw: unknown): BookAnswer | null {
  if (!isRecord(raw)) return null;
  const songs = parseBookSongs(raw.songs);
  const name = parseBookSinger(raw.singer);
  const ofSinger = isRecord(raw.singer) ? parseBookSongs(raw.singer.songs) : [];
  const singers = Array.isArray(raw.singers) ? raw.singers.slice(0, 30).flatMap((item) => parseBookSinger(item) ?? []) : [];
  if (songs.length === 0 && ofSinger.length === 0 && singers.length === 0) return null;
  return {
    query: text(raw.query, 200),
    singer: name && ofSinger.length > 0 ? { ...name, own: isRecord(raw.singer) && typeof raw.singer.own === 'number' && raw.singer.own > 0 ? Math.min(Math.floor(raw.singer.own), name.count) : name.count, songs: ofSinger } : null,
    singers,
    songs,
    songCount: typeof raw.songCount === 'number' ? Math.max(songs.length, Math.floor(raw.songCount)) : songs.length,
    exact: raw.exact === true && songs.length === 1,
  };
}
