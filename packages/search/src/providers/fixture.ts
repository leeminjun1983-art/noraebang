import { clamp } from '@gk/shared-types';
import { KARAOKE_MARKERS, LYRICS_MARKERS } from '../classify';
import { DEFAULT_KEYWORD_PROFILES } from '../profiles';
import { queryMatch, tokenize } from '../text';
import type { ProviderResult, ProviderSearchParams, RawVideo, SearchProvider } from '../types';
import { FIXTURE_VIDEOS, type FixtureVideo } from './fixture-catalog';
import { YOUTUBE_UNIT_COST, type ProviderUsageListener } from './youtube';

export interface FixtureProviderOptions {
  onUsage?: ProviderUsageListener;
  /** Replace the built-in sample catalog (tests). */
  videos?: readonly FixtureVideo[];
}

const MARKER_PHRASES: string[][] = [...KARAOKE_MARKERS, ...LYRICS_MARKERS, ...DEFAULT_KEYWORD_PROFILES.flatMap((profile) => [...profile.karaoke, ...profile.lyrics])]
  .map((marker) => tokenize(marker))
  .filter((parts) => parts.length > 0)
  .sort((a, b) => b.length - a.length);

/** Split query words into the song part and the "karaoke / lyrics" keywords. */
function splitQuery(query: string): { content: string[]; markers: string[] } {
  const tokens = tokenize(query);
  const isMarker = tokens.map(() => false);
  for (const phrase of MARKER_PHRASES) {
    for (let i = 0; i + phrase.length <= tokens.length; i += 1) {
      if (phrase.every((part, offset) => tokens[i + offset] === part && !isMarker[i + offset])) {
        for (let offset = 0; offset < phrase.length; offset += 1) isMarker[i + offset] = true;
      }
    }
  }
  return { content: tokens.filter((_, i) => !isMarker[i]), markers: tokens.filter((_, i) => isMarker[i]) };
}

const strip = ({ searchText: _searchText, country: _country, variant: _variant, uploadsOnly: _uploadsOnly, ...video }: FixtureVideo): RawVideo => ({
  ...video,
  blockedIn: video.blockedIn ? [...video.blockedIn] : null,
  allowedIn: video.allowedIn ? [...video.allowedIn] : null,
});

/**
 * Stand-in search provider with a built-in sample catalog. It behaves like the real one where it
 * matters for the rest of the system: all query words must match (typos and spacing tolerated,
 * other spellings found through aliases), results come in relevance order, and calls report the
 * same quota units as the YouTube Data API. Used for development and automated tests only.
 */
