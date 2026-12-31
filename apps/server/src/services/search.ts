import { createHash } from 'node:crypto';
import {
  danceOtherQuery,
  danceSoloQuery,
  musicVideoQuery,
  pickMusicVideos,
  danceVideoQuery,
  exclusionReason,
  pickDanceVideos,
  catalogNumber,
  isShortsPiece,
  popularSongs,
  songFit,
  groupVersions,
  profileFor,
  quickSearchProfile,
  rankVideos,
  CATALOG_MATCHES_MAX,
  runSearch,
  sanitizeQuery,
  scoreVideos,
  SEARCH_ERRORS,
  nameVariants,
  toVideo,
  type KeywordProfile,
  playbackStatus,
  type PlaybackLookup,
  type ProviderResult,
  type RawVideo,
  type ScoredVideo,
  type SearchApiResult,
  type SearchProvider,
  type SearchRules,
  type StepResult,
  type VideoLookup,
} from '@gk/search';
import type { PublicSearchStatus, SearchState } from '@gk/settings';
import { AppError, isVideoId, type Video } from '@gk/shared-types';
import type { Db } from '../db';
import { currentWork, inLastHours, isProgramWork, type ApiUsageService, type QuotaPool } from './api-usage';
import type { ErrorLogService } from './error-log';
import type { KaraokeGateService } from './karaoke-gate';
import type { SettingsService } from './settings';

/** Body of `GET /api/search` (shared with the browser: `@gk/search/api`). */
export type SearchResponse = SearchApiResult;
export type { VideoLookup };

export interface HomeResponse {
  country: string | null;
  /** Quick searches in the screen language (the country's own when they are in that language). */
  quickSearches: string[];
  /** Popular music videos of the country (empty when the provider cannot be asked). */
  popular: Video[];
  search: PublicSearchStatus;
}

export interface SearchAdminStatus {
  provider: string;
  configured: boolean;
  state: SearchState;
  /** Why the provider is paused, when it is. */
  pausedReason: string | null;
  pausedUntil: string | null;
  /** Units of the searches; look-ups are counted apart (D-202). The budget holds for each of the two. */
  unitsToday: number;
  lookupUnitsToday: number;
  dailyUnitBudget: number;
  costPerSearchCall: number;
  cache: { entries: number; ttlHours: number };
}

export interface SearchServiceDeps {
  db: Db;
  settings: SettingsService;
  apiUsage: ApiUsageService;
  errorLog: ErrorLogService;
  provider: SearchProvider;
  /** Videos of the reviewed channels whose title matches a query: they join every search, and answer alone while the provider cannot be asked. */
  catalog?: (query: string) => RawVideo[];
  /** Every video a search returned (the review engine lists those of registered channels). */
  onVideos?: (videos: readonly RawVideo[]) => void;
  /** D-193: a singer's or song's name in other scripts. */
  spellings?: (name: string) => string[];
  /** D-185: an announcement, contest or the like of a karaoke channel: never offered as a song. */
  isNotice?: (video: RawVideo) => boolean;
  /** D-231: whether a video may be used as a karaoke video by the program. Absent: not asked. */
  gate?: Pick<KaraokeGateService, 'fit'>;
  /** D-241: songs are searched for in this channel only. */
  karaokeChannelId?: string | undefined;
  now: () => number;
  /** What real players reported for a video or its channel (M03); absent = nothing is known. */
  playback?: PlaybackLookup;
  /** Labels a video added by link when the provider cannot be asked (YouTube oEmbed). */
  describeByLink?: (videoId: string) => Promise<{ title: string; channelTitle: string } | null>;
}

const MINUTE = 60_000;
const NOT_CONFIGURED_PAUSE_MS = 5 * MINUTE;
const QUOTA_PAUSE_MS = 30 * MINUTE;
const MAX_CACHE_ROWS = 20_000;
/** How often expired answers are removed when nobody is searching. */
const CACHE_PRUNE_INTERVAL_MS = 60 * MINUTE;
/** For a video the user picked by link only playability counts, not the operator's search filters. */
const hardRulesOnly = (rules: SearchRules): SearchRules => ({ ...rules, excludeKeywords: [], excludeChannels: [], minDurationSec: 0, maxDurationSec: Number.MAX_SAFE_INTEGER });

/** Popular music is read again after this long. It is kept, and shown, until a newer reading replaces it. */
const POPULAR_FRESH_MS = 3 * 60 * MINUTE;
const POPULAR_TICK_MS = 30 * MINUTE;
/** Provider data is not kept longer unrefreshed. */
const POPULAR_KEEP_MS = 30 * 86_400_000;
const POPULAR_VIDEOS = 50;
const POPULAR_ON_HOME = 12;
/** YouTube knows no such country: the nearest chart in its language, not the one of the USA. */
const POPULAR_NEAREST: Readonly<Record<string, string>> = { CN: 'TW', MO: 'HK' };
/** Countries whose popular music is read ahead of the first visitor, besides those with a keyword profile. */
const POPULAR_AHEAD = ['US', 'GB', 'CA', 'AU', 'SG', 'MY'];

interface Popular {
  videos: RawVideo[];
  at: number;
}

