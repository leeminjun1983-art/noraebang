import { AppError, clamp, scrubSecrets } from '@gk/shared-types';
import { SEARCH_ERRORS } from '../errors';
import type { ProviderResult, ProviderSearchParams, RawVideo, SearchProvider } from '../types';

export const YOUTUBE_API_BASE = 'https://www.googleapis.com/youtube/v3';

/**
 * Quota units per call. Since 2026-06-01 YouTube counts `search.list` apart: 100 calls a day of its own, while the
 * other calls share 10,000 units. A search stays 100 units here, so that a budget of 9,000 means 90 searches.
 */
export const YOUTUBE_UNIT_COST = { searchList: 100, videosList: 1, failedCall: 1 } as const;

export type ProviderUsageListener = (endpoint: string, units: number, ok: boolean) => void;

export interface YouTubeProviderOptions {
  /** API key from the environment. Without it the provider reports `configured: false`. */
  apiKey: string | undefined;
  /** Countries the API accepts as `regionCode`; other countries are searched without one. */
  regionCodes?: readonly string[];
  /** Called after every HTTP call with the quota units it cost (for the usage dashboard). */
  onUsage?: ProviderUsageListener;
  fetch?: typeof fetch;
  timeoutMs?: number;
  baseUrl?: string;
}

/** "PT3M33S" → 213. Unknown or zero lengths (live broadcasts report "P0D") give null. */
export function parseIsoDuration(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if (!match) return null;
  const [weeks, days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0)) as [number, number, number, number, number];
  const total = ((weeks * 7 + days) * 24 + hours) * 3600 + minutes * 60 + seconds;
  return total > 0 ? total : null;
}

/** Real YouTube video ids are exactly 11 characters. */
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');
const countryList = (value: unknown): string[] | null =>
  Array.isArray(value) ? value.filter((code): code is string => typeof code === 'string' && /^[A-Za-z]{2}$/.test(code)).map((code) => code.toUpperCase()) : null;

/** Map one `videos.list` item to a RawVideo; private or malformed items are dropped. */
export function toRawVideo(item: unknown): RawVideo | null {
  if (!isObject(item) || typeof item.id !== 'string' || !YOUTUBE_ID.test(item.id)) return null;
  const snippet = isObject(item.snippet) ? item.snippet : {};
  const status = isObject(item.status) ? item.status : {};
  const content = isObject(item.contentDetails) ? item.contentDetails : {};
  const statistics = isObject(item.statistics) ? item.statistics : {};
  const restriction = isObject(content.regionRestriction) ? content.regionRestriction : {};
  if (status.privacyStatus === 'private') return null;
  const views = Number(statistics.viewCount);
  return {
    videoId: item.id,
    title: text(snippet.title, 300),
    channelId: text(snippet.channelId, 64),
    channelTitle: text(snippet.channelTitle, 200),
    durationSec: parseIsoDuration(content.duration),
    embeddable: typeof status.embeddable === 'boolean' ? status.embeddable : null,
    blockedIn: countryList(restriction.blocked),
    allowedIn: countryList(restriction.allowed),
    viewCount: typeof statistics.viewCount === 'string' && Number.isFinite(views) ? views : null,
    live: snippet.liveBroadcastContent === 'live' || snippet.liveBroadcastContent === 'upcoming',
  };
}

/** Machine-readable reasons of a Google API error body (old and new error formats). */
export function youtubeErrorReasons(body: unknown): string[] {
  const error = isObject(body) && isObject(body.error) ? body.error : null;
  if (!error) return [];
  const reasons: string[] = [];
  if (typeof error.status === 'string') reasons.push(error.status);
  for (const list of [error.errors, error.details]) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) if (isObject(entry) && typeof entry.reason === 'string') reasons.push(entry.reason);
  }
  return reasons;
}

const QUOTA_REASONS = new Set(['quotaExceeded', 'dailyLimitExceeded', 'dailyLimitExceededUnreg']);
const RATE_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'RATE_LIMIT_EXCEEDED']);
const KEY_REASONS = new Set([
  'API_KEY_INVALID', 'keyInvalid', 'keyExpired', 'API_KEY_EXPIRED', 'accessNotConfigured', 'SERVICE_DISABLED', 'API_KEY_SERVICE_BLOCKED',
  'API_KEY_HTTP_REFERRER_BLOCKED', 'API_KEY_IP_ADDRESS_BLOCKED', 'API_KEY_ANDROID_APP_BLOCKED', 'API_KEY_IOS_APP_BLOCKED', 'ipRefererBlocked',
  'ACCESS_DENIED', 'PERMISSION_DENIED', 'UNAUTHENTICATED',
]);