export function createFixtureProvider(options: FixtureProviderOptions = {}): SearchProvider {
  const catalog = options.videos ?? FIXTURE_VIDEOS;
  const report: ProviderUsageListener = (endpoint, units, ok) => {
    try {
      options.onUsage?.(endpoint, units, ok);
    } catch {
      // Usage accounting must never break a search.
    }
  };

  return {
    id: 'fixture',
    configured: true,
    cost: { search: YOUTUBE_UNIT_COST.searchList + YOUTUBE_UNIT_COST.videosList, videos: YOUTUBE_UNIT_COST.videosList, popular: YOUTUBE_UNIT_COST.videosList, channelPage: YOUTUBE_UNIT_COST.searchList + YOUTUBE_UNIT_COST.videosList, uploadsPage: 3 * YOUTUBE_UNIT_COST.videosList },

    async search(params: ProviderSearchParams): Promise<ProviderResult> {
      const { content, markers } = splitQuery(params.query);
      const matches: Array<{ video: FixtureVideo; relevance: number }> = [];
      for (const video of catalog) {
        if (video.uploadsOnly || (params.channelId && video.channelId !== params.channelId)) continue;
        const haystack = `${video.title} ${video.searchText}`;
        const songMatch = content.length > 0 ? queryMatch(content, haystack) : 1;
        if (content.length > 0 && songMatch < 0.6) continue;
        const markerMatch = markers.length > 0 ? queryMatch(markers, video.title) : 0;
        if (content.length === 0 && markerMatch === 0) continue;
        // Among full matches the title closest to what was typed comes first, as on a real service.
        const exactness = content.join('').length / Math.max(1, tokenize(video.title).join('').length);
        matches.push({ video, relevance: songMatch + 0.5 * markerMatch + 0.2 * Math.min(1, exactness) });
      }
      matches.sort((a, b) => b.relevance - a.relevance || (b.video.viewCount ?? 0) - (a.video.viewCount ?? 0));
      const max = clamp(Math.floor(params.maxResults) || 25, 1, 50);
      report('search.list', YOUTUBE_UNIT_COST.searchList, true);
      report('videos.list', YOUTUBE_UNIT_COST.videosList, true);
      return { videos: matches.slice(0, max).map((match) => strip(match.video)), units: YOUTUBE_UNIT_COST.searchList + YOUTUBE_UNIT_COST.videosList };
    },

    async videos(ids: readonly string[]): Promise<ProviderResult> {
      report('videos.list', YOUTUBE_UNIT_COST.videosList, true);
      // Read at every call, so a test can remove a video from the list ("deleted").
      return { videos: ids.flatMap((id) => catalog.filter((video) => video.videoId === id).slice(0, 1).map(strip)), units: YOUTUBE_UNIT_COST.videosList };
    },

    async popular(regionCode: string | null, maxResults: number): Promise<ProviderResult> {
      const region = regionCode?.toUpperCase() ?? 'US';
      const songs = catalog.filter((video) => video.variant === 'official' || video.variant === 'other');
      const local = songs.filter((video) => video.country === region);
      const list = (local.length >= 3 ? local : [...local, ...songs.filter((video) => video.country === 'US')])
        .slice()
        .sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0));
      report('videos.list(chart)', YOUTUBE_UNIT_COST.videosList, true);
      return { videos: list.slice(0, clamp(Math.floor(maxResults) || 12, 1, 50)).map(strip), units: YOUTUBE_UNIT_COST.videosList };
    },

    async channelTop(channelId: string, maxResults: number): Promise<ProviderResult> {
      const list = catalog.filter((video) => video.channelId === channelId).sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0));
      report('search.list(channel)', YOUTUBE_UNIT_COST.searchList, true);
      report('videos.list', YOUTUBE_UNIT_COST.videosList, true);
      return { videos: list.slice(0, clamp(Math.floor(maxResults) || 50, 1, 100)).map(strip), units: YOUTUBE_UNIT_COST.searchList + YOUTUBE_UNIT_COST.videosList };
    },

    async channelUploads(channelId: string, maxResults: number, _signal?: AbortSignal, from = 0): Promise<ProviderResult & { channelTitle: string; end: boolean }> {
      // The catalog is read at every call, so a test can "upload" a video by adding it to the list.
      const list = catalog.filter((video) => video.channelId === channelId);
      report('channels.list', YOUTUBE_UNIT_COST.videosList, true);
      if (list.length === 0) return { videos: [], units: YOUTUBE_UNIT_COST.videosList, channelTitle: '', end: true };
      report('playlistItems.list', YOUTUBE_UNIT_COST.videosList, true);
      report('videos.list', YOUTUBE_UNIT_COST.videosList, true);
      const want = clamp(Math.floor(maxResults) || 50, 1, 100_000);
      const skip = Math.max(0, Math.floor(from) || 0);
      return { videos: list.slice(skip, want).map(strip), units: 3 * YOUTUBE_UNIT_COST.videosList, channelTitle: list[0]!.channelTitle, end: list.length <= want };
    },

    async channelTitles(channelId: string, pages: number, from = '') {
      const list = catalog.filter((video) => video.channelId === channelId);
      const start = Number(from) || 0;
      const end = start + pages * 50;
      const units = YOUTUBE_UNIT_COST.videosList * (1 + Math.min(pages, Math.max(1, Math.ceil((list.length - start) / 50))));
      report('playlistItems.list(titles)', units, true);
      return { titles: list.slice(start, end).map(({ videoId, title }) => ({ videoId, title })), next: end < list.length ? String(end) : '', units };
    },

    async channelForHandle(handle: string): Promise<{ channelId: string; units: number }> {
      // A sample channel's handle is its title without spaces and brackets ("@MinaDance").
      const name = handle.trim().replace(/^@/, '').toLowerCase();
      const squash = (title: string) => title.replace(/\[[^\]]*\]/g, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
      report('channels.list', YOUTUBE_UNIT_COST.videosList, true);
      const found = catalog.find((video) => squash(video.channelTitle) === name);
      return { channelId: found?.channelId ?? '', units: YOUTUBE_UNIT_COST.videosList };
    },
  };
}