/** D-210: of the day's searches this part is the visitors'; what the site does by itself never takes it. */
const VISITOR_SHARE = 1 / 3;
/** In the last hours of the day the program may use what visitors left, but for this part. */
const VISITOR_SHARE_LAST_HOURS = 1 / 9;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const stringList = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : null);

/** Read a cached provider answer defensively — a damaged row counts as a miss. */
export function reviveRawVideos(payload: unknown): RawVideo[] | null {
  if (!Array.isArray(payload)) return null;
  const videos: RawVideo[] = [];
  for (const item of payload) {
    if (!isObject(item) || !isVideoId(item.videoId) || typeof item.title !== 'string') return null;
    videos.push({
      videoId: item.videoId,
      title: item.title,
      channelId: typeof item.channelId === 'string' ? item.channelId : '',
      channelTitle: typeof item.channelTitle === 'string' ? item.channelTitle : '',
      durationSec: typeof item.durationSec === 'number' && Number.isFinite(item.durationSec) ? item.durationSec : null,
      embeddable: typeof item.embeddable === 'boolean' ? item.embeddable : null,
      blockedIn: stringList(item.blockedIn),
      allowedIn: stringList(item.allowedIn),
      viewCount: typeof item.viewCount === 'number' && Number.isFinite(item.viewCount) ? item.viewCount : null,
      live: item.live === true,
    });
  }
  return videos;
}

/**
 * M02 on the server: runs searches through the configured provider with
 *  - a time-limited cache of provider answers (so repeated searches cost no quota),
 *  - a daily quota budget, checked before every provider call,
 *  - a pause after "key rejected" / "quota exceeded" answers instead of hammering the provider,
 *  - usage accounting and one error-log entry per problem.
 * Ranking and exclusion always use the operator's current rules, also for cached answers.
 */
export class SearchService {
  /** One entry for each allowance: searches used up do not stop look-ups. */
  private readonly paused = new Map<QuotaPool, { reason: 'not_configured' | 'quota_exceeded'; until: number }>();
  private readonly inflight = new Map<string, Promise<RawVideo[]>>();
  private readonly lastLogged = new Map<string, number>();
  private readonly linkLabels = new Map<string, { title: string; channelTitle: string } | null>();
  private writesSincePrune = 0;
  private keptForSets = 0;
  /** Channel of the videos this server listed lately — a playback report often knows only the video id. */
  private readonly channels = new Map<string, string>();

  constructor(private readonly deps: SearchServiceDeps) {}

  get provider(): SearchProvider {
    return this.deps.provider;
  }

  private async config(): Promise<{ rules: SearchRules; profiles: KeywordProfile[] }> {
    const [rules, profiles] = await Promise.all([this.deps.settings.get('search.rules'), this.deps.settings.get('search.keywordProfiles')]);
    return { rules, profiles: profiles.profiles };
  }

  private pauseOf(pool: QuotaPool): { reason: 'not_configured' | 'quota_exceeded'; until: number } | null {
    const paused = this.paused.get(pool);
    return paused && paused.until > this.deps.now() ? paused : null;
  }

  /**
   * Whether calls of this cost still fit into the day's budget. The budget holds for searches and for
   * look-ups, each on its own. This is the one place that keeps the visitors' part of the searches
   * (D-210): whatever the site does by itself stops before it, also work that never asked `spare`.
   * `share`: how much of the program's own part this work may use. `forSet`: it is the music video of a
   * finished dance, which the searches kept by `keepForSets` are for (D-243).
   */
  private fits(cost: number, pool: QuotaPool, rules: SearchRules, { share = 1, forSet = false, program = isProgramWork(currentWork()) }: { share?: number; forSet?: boolean; program?: boolean } = {}): boolean {
    const { provider, apiUsage } = this.deps;
    const used = apiUsage.unitsToday(provider.id, pool);
    if (!program || pool === 'lookup') return used + cost <= rules.dailyUnitBudget * share;
    const kept = rules.dailyUnitBudget * this.visitorShare();
    // What visitors searched came out of their own part first.
    const byVisitors = Math.min(kept, apiUsage.visitorSearchesToday(provider.id) * provider.cost.search);
    const own = rules.dailyUnitBudget - kept;
    const after = used - byVisitors + cost;
    return after <= own * share && after + (forSet ? 0 : this.keptForSets * provider.cost.search) <= own;
  }

  /** D-243: so many of the program's searches are kept for music videos of finished dances; no other work of the program takes them. */
  keepForSets(searches: number): void {
    this.keptForSets = Math.max(0, Math.ceil(searches));
  }

  /** The visitors' part of the day's searches. Shortly before the day ends what they left is of no more use to them. */
  private visitorShare(): number {
    const now = this.deps.now();
    return inLastHours(now) ? VISITOR_SHARE_LAST_HOURS : VISITOR_SHARE;
  }

  private state(rules: SearchRules): SearchState {
    const { provider } = this.deps;
    if (!provider.configured) return 'not_configured';
    const paused = this.pauseOf('search');
    if (paused) return paused.reason;
    if (!this.fits(provider.cost.search, 'search', rules)) return 'quota_exceeded';
    return 'ready';
  }

  /** What the browser is told up front (the search API's error codes remain the source of truth). */
  async publicStatus(): Promise<PublicSearchStatus> {
    const { rules } = await this.config();
    return { state: this.state(rules), sample: this.deps.provider.id === 'fixture' };
  }

