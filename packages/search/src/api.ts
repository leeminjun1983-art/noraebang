import { PLAYBACK_STATUSES, VIDEO_KINDS, isVideoId, type PlaybackStatus, type Video, type VideoKind } from '@gk/shared-types';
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
  };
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