export type YouTubeFailure = 'not_configured' | 'quota' | 'rate' | 'region' | 'chart' | 'upstream';

/** Classify an error response of the YouTube Data API. */
export function classifyYouTubeError(status: number, body: unknown): YouTubeFailure {
  const reasons = youtubeErrorReasons(body);
  if (reasons.some((reason) => QUOTA_REASONS.has(reason))) return 'quota';
  if (reasons.some((reason) => RATE_REASONS.has(reason)) || status === 429) return 'rate';
  if (reasons.some((reason) => KEY_REASONS.has(reason)) || status === 401 || status === 403) return 'not_configured';
  if (reasons.includes('videoChartNotFound')) return 'chart';
  if (status === 400) {
    const error = isObject(body) && isObject(body.error) ? body.error : {};
    const locations = Array.isArray(error.errors) ? error.errors.map((entry) => (isObject(entry) ? String(entry.location ?? '') : '')) : [];
    if (reasons.some((reason) => /region/i.test(reason)) || locations.includes('regionCode') || /region ?code/i.test(text(error.message, 300))) return 'region';
  }
  return 'upstream';
}

function failure(kind: Exclude<YouTubeFailure, 'region' | 'chart'> | 'network' | 'timeout', status: number, body: unknown): AppError {
  // The diagnostic part goes into `cause` (server log only); browsers get the code and a plain message.
  const error = isObject(body) && isObject(body.error) ? body.error : {};
  const cause = { provider: 'youtube', status, reasons: youtubeErrorReasons(body), upstream: scrubSecrets(text(error.message, 300)) };
  switch (kind) {
    case 'not_configured':
      return new AppError(SEARCH_ERRORS.SEARCH_PROVIDER_NOT_CONFIGURED, 'The search provider rejected the API key or is not enabled', { module: 'M02', status: 503, cause });
    case 'quota':
      return new AppError(SEARCH_ERRORS.SEARCH_QUOTA_EXCEEDED, 'The search provider quota is used up for today', { module: 'M02', status: 503, cause });
    case 'rate':
      return new AppError(SEARCH_ERRORS.SEARCH_PROVIDER_ERROR, 'The search provider is rate limiting requests', { module: 'M02', status: 503, retryable: true, cause });
    case 'timeout':
      return new AppError(SEARCH_ERRORS.SEARCH_PROVIDER_ERROR, 'The search provider did not answer in time', { module: 'M02', status: 504, retryable: true, cause });
    case 'network':
      return new AppError(SEARCH_ERRORS.SEARCH_PROVIDER_ERROR, 'The search provider could not be reached', { module: 'M02', status: 502, retryable: true, cause });
    default:
      return new AppError(SEARCH_ERRORS.SEARCH_PROVIDER_ERROR, `The search provider answered with an error (${status})`, { module: 'M02', status: 502, retryable: status >= 500, cause });
  }
}

const VIDEO_FIELDS =
  'items(id,snippet(title,channelId,channelTitle,liveBroadcastContent),contentDetails(duration,regionRestriction),status(embeddable,privacyStatus),statistics(viewCount))';
const VIDEO_PARTS = 'snippet,contentDetails,status,statistics';

/**
 * YouTube Data API v3 search provider (work order §4.2 — the default provider).
 *
 *  - `search.list` finds video ids (embeddable videos only), `videos.list` supplies titles,
 *    lengths, embedding and regional restrictions;
 *  - the API key travels in the `X-Goog-Api-Key` header, never in a URL, a log or an error;
 *  - only metadata is requested — nothing is downloaded or extracted from YouTube.
 */