  async adminStatus(): Promise<SearchAdminStatus> {
    const { rules } = await this.config();
    const { provider, apiUsage, db, now } = this.deps;
    const paused = this.pauseOf('search') ?? this.pauseOf('lookup');
    let entries = 0;
    try {
      entries = (await db.query<{ count: number }>('SELECT count(*)::int AS count FROM search_cache WHERE expires_at > $1 AND endpoint <> $2', [new Date(now()), 'popular']))[0]?.count ?? 0;
    } catch {
      entries = 0;
    }
    return {
      provider: provider.id,
      configured: provider.configured,
      state: this.state(rules),
      pausedReason: paused?.reason ?? null,
      pausedUntil: paused ? new Date(paused.until).toISOString() : null,
      unitsToday: apiUsage.unitsToday(provider.id, 'search'),
      lookupUnitsToday: apiUsage.unitsToday(provider.id, 'lookup'),
      dailyUnitBudget: rules.dailyUnitBudget,
      costPerSearchCall: provider.cost.search,
      cache: { entries, ttlHours: rules.cacheTtlHours },
    };
  }

  // ---- cache ---------------------------------------------------------------------------------

  private cacheKey(endpoint: string, params: unknown): string {
    return createHash('sha256').update(JSON.stringify([this.deps.provider.id, endpoint, params])).digest('hex');
  }

  private async readCache(key: string): Promise<RawVideo[] | null> {
    try {
      const rows = await this.deps.db.query<{ payload: unknown }>('SELECT payload FROM search_cache WHERE key = $1 AND expires_at > $2', [key, new Date(this.deps.now())]);
      return rows[0] ? reviveRawVideos(rows[0].payload) : null;
    } catch {
      return null; // The cache is an optimisation; a database hiccup must not fail the search.
    }
  }

  private async writeCache(key: string, endpoint: string, videos: RawVideo[], ttlMs: number): Promise<void> {
    const now = this.deps.now();
    try {
      await this.deps.db.query(
        `INSERT INTO search_cache (key, provider, endpoint, payload, created_at, expires_at) VALUES ($1, $2, $3, $4::jsonb, $5, $6)
         ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at`,
        [key, this.deps.provider.id, endpoint, JSON.stringify(videos), new Date(now), new Date(now + ttlMs)],
      );
      if (++this.writesSincePrune >= 50) {
        this.writesSincePrune = 0;
        await this.prune();
      }
    } catch {
      // see readCache
    }
  }

  /** Remove expired answers, and the oldest ones when the table grows too large. */
  async prune(): Promise<void> {
    const { db, now } = this.deps;
    await db.query('DELETE FROM search_cache WHERE expires_at <= $1', [new Date(now())]);
    const count = (await db.query<{ count: number }>('SELECT count(*)::int AS count FROM search_cache'))[0]?.count ?? 0;
    if (count > MAX_CACHE_ROWS) {
      await db.query('DELETE FROM search_cache WHERE key IN (SELECT key FROM search_cache WHERE endpoint <> \'popular\' ORDER BY created_at ASC LIMIT $1)', [count - MAX_CACHE_ROWS + Math.floor(MAX_CACHE_ROWS / 10)]);
    }
  }

  /**
   * Clean-up that must not depend on traffic: expired answers are removed now and then on a timer,
   * so stored provider data does not outlive its cache time on a quiet service (the cache time is
   * capped at 30 days for that reason). Returns the function that stops the timer.
   */
  startMaintenance(options: { intervalMs?: number; onError?: (error: unknown) => void } = {}): () => void {
    const run = (): void => {
      this.prune().catch((error: unknown) => options.onError?.(error));
    };
    run();
    const timer = setInterval(run, options.intervalMs ?? CACHE_PRUNE_INTERVAL_MS);
    timer.unref();
    return () => clearInterval(timer);
  }

  /** Forgets the stored searches. Popular music stays until it could be read again: it is only marked as old. */
  async clearCache(): Promise<number> {
    const { db } = this.deps;
    await db.query("UPDATE search_cache SET created_at = $1 WHERE endpoint = 'popular'", [new Date(0)]);
    const rows = await db.query<{ key: string }>("DELETE FROM search_cache WHERE endpoint <> 'popular' RETURNING key");
    return rows.length;
  }

  // ---- provider calls ------------------------------------------------------------------------

  private notConfigured(): AppError {
    return new AppError(SEARCH_ERRORS.SEARCH_PROVIDER_NOT_CONFIGURED, 'Song search is not connected to a provider', { module: 'M02', status: 503 });
  }

  private quotaExceeded(): AppError {
    return new AppError(SEARCH_ERRORS.SEARCH_QUOTA_EXCEEDED, 'The daily search quota is used up', { module: 'M02', status: 503 });
  }

  /**
   * A provider call outside the search cache (review engine), behind the same guards: nothing is
   * called without a provider, while it is paused, or past the daily budget. `pool`: whose allowance
   * it takes; a call that contains a search is one of 'search'.
   */
  async direct<T>(cost: number, call: (provider: SearchProvider) => Promise<T>, pool: QuotaPool = 'lookup'): Promise<{ ok: true; value: T } | { ok: false; reason: 'not_configured' | 'paused' | 'budget' }> {
    const { rules } = await this.config();
    const { provider } = this.deps;
    if (!provider.configured) return { ok: false, reason: 'not_configured' };
    if (this.pauseOf(pool)) return { ok: false, reason: 'paused' };
    if (!this.fits(cost, pool, rules)) return { ok: false, reason: 'budget' };
    try {
      const value = await call(provider);
      this.paused.delete(pool);
      return { ok: true, value };
    } catch (error) {
      this.noteFailure(error, pool);
      throw error;
    }
  }

