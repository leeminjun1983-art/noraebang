import type { VideoKind } from '@gk/shared-types';

/** A video as a search provider reports it, before classification and ranking. */
export interface RawVideo {
  videoId: string;
  title: string;
  channelId: string;
  channelTitle: string;
  /** Length in seconds; null when the provider did not report it. */
  durationSec: number | null;
  /** False when the owner does not allow playback in an embedded player; null when unknown. */
  embeddable: boolean | null;
  /** Countries where the video is blocked; null when unrestricted or unknown. */
  blockedIn: string[] | null;
  /** When set, the video can be watched only in these countries. */
  allowedIn: string[] | null;
  viewCount: number | null;
  /** Live or upcoming broadcast (not a song to sing along with). */
  live: boolean;
}

export interface ProviderSearchParams {
  query: string;
  /** ISO country code accepted by the provider, or null for no regional preference. */
  regionCode: string | null;
  maxResults: number;
  /** Only videos of this channel. */
  channelId?: string | undefined;
}

export interface ProviderResult {
  videos: RawVideo[];
  /** Provider quota units this call consumed (0 for free calls). */
  units: number;
}

export type SearchProviderId = 'youtube' | 'fixture';

/**
 * Common interface of every search provider (work order §4.2). YouTube Data API v3 is the default;
 * another provider only has to implement these three calls.
 */
export interface SearchProvider {
  readonly id: SearchProviderId;
  /** False when the provider cannot be called at all (e.g. the API key is missing). */
  readonly configured: boolean;
  /** Quota units each call is expected to cost — checked against the daily budget before calling. */
  readonly cost: { search: number; videos: number; popular: number; /** One page (up to 50 videos) of a channel's list. */ channelPage: number; /** One page (up to 50 videos) of a channel's newest uploads, with their details. */ uploadsPage: number };
  search(params: ProviderSearchParams, signal?: AbortSignal): Promise<ProviderResult>;
  /** Details for known video ids (used for "add by link"). Unknown ids are simply absent. */
  videos(ids: readonly string[], signal?: AbortSignal): Promise<ProviderResult>;
  /** Popular music videos of a country, for the start screen. */
  popular(regionCode: string | null, maxResults: number, signal?: AbortSignal): Promise<ProviderResult>;
  /** The most viewed videos of one channel, most viewed first (at most 100; used by the admin playback test). */
  channelTop(channelId: string, maxResults: number, signal?: AbortSignal): Promise<ProviderResult>;
  /**
   * The newest uploads of one channel, newest first (at most 5000; used by the review engine).
   * `channelTitle` is '' when the channel does not exist. With `from`, only the videos from that
   * position on (0 = newest) are looked up — an older part of a long channel. `end` tells that the
   * channel has no more videos after the last one returned.
   */
  channelUploads(channelId: string, maxResults: number, signal?: AbortSignal, from?: number): Promise<ProviderResult & { channelTitle: string; end?: boolean }>;
  /**
   * D-180: only the names of a channel's uploads, newest first: `pages` of 50, one unit each (and one
   * for the channel). `next` is where to read on, '' at the end of what the provider lists.
   */
  channelTitles(channelId: string, pages: number, from?: string, signal?: AbortSignal): Promise<{ titles: Array<{ videoId: string; title: string }>; next: string; units: number }>;
  /** D-113: the channel id of a handle ("@name"); '' when no channel has it. */
  channelForHandle?(handle: string, signal?: AbortSignal): Promise<{ channelId: string; units: number }>;
}

/**
 * Per-country search keywords (work order §4.3). Brand names are plain search keywords: nothing
 * here connects to those companies' catalogs.
 */
export interface KeywordProfile {
  /** ISO 3166-1 alpha-2 country code, or "DEFAULT" for every other country. */
  country: string;
  /** Words that mean "karaoke / backing track" in this country; the first one is added to the search. */
  karaoke: string[];
  /** Karaoke brand names used as keywords for ranking (never presented as partner data). */
  brands: string[];
  /** Words that mark a lyrics video. */
  lyrics: string[];
  /** Quick searches offered on the start screen. */
  quickSearches: string[];
}

export interface KeywordProfilesConfig {
  profiles: KeywordProfile[];
}

export interface TrustedChannel {
  /** Match by exact channel id, or by a text contained in the channel name. */
  match: 'id' | 'name';
  value: string;
  /** Countries this source is preferred for; empty = everywhere. */
  countries: string[];
}

/** Operator-adjustable ranking and exclusion rules (work order §4.4). */
export interface SearchRules {
  /** Base score per video type — higher is listed first. */
  kindWeights: Record<VideoKind, number>;
  /** Videos from trusted karaoke sources are lifted to at least this base score. */
  trustedTierWeight: number;
  /** Extra score for a karaoke video that also comes from a trusted source. */
  trustedBonus: number;
  titleMatchWeight: number;
  artistMatchWeight: number;
  regionFitWeight: number;
  trustedChannels: TrustedChannel[];
  /**
   * Channels whose videos are known not to play inside other websites (the rights holder blocks
   * embedded playback). Their videos stay listed, marked "cannot be played here" and placed last.
   * Same shape as a trusted source; `countries` empty = everywhere.
   */
  blockedChannels: TrustedChannel[];
  /** Extra score for a video (or channel) that real visitors could play inside this site. */
  verifiedBonus: number;
  /** A video whose title contains one of these is never listed. */
  excludeKeywords: string[];
  /** Channel ids or channel names that are never listed. */
  excludeChannels: string[];
  minDurationSec: number;
  maxDurationSec: number;
  /** Results returned to the user. */
  maxResults: number;
  /** Results requested from the provider per call. */
  providerMaxResults: number;
  /** Upper bound of provider calls for one search (each costs quota). */
  maxProviderCalls: number;
  /** With fewer karaoke results than this after a call, the next planned query is tried. */
  minKaraokeResults: number;
  cacheTtlHours: number;
  /** The server stops calling the provider once this many quota units were used today. */
  dailyUnitBudget: number;
}

export type QueryPurpose = 'karaoke' | 'general';

export interface QueryPlanStep {
  purpose: QueryPurpose;
  /** The text sent to the provider. */
  query: string;
  regionCode: string | null;
}