export function createYouTubeProvider(options: YouTubeProviderOptions): SearchProvider {
  const apiKey = options.apiKey?.trim() || undefined;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const baseUrl = (options.baseUrl ?? YOUTUBE_API_BASE).replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 8000;
  const regions = options.regionCodes ? new Set(options.regionCodes.map((code) => code.toUpperCase())) : null;
  const report: ProviderUsageListener = (endpoint, units, ok) => {
    try {
      options.onUsage?.(endpoint, units, ok);
    } catch {
      // Usage accounting must never break a search.
    }
  };

  const regionFor = (code: string | null) => {
    const upper = code?.toUpperCase();
    return upper && /^[A-Z]{2}$/.test(upper) && (!regions || regions.has(upper)) ? upper : null;
  };

  /** One GET call. Resolves with the JSON body, or `{ failed }` for the two recoverable cases. */
  async function call(endpoint: 'search' | 'videos' | 'channels' | 'playlistItems', label: string, cost: number, params: Record<string, string>, signal: AbortSignal | undefined): Promise<{ body: Json; units: number } | { failed: 'region' | 'chart'; units: number }> {
    if (!apiKey) throw new AppError(SEARCH_ERRORS.SEARCH_PROVIDER_NOT_CONFIGURED, 'YOUTUBE_API_KEY is not set', { module: 'M02', status: 503 });
    const url = new URL(`${baseUrl}/${endpoint}`);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    let response: Response | null = null;
    // D-200: a look-up of 1 unit that got no answer is asked once more (the first call after the server woke up is often
    // too slow). Not a search: 100 units may be gone although no answer came.
    for (let tries = endpoint === 'search' ? 1 : 2; !response; ) {
      const timeout = AbortSignal.timeout(timeoutMs);
      try {
        response = await fetchImpl(url, {
          headers: { 'X-Goog-Api-Key': apiKey, Accept: 'application/json' },
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch (error) {
        if (signal?.aborted) throw error; // the caller gave up — not a provider failure
        report(label, 0, false);
        tries -= 1;
        if (tries === 0) throw failure(timeout.aborted ? 'timeout' : 'network', 0, null);
      }
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (response.ok && isObject(body)) {
      report(label, cost, true);
      return { body, units: cost };
    }
    const kind = response.ok ? 'upstream' : classifyYouTubeError(response.status, body);
    // Rejected calls still count (a search as one of the day's searches), except when the key or the quota itself is the problem.
    const units = kind === 'not_configured' || kind === 'quota' ? 0 : endpoint === 'search' ? YOUTUBE_UNIT_COST.searchList : YOUTUBE_UNIT_COST.failedCall;
    report(label, units, false);
    if (kind === 'region' || kind === 'chart') return { failed: kind, units };
    throw failure(kind, response.status, body);
  }

  async function fetchDetails(ids: readonly string[], signal: AbortSignal | undefined): Promise<ProviderResult> {
    const wanted = [...new Set(ids.filter((id) => YOUTUBE_ID.test(id)))];
    const byId = new Map<string, RawVideo>();
    let units = 0;
    for (let i = 0; i < wanted.length; i += 50) {
      const result = await call('videos', 'videos.list', YOUTUBE_UNIT_COST.videosList, { part: VIDEO_PARTS, id: wanted.slice(i, i + 50).join(','), fields: VIDEO_FIELDS }, signal);
      units += result.units;
      if ('failed' in result) continue;
      for (const item of Array.isArray(result.body.items) ? result.body.items : []) {
        const video = toRawVideo(item);
        if (video) byId.set(video.videoId, video);
      }
    }
    // Keep the order the ids were given in (the provider's relevance order).
    return { videos: wanted.flatMap((id) => byId.get(id) ?? []), units };
  }

  return {
    id: 'youtube',
    configured: !!apiKey,
    cost: { search: YOUTUBE_UNIT_COST.searchList + YOUTUBE_UNIT_COST.videosList, videos: YOUTUBE_UNIT_COST.videosList, popular: YOUTUBE_UNIT_COST.videosList, channelPage: YOUTUBE_UNIT_COST.searchList + YOUTUBE_UNIT_COST.videosList, uploadsPage: 3 * YOUTUBE_UNIT_COST.videosList },

    async search(params: ProviderSearchParams, signal?: AbortSignal): Promise<ProviderResult> {
      const base: Record<string, string> = {
        part: 'snippet',
        type: 'video',
        videoEmbeddable: 'true',
        maxResults: String(clamp(Math.floor(params.maxResults) || 25, 1, 50)),
        q: params.query,
        fields: 'items(id(videoId))',
        ...(params.channelId ? { channelId: params.channelId } : {}),
      };
      const region = regionFor(params.regionCode);
      let units = 0;
      let found = await call('search', 'search.list', YOUTUBE_UNIT_COST.searchList, region ? { ...base, regionCode: region } : base, signal);
      units += found.units;
      if ('failed' in found && found.failed === 'region' && region) {
        // The API does not know this country: search again without a regional preference.
        found = await call('search', 'search.list', YOUTUBE_UNIT_COST.searchList, base, signal);
        units += found.units;
      }
      if ('failed' in found) throw failure('upstream', 400, null);
      const ids: string[] = [];
      for (const item of Array.isArray(found.body.items) ? found.body.items : []) {
        const id = isObject(item) && isObject(item.id) ? item.id.videoId : null;
        if (typeof id === 'string') ids.push(id);
      }
      if (ids.length === 0) return { videos: [], units };
      const details = await fetchDetails(ids, signal);
      return { videos: details.videos, units: units + details.units };
    },

    videos(ids: readonly string[], signal?: AbortSignal): Promise<ProviderResult> {
      return fetchDetails(ids, signal);
    },

    async popular(regionCode: string | null, maxResults: number, signal?: AbortSignal): Promise<ProviderResult> {
      const region = regionFor(regionCode);
      const params: Record<string, string> = {
        part: VIDEO_PARTS,
        chart: 'mostPopular',
        videoCategoryId: '10', // Music
        maxResults: String(clamp(Math.floor(maxResults) || 12, 1, 50)),
        fields: VIDEO_FIELDS,
      };
      if (region) params.regionCode = region;
      const result = await call('videos', 'videos.list(chart)', YOUTUBE_UNIT_COST.videosList, params, signal);
      // No music chart for this country: an empty list, not an error.
      if ('failed' in result) return { videos: [], units: result.units };
      const videos: RawVideo[] = [];
      for (const item of Array.isArray(result.body.items) ? result.body.items : []) {
        const video = toRawVideo(item);
        if (video) videos.push(video);
      }
      return { videos, units: result.units };
    },

    async channelTop(channelId: string, maxResults: number, signal?: AbortSignal): Promise<ProviderResult> {
      const want = clamp(Math.floor(maxResults) || 50, 1, 100);
      const ids: string[] = [];
      let units = 0;
      let pageToken: string | null = null;
      // `search.list` gives at most 50 ids a page; every video of the channel is listed, whether
      // or not its owner allows embedding (that is what the playback test is about).
      for (let page = 0; page < 2 && ids.length < want; page += 1) {
        const params: Record<string, string> = { part: 'snippet', type: 'video', channelId, order: 'viewCount', maxResults: '50', fields: 'nextPageToken,items(id(videoId))' };
        if (pageToken) params.pageToken = pageToken;
        const found = await call('search', 'search.list(channel)', YOUTUBE_UNIT_COST.searchList, params, signal);
        units += found.units;
        if ('failed' in found) throw failure('upstream', 400, null);
        const items = Array.isArray(found.body.items) ? found.body.items : [];
        for (const item of items) {
          const id = isObject(item) && isObject(item.id) ? item.id.videoId : null;
          if (typeof id === 'string' && !ids.includes(id)) ids.push(id);
        }
        pageToken = typeof found.body.nextPageToken === 'string' ? found.body.nextPageToken : null;
        if (!pageToken || items.length === 0) break;
      }
      if (ids.length === 0) return { videos: [], units };
      const details = await fetchDetails(ids.slice(0, want), signal);
      return { videos: details.videos, units: units + details.units };
    },

    async channelUploads(channelId: string, maxResults: number, signal?: AbortSignal, from = 0): Promise<ProviderResult & { channelTitle: string; end: boolean }> {
      // The list is paged from the newest; an older part costs the pages in front of it (1 unit each).
      const want = clamp(Math.floor(maxResults) || 50, 1, 100_000);
      const skip = clamp(Math.floor(from) || 0, 0, want - 1);
      // The channel's "uploads" playlist is named by the channel itself (channels.list, 1 unit).
      const channel = await call('channels', 'channels.list', YOUTUBE_UNIT_COST.videosList, { part: 'snippet,contentDetails', id: channelId, fields: 'items(snippet(title),contentDetails(relatedPlaylists(uploads)))' }, signal);
      let units = channel.units;
      if ('failed' in channel) throw failure('upstream', 400, null);
      const item = Array.isArray(channel.body.items) ? channel.body.items[0] : null;
      const channelTitle = isObject(item) && isObject(item.snippet) ? text(item.snippet.title, 200) : '';
      const related = isObject(item) && isObject(item.contentDetails) && isObject(item.contentDetails.relatedPlaylists) ? item.contentDetails.relatedPlaylists : null;
      const playlistId = related && typeof related.uploads === 'string' ? related.uploads : '';
      if (!playlistId) return { videos: [], units, channelTitle, end: true };
      const ids: string[] = [];
      let pageToken: string | null = null;
      let end = false;
      while (ids.length < want) {
        const params: Record<string, string> = { part: 'contentDetails', playlistId, maxResults: '50', fields: 'nextPageToken,items(contentDetails(videoId))' };
        if (pageToken) params.pageToken = pageToken;
        const found = await call('playlistItems', 'playlistItems.list', YOUTUBE_UNIT_COST.videosList, params, signal);
        units += found.units;
        if ('failed' in found) break;
        const items = Array.isArray(found.body.items) ? found.body.items : [];
        for (const entry of items) {
          const id = isObject(entry) && isObject(entry.contentDetails) ? entry.contentDetails.videoId : null;
          if (typeof id === 'string' && !ids.includes(id)) ids.push(id);
        }
        pageToken = typeof found.body.nextPageToken === 'string' ? found.body.nextPageToken : null;
        if (!pageToken || items.length === 0) {
          end = true;
          break;
        }
      }
      if (ids.length <= skip) return { videos: [], units, channelTitle, end };
      const details = await fetchDetails(ids.slice(skip, want), signal);
      return { videos: details.videos, units: units + details.units, channelTitle, end };
    },

    async channelTitles(channelId: string, pages: number, from = '', signal?: AbortSignal) {
      const channel = await call('channels', 'channels.list', YOUTUBE_UNIT_COST.videosList, { part: 'contentDetails', id: channelId, fields: 'items(contentDetails(relatedPlaylists(uploads)))' }, signal);
      if ('failed' in channel) throw failure('upstream', 400, null);
      let units = channel.units;
      const item = Array.isArray(channel.body.items) ? channel.body.items[0] : null;
      const related = isObject(item) && isObject(item.contentDetails) && isObject(item.contentDetails.relatedPlaylists) ? item.contentDetails.relatedPlaylists : null;
      const playlistId = related && typeof related.uploads === 'string' ? related.uploads : '';
      const titles: Array<{ videoId: string; title: string }> = [];
      let next = from;
      for (let page = 0; playlistId && page < pages; page += 1) {
        const params: Record<string, string> = { part: 'snippet', playlistId, maxResults: '50', fields: 'nextPageToken,items(snippet(title,resourceId(videoId)))' };
        if (next) params.pageToken = next;
        const found = await call('playlistItems', 'playlistItems.list', YOUTUBE_UNIT_COST.videosList, params, signal);
        units += found.units;
        if ('failed' in found) throw failure('upstream', 400, null);
        const items = Array.isArray(found.body.items) ? found.body.items : [];
        for (const entry of items) {
          if (!isObject(entry) || !isObject(entry.snippet) || !isObject(entry.snippet.resourceId)) continue;
          const id = entry.snippet.resourceId.videoId;
          if (typeof id === 'string' && YOUTUBE_ID.test(id)) titles.push({ videoId: id, title: text(entry.snippet.title, 300) });
        }
        next = items.length > 0 && typeof found.body.nextPageToken === 'string' ? found.body.nextPageToken : '';
        if (!next) break;
      }
      return { titles, next: playlistId ? next : '', units };
    },

    async channelForHandle(handle: string, signal?: AbortSignal): Promise<{ channelId: string; units: number }> {
      const name = handle.trim().replace(/^@?/, '@');
      const found = await call('channels', 'channels.list', YOUTUBE_UNIT_COST.videosList, { part: 'id', forHandle: name, fields: 'items(id)' }, signal);
      if ('failed' in found) return { channelId: '', units: found.units };
      const item = Array.isArray(found.body.items) ? found.body.items[0] : null;
      const id = isObject(item) && typeof item.id === 'string' ? item.id : '';
      return { channelId: /^UC[A-Za-z0-9_-]{6,30}$/.test(id) ? id : '', units: found.units };
    },
  };
}