  /** D-168 — whether the program may spend this much by itself: never the visitors' part (D-210), and of its own part at most `share`. `forSet`: see `keepForSets`. */
  async spare(cost: number, share: number, pool: QuotaPool = 'search', forSet = false): Promise<boolean> {
    const { rules } = await this.config();
    if (!this.deps.provider.configured || this.pauseOf(pool)) return false;
    return this.fits(cost, pool, rules, { share, forSet, program: true });
  }

  get searchCost(): number {
    return this.deps.provider.cost.search;
  }

  get providerInfo(): { id: string; configured: boolean; uploadsPageCost: number; videosCost: number } {
    const { provider } = this.deps;
    return { id: provider.id, configured: provider.configured, uploadsPageCost: provider.cost.uploadsPage, videosCost: provider.cost.videos };
  }

  /** Remember provider answers that make further calls pointless for a while, and log them once. */
  private noteFailure(error: unknown, pool: QuotaPool): void {
    if (!(error instanceof AppError)) return;
    const now = this.deps.now();
    if (error.code === SEARCH_ERRORS.SEARCH_PROVIDER_NOT_CONFIGURED) for (const each of ['search', 'lookup'] as const) this.paused.set(each, { reason: 'not_configured', until: now + NOT_CONFIGURED_PAUSE_MS });
    if (error.code === SEARCH_ERRORS.SEARCH_QUOTA_EXCEEDED) this.paused.set(pool, { reason: 'quota_exceeded', until: now + QUOTA_PAUSE_MS });
    const last = this.lastLogged.get(error.code) ?? 0;
    if (now - last < 10 * MINUTE) return;
    this.lastLogged.set(error.code, now);
    void this.deps.errorLog.record({ source: 'server', level: 'error', module: 'M02', code: error.code, message: error.message, context: { provider: this.deps.provider.id, detail: error.cause ?? null } });
  }

  /**
   * One provider call behind the cache. Returns 'budget' when the call was not made because the
   * daily budget is used up; throws an AppError when the provider is unavailable or failed.
   */
  private async cachedCall(endpoint: string, params: unknown, rules: SearchRules, cost: number, call: () => Promise<ProviderResult>, admit?: () => boolean, useCache = true, forSet = false): Promise<StepResult | 'budget'> {
    const { provider } = this.deps;
    // Every other call contains a search.
    const pool: QuotaPool = endpoint === 'videos' || endpoint === 'popular' ? 'lookup' : 'search';
    const key = this.cacheKey(endpoint, params);
    const ttlMs = useCache ? rules.cacheTtlHours * 3_600_000 : 0;
    if (ttlMs > 0) {
      const hit = await this.readCache(key);
      if (hit) return { videos: hit, cached: true };
    }
    const running = this.inflight.get(key);
    if (running) return { videos: await running, cached: true };

    if (!provider.configured) throw this.notConfigured();
    const paused = this.pauseOf(pool);
    if (paused) throw paused.reason === 'quota_exceeded' ? this.quotaExceeded() : this.notConfigured();
    if (!this.fits(cost, pool, rules, { forSet })) return 'budget';
    if (admit && !admit()) return 'budget';

    const request = (async () => {
      const result = await call();
      if (ttlMs > 0) await this.writeCache(key, endpoint, result.videos, ttlMs);
      return result.videos;
    })();
    this.inflight.set(key, request);
    try {
      const videos = await request;
      this.paused.delete(pool);
      return { videos, cached: false };
    } catch (error) {
      this.noteFailure(error, pool);
      throw error;
    } finally {
      this.inflight.delete(key);
    }
  }

  private songsOnly(videos: RawVideo[]): RawVideo[] {
    const { isNotice } = this.deps;
    return isNotice ? videos.filter((video) => !isNotice(video)) : videos;
  }

  private fetchStepFor(rules: SearchRules) {
    const { provider } = this.deps;
    return async (step: { query: string; regionCode: string | null }) => {
      const result = await this.cachedCall('search', { q: step.query.toLowerCase(), region: step.regionCode, max: rules.providerMaxResults }, rules, provider.cost.search, () =>
        provider.search({ query: step.query, regionCode: step.regionCode, maxResults: rules.providerMaxResults }),
      );
      return result === 'budget' ? result : { ...result, videos: this.songsOnly(result.videos) };
    };
  }

  // ---- public operations ---------------------------------------------------------------------

  async search(request: { query: string; country: string | null; limit?: number }): Promise<SearchResponse> {
    const { rules, profiles } = await this.config();
    let outcome: Awaited<ReturnType<typeof runSearch>>;
    try {
      const fetchStep = this.fetchStepFor(rules);
      outcome = await runSearch(request, {
        profiles,
        rules,
        playback: this.deps.playback,
        catalog: this.deps.catalog,
        fetchStep: async (step) => {
          const result = await fetchStep(step);
          if (result !== 'budget') this.deps.onVideos?.(result.videos);
          return result;
        },
      });
    } catch (error) {
      const fallback = this.fromCatalog(request, error, rules, profiles);
      if (!fallback) throw error;
      outcome = fallback;
    }
    this.noteChannels(outcome.results);
    // One card per song: the versions of a song from one channel ("[멜로디제거]", "[남자키]") are put together.
    const results = groupVersions(outcome.results);
    return { ...outcome, results, cached: outcome.steps.length > 0 && outcome.steps.every((step) => step.cached), sample: this.deps.provider.id === 'fixture' };
  }

  /**
   * The provider could not be asked (no key, quota used up, failure): answer from the lists of the
   * reviewed channels, when they hold a match. The answer is marked partial — it is not a full
   * search. Returns null when there is nothing to answer with.
   */
  private fromCatalog(request: { query: string; country: string | null; limit?: number }, error: unknown, rules: SearchRules, profiles: Parameters<typeof profileFor>[1]): Awaited<ReturnType<typeof runSearch>> | null {
    const unavailable: string[] = [SEARCH_ERRORS.SEARCH_PROVIDER_NOT_CONFIGURED, SEARCH_ERRORS.SEARCH_QUOTA_EXCEEDED, SEARCH_ERRORS.SEARCH_PROVIDER_ERROR];
    if (!this.deps.catalog || !(error instanceof AppError) || !unavailable.includes(error.code)) return null;
    const query = sanitizeQuery(request.query);
    if (!query) return null;
    const country = request.country && /^[A-Za-z]{2}$/.test(request.country) ? request.country.toUpperCase() : null;
    const found = this.deps.catalog(query);
    if (found.length === 0) return null;
    const limit = Math.min(rules.maxResults, Math.max(1, Math.floor(request.limit ?? rules.maxResults) || rules.maxResults));
    const results = rankVideos(found, { query, country, profile: profileFor(country, profiles), rules, playback: this.deps.playback }).slice(0, limit);
    if (results.length === 0) return null;
    return { query, country, results, partial: true, steps: [] };
  }

  /** The same search with the score of every result — for the operator's ranking preview. */
  async preview(request: { query: string; country: string | null }): Promise<{ outcome: SearchResponse; scored: ScoredVideo[] }> {
    const { rules, profiles } = await this.config();
    const collected: RawVideo[] = [];
    const fetchStep = this.fetchStepFor(rules);
    const outcome = await runSearch(request, {
      profiles,
      rules,
      playback: this.deps.playback,
      // The reviewed videos that joined the search are previewed with the provider's.
      catalog: (query) => {
        const found = this.deps.catalog?.(query) ?? [];
        collected.push(...found.slice(0, CATALOG_MATCHES_MAX));
        return found;
      },
      fetchStep: async (step) => {
        const result = await fetchStep(step);
        if (result !== 'budget') collected.push(...result.videos);
        return result;
      },
    });
    const unique = [...new Map(collected.map((video) => [video.videoId, video])).values()];
    const scored = scoreVideos(unique, { query: sanitizeQuery(request.query), country: outcome.country, profile: profileFor(outcome.country, profiles), rules, playback: this.deps.playback }).slice(0, rules.maxResults);
    return { outcome: { ...outcome, cached: outcome.steps.every((step) => step.cached), sample: this.deps.provider.id === 'fixture' }, scored };
  }

  /**
   * Start-screen content: quick searches and popular songs. Never fails — worst case the lists are empty.
   * The quick searches follow the screen language (`locale`), the popular songs the country.
   */
  async home(country: string | null, locale: string | null = null): Promise<HomeResponse> {
    const { rules, profiles } = await this.config();
    const profile = profileFor(country, profiles);
    // Recommendations never include a video that is known not to play inside this site.
    const playable = (await this.popularFor(country))
      .filter((video) => exclusionReason(video, { country, rules }) === null)
      .filter((video) => !['blocked', 'suspect'].includes(this.playbackOf(video, country, rules) ?? ''));
    const popular = popularSongs(playable)
      .slice(0, POPULAR_ON_HOME)
      .map((video) => toVideo(video, profile, rules, this.playbackOf(video, country, rules)));
    this.noteChannels(popular);
    return { country, quickSearches: [...quickSearchProfile(country, locale, profiles).quickSearches], popular, search: { state: this.state(rules), sample: this.deps.provider.id === 'fixture' } };
  }

  // ---- popular music of a country (D-202) ------------------------------------------------------

  /**
   * YouTube's music chart of a country, from the store when it was read within `maxAgeMs`. When it
   * cannot be read now, the last reading (its `at` tells how old it is); null when there is none.
   */
  async popularMusic(country: string | null, maxAgeMs = POPULAR_FRESH_MS): Promise<Popular | null> {
    const kept = await this.keptPopular(country);
    if (kept && this.deps.now() - kept.at < maxAgeMs) return kept;
    return (await this.readPopular(country, kept)) ?? kept;
  }

  /** The chart for the start screen: a stored one is shown at once and read again behind it. Empty when nothing is known. */
  private async popularFor(country: string | null): Promise<RawVideo[]> {
    const nearest = country && (POPULAR_NEAREST[country.toUpperCase()] ?? country);
    for (const place of nearest ? [nearest, null] : [null]) {
      const kept = await this.keptPopular(place);
      if (kept && this.deps.now() - kept.at >= POPULAR_FRESH_MS) void this.readPopular(place, kept);
      const popular = kept ?? (await this.readPopular(place, null));
      // Another country's music only where there is no chart, not where it just could not be read.
      if (!popular || popular.videos.length > 0) return popular?.videos ?? [];
    }
    return [];
  }

  private popularKey(country: string | null): string {
    return this.cacheKey('popular', { region: country?.toUpperCase() ?? null });
  }

  private async keptPopular(country: string | null): Promise<Popular | null> {
    try {
      const [row] = await this.deps.db.query<{ payload: unknown; created_at: unknown }>('SELECT payload, created_at FROM search_cache WHERE key = $1 AND expires_at > $2', [this.popularKey(country), new Date(this.deps.now())]);
      const videos = row ? reviveRawVideos(row.payload) : null;
      return row && videos ? { videos, at: new Date(row.created_at as string | Date).getTime() } : null;
    } catch {
      return null; // see readCache
    }
  }

  /** Null when it could not be read. Never fails. */
  private async readPopular(country: string | null, kept: Popular | null): Promise<Popular | null> {
    const { provider, now } = this.deps;
    const region = country?.toUpperCase() ?? null;
    try {
      const { rules } = await this.config();
      const result = await this.cachedCall('popular', { region }, rules, provider.cost.popular, () => provider.popular(region, POPULAR_VIDEOS), undefined, false);
      if (result === 'budget') return null;
      // A chart that was there and now comes empty is a bad reading, not a country without music.
      const videos = result.videos.length === 0 && kept && kept.videos.length > 0 ? kept.videos : result.videos;
      if (videos !== kept?.videos) await this.writeCache(this.popularKey(country), 'popular', videos, POPULAR_KEEP_MS);
      return { videos, at: now() };
    } catch {
      return null;
    }
  }

  /** Reads the charts that are due, so that a country's first visitor finds one, also on a day without quota. */
  async readPopularAhead(): Promise<void> {
    const { profiles } = await this.config();
    const countries = new Set([...profiles.map((profile) => profile.country).filter((code) => /^[A-Z]{2}$/.test(code)), ...POPULAR_AHEAD]);
    for (const country of [null, ...countries].filter((code) => !code || !POPULAR_NEAREST[code])) await this.popularMusic(country);
  }

  startPopularMaintenance(onError?: (error: unknown) => void): () => void {
    const tick = () => void this.readPopularAhead().catch((error: unknown) => onError?.(error));
    tick();
    const timer = setInterval(tick, POPULAR_TICK_MS);
    timer.unref();
    return () => clearInterval(timer);
  }

  /** Known videos as the app lists them, without those that cannot (or probably cannot) be played here. */
  async present(videos: readonly RawVideo[], country: string | null): Promise<Video[]> {
    if (videos.length === 0) return [];
    const { rules, profiles } = await this.config();
    const profile = profileFor(country, profiles);
    const list = videos
      .filter((video) => exclusionReason(video, { country, rules: hardRulesOnly(rules) }) === null)
      .map((video) => toVideo(video, profile, rules, this.playbackOf(video, country, rules)))
      .filter((video) => video.playback !== 'blocked' && video.playback !== 'suspect');
    this.noteChannels(list);
    return list;
  }

  private noteChannels(videos: readonly Pick<Video, 'videoId' | 'channelId'>[]): void {
    for (const video of videos) {
      if (!video.channelId) continue;
      if (!this.channels.has(video.videoId) && this.channels.size >= 5000) this.channels.delete(this.channels.keys().next().value as string);
      this.channels.set(video.videoId, video.channelId);
    }
  }

  /** The channel of a video that was listed lately, or '' when this server has not seen it. */
  channelIdOf(videoId: string): string {
    return this.channels.get(videoId) ?? '';
  }

  private playbackOf(video: RawVideo, country: string | null, rules: SearchRules) {
    return playbackStatus(video, { country, rules, playback: this.deps.playback });
  }

  /** Song names of the start screen (popular chart + quick searches), for suggestions while typing. */
  async startScreenTitles(country: string | null): Promise<string[]> {
    const home = await this.home(country);
    const titles = home.popular.map((video) => [video.songTitle, video.artist].filter(Boolean).join(' ').trim() || video.title);
    return [...titles, ...home.quickSearches].filter((title) => title.length > 0 && title.length <= 80);
  }

  /** Look up one video for "add by link" (work order §4.2). */
  async video(videoId: string, country: string | null, options: { admit?: () => boolean; linkFallback?: boolean } = {}): Promise<VideoLookup> {
    const { rules, profiles } = await this.config();
    const profile = profileFor(country, profiles);
    let answer: RawVideo[] | null = null;
    try {
      const result = await this.cachedCall('videos', { id: videoId }, rules, this.deps.provider.cost.videos, () => this.deps.provider.videos([videoId]), options.admit);
      if (result !== 'budget') answer = result.videos;
    } catch {
      answer = null; // provider unavailable: the link can still be added, the player decides
    }
    if (answer) {
      const raw = answer.find((video) => video.videoId === videoId);
      if (!raw) throw new AppError(SEARCH_ERRORS.SEARCH_VIDEO_NOT_FOUND, 'This video does not exist or is private', { module: 'M02', status: 404 });
      this.noteChannels([raw]);
      const reason = exclusionReason(raw, { country, rules: hardRulesOnly(rules) });
      return { video: toVideo(raw, profile, rules, this.playbackOf(raw, country, rules)), known: true, playable: reason === null, reason };
    }
    const label = options.linkFallback === false ? null : await this.labelByLink(videoId);
    const raw: RawVideo = { videoId, title: label?.title ?? '', channelId: '', channelTitle: label?.channelTitle ?? '', durationSec: null, embeddable: null, blockedIn: null, allowedIn: null, viewCount: null, live: false };
    return { video: toVideo(raw, profile, rules, this.playbackOf(raw, country, rules)), known: false, playable: true, reason: null };
  }

  /**
   * D-143 — does a karaoke video play inside this site in Korea? False when a player or the review
   * was refused, or when its channel is known to refuse; true when it played or nothing is known.
   */
  async karaokePlays(video: { videoId: string; title: string; channelId?: string; channelTitle: string }): Promise<boolean> {
    const { rules } = await this.config();
    const raw: RawVideo = { videoId: video.videoId, title: video.title, channelId: video.channelId ?? '', channelTitle: video.channelTitle, durationSec: null, embeddable: null, blockedIn: null, allowedIn: null, viewCount: null, live: false };
    const status = this.playbackOf(raw, 'KR', rules);
    return status !== 'blocked' && status !== 'suspect';
  }

  /** D-231 — of these videos, those the program may take as a song's karaoke video by itself: vouched for, and they play here. */
  async karaokeFit<T extends { videoId: string; title: string; channelId?: string; channelTitle: string }>(videos: readonly T[]): Promise<T[]> {
    const fit = this.deps.gate ? await this.deps.gate.fit(videos) : videos;
    const out: T[] = [];
    for (const video of fit) if (await this.karaokePlays(video)) out.push(video);
    return out;
  }

  /** D-144 — what a video is by its title and channel: a karaoke backing, a music video, another one. */
  async kindOf(video: RawVideo): Promise<Video['kind']> {
    const { rules, profiles } = await this.config();
    return toVideo(video, profileFor('KR', profiles), rules).kind;
  }

  /** Matched songs with only the karaoke videos that play here; a song left without one is dropped. */
  async playableSongs<T extends { videos: Array<{ videoId: string; title: string; channelTitle: string; channelId?: string }> }>(matches: readonly T[]): Promise<T[]> {
    const out: T[] = [];
    for (const match of matches) {
      const videos: T['videos'] = await this.karaokeFit(match.videos);
      if (videos.length > 0) out.push({ ...match, videos });
    }
    return out;
  }

  /**
   * D-130 — noraebang videos of the song a dance video's title names, for matching that dance video
   * to its song when the lists do not hold it (YouTube lists a channel's newest 20,000 only).
   * Exactly one provider call, in the karaoke channel (D-241), behind the cache and the daily budget; null when the budget is used
   * up or the provider is unavailable. Results are labelled like search results (kind, song, artist).
   */
  async karaokeForSong(words: string): Promise<Video[] | null> {
    const { rules, profiles } = await this.config();
    const profile = profileFor('KR', profiles);
    const { karaokeChannelId: channelId } = this.deps;
    const query = (channelId ? words : `${words} 노래방`).slice(0, 120);
    const max = 50;
    let result: Awaited<ReturnType<SearchService['cachedCall']>>;
    try {
      result = await this.cachedCall('song-for-dance', { q: query.toLowerCase(), max, ...(channelId ? { channelId } : {}) }, rules, this.deps.provider.cost.search, () => this.deps.provider.search({ query, regionCode: 'KR', maxResults: max, channelId }));
    } catch {
      return null;
    }
    if (result === 'budget') return null;
    return this.songsOnly(result.videos)
      .filter((video) => exclusionReason(video, { country: 'KR', rules: hardRulesOnly(rules) }) === null)
      // D-185: taken without a person looking: no pieces of a song, and nobody singing it ("[COVER] … #노래방").
      .filter((video) => !isShortsPiece(video) && (catalogNumber(video.title) !== null || songFit(video.title) === 0))
      .map((video) => toVideo(video, profile, rules, this.playbackOf(video, 'KR', rules)));
  }

  /**
   * Dance practice videos of the song a karaoke video plays (M12 choreography video, D-095). The
   * song is read from the provider's title of that video, never from the visitor, and found with
   * one search behind the usual guards. `admit` is asked before every call that costs quota (the
   * dance feature's own daily limits). The search is not kept in the search cache: the caller keeps
   * what it found and knows when it was fetched (YouTube allows 30 days). Region and playback
   * reports are not applied here — see `danceVideoAllowed`, applied whenever candidates are served.
   * Throws when the provider is unavailable.
   */
  async danceVideos(request: { videoId: string; admit: (kind: 'title' | 'search') => boolean; solo?: boolean; /** D-168: asked in other words. */ other?: boolean }): Promise<{ videos: RawVideo[]; reason: 'unknown_song' | 'budget' | 'limit' | null }> {
    const { rules } = await this.config();
    let limited = false;
    const admit = (kind: 'title' | 'search') => () => {
      limited = !request.admit(kind);
      return !limited;
    };
    // No "add by link" label fallback: a song is only looked for with the provider's own title.
    const lookup = await this.video(request.videoId, null, { admit: admit('title'), linkFallback: false });
    const song = { songTitle: lookup.video.songTitle, artist: lookup.video.artist, durationSec: lookup.video.durationSec };
    // D-107: `solo` looks for one person dancing it (covers), not the practice video.
    const query = request.other ? danceOtherQuery(song) : request.solo ? danceSoloQuery(song) : danceVideoQuery(song);
    // Without the provider's title the song is not known yet: "not now", not "no such song".
    if (!query) return { videos: [], reason: lookup.known ? 'unknown_song' : limited ? 'limit' : 'budget' };
    // As many as one search gives: it costs the same.
    const max = 50;
    const result = await this.cachedCall('dance-search', { q: query.toLowerCase(), max }, rules, this.deps.provider.cost.search, () => this.deps.provider.search({ query, regionCode: null, maxResults: max }), admit('search'), false);
    if (result === 'budget') return { videos: [], reason: limited ? 'limit' : 'budget' };
    const videos = pickDanceVideos(result.videos, song, {
      karaokeVideoId: request.videoId,
      excluded: (video) => exclusionReason(video, { country: null, rules: hardRulesOnly(rules) }) !== null,
      playback: (video) => this.playbackOf(video, null, rules),
      // Kept for every country: some may be blocked where a visitor is (three are shown).
      // D-138: as many of one person dancing: several dances are matched to a song.
      max: 12,
      solo: request.solo === true,
      spellings: this.deps.spellings,
    });
    return { videos, reason: null };
  }

  /** D-139 — the song's own music videos (one search); null when the day's budget is used up. */
  async musicVideos(videoId: string, /** D-225: known and not wanted. */ without: readonly string[] = []): Promise<RawVideo[] | null> {
    const { rules } = await this.config();
    const lookup = await this.video(videoId, null, { linkFallback: false });
    if (!lookup.known) return null;
    const song = { songTitle: lookup.video.songTitle, artist: lookup.video.artist, durationSec: lookup.video.durationSec };
    const query = musicVideoQuery(song);
    if (!query) return [];
    const max = 10;
    const result = await this.cachedCall('dance-search', { q: query.toLowerCase(), max }, rules, this.deps.provider.cost.search, () => this.deps.provider.search({ query, regionCode: null, maxResults: max }), undefined, false, true);
    if (result === 'budget') return null;
    return pickMusicVideos(result.videos, song, {
      karaokeVideoId: videoId,
      excluded: (video) => without.includes(video.videoId) || exclusionReason(video, { country: null, rules: hardRulesOnly(rules) }) !== null || this.playbackOf(video, null, rules) === 'blocked',
      aliases: [song.songTitle, song.artist].flatMap((name) => nameVariants(name).map((words) => words.join(' '))).map((name) => [name, ...(this.deps.spellings?.(name) ?? [])]),
    });
  }

  /** Whether a choreography video may be offered to a visitor in this country, as far as is known now. */
  async danceVideoAllowed(video: RawVideo, country: string | null): Promise<boolean> {
    const { rules } = await this.config();
    const where = country && /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : null;
    return exclusionReason(video, { country: where, rules: hardRulesOnly(rules) }) === null && this.playbackOf(video, where, rules) !== 'blocked';
  }

  /**
   * The most viewed videos of one channel, for the admin playback test. The channel is named by
   * its id or by one of its videos. The answer is cached like every other provider answer.
   */
  async channelTop(request: { channelId?: string; videoId?: string; max: number }): Promise<{ channelId: string; channelTitle: string; videos: RawVideo[]; cached: boolean }> {
    const { rules } = await this.config();
    const { provider } = this.deps;
    let channelId = request.channelId ?? '';
    if (!channelId && request.videoId) {
      const videoId = request.videoId;
      const found = await this.cachedCall('videos', { id: videoId }, rules, provider.cost.videos, () => provider.videos([videoId]));
      if (found === 'budget') throw this.quotaExceeded();
      channelId = found.videos.find((video) => video.videoId === videoId)?.channelId ?? '';
      if (!channelId) throw new AppError(SEARCH_ERRORS.SEARCH_VIDEO_NOT_FOUND, 'This video does not exist or is private', { module: 'M02', status: 404 });
    }
    const max = Math.min(100, Math.max(1, Math.floor(request.max) || 100));
    const result = await this.cachedCall('channelTop', { channel: channelId, max }, rules, provider.cost.channelPage * Math.ceil(max / 50), () => provider.channelTop(channelId, max));
    if (result === 'budget') throw this.quotaExceeded();
    const videos = result.videos.filter((video) => !video.live);
    return { channelId, channelTitle: videos[0]?.channelTitle ?? '', videos, cached: result.cached };
  }

  private async labelByLink(videoId: string): Promise<{ title: string; channelTitle: string } | null> {
    if (!this.deps.describeByLink) return null;
    if (this.linkLabels.has(videoId)) return this.linkLabels.get(videoId) ?? null;
    let label: { title: string; channelTitle: string } | null = null;
    try {
      label = await this.deps.describeByLink(videoId);
    } catch {
      label = null;
    }
    if (this.linkLabels.size >= 500) this.linkLabels.delete(this.linkLabels.keys().next().value as string);
    this.linkLabels.set(videoId, label);
    return label;
  }
}
