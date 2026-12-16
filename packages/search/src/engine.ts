import { AppError, clamp, type Video } from '@gk/shared-types';
import { classifyVideo } from './classify';
import { SEARCH_ERRORS } from './errors';
import { planQueries, sanitizeQuery } from './plan';
import { profileFor } from './profiles';
import { exclusionReason, playbackStatus, rankVideos, type PlaybackLookup } from './rank';
import type { KeywordProfile, QueryPlanStep, RawVideo, SearchRules } from './types';

export interface SearchRequest {
  query: string;
  /** The user's search country, or null when unknown. */
  country: string | null;
  /** Upper bound of results (never more than the operator's `maxResults`). */
  limit?: number;
}

export interface StepResult {
  videos: RawVideo[];
  /** True when the videos came from the cache (no provider quota was used). */
  cached: boolean;
}

/**
 * Runs one planned provider call. Returns 'budget' when the call was not made because the daily
 * quota budget is used up, and throws an AppError when the provider failed.
 */
export type StepFetcher = (step: QueryPlanStep) => Promise<StepResult | 'budget'>;

export interface SearchStepReport {
  purpose: QueryPlanStep['purpose'];
  query: string;
  cached: boolean;
  /** Videos the provider returned for this call. */
  count: number;
}

export interface SearchOutcome {
  /** The query as it was searched (sanitized). */
  query: string;
  country: string | null;
  results: Video[];
  /** True when a planned call was skipped or failed, so better results may exist. */
  partial: boolean;
  steps: SearchStepReport[];
}

export interface SearchDeps {
  profiles: readonly KeywordProfile[];
  rules: SearchRules;
  fetchStep: StepFetcher;
  /** What real playback has shown so far; videos known not to play here do not count as found. */
  playback?: PlaybackLookup | undefined;
  /**
   * Videos of the reviewed channels whose title matches the query. They join the provider's
   * results and are ranked with them (they cost no quota): a search for a singer alone finds the
   * reviewed karaoke versions of their songs even when the provider returns only other videos.
   */
  catalog?: ((query: string) => readonly RawVideo[]) | undefined;
}

/** At most this many reviewed videos join one search (before ranking and the result limit). */
export const CATALOG_MATCHES_MAX = 40;

export function invalidQuery(): AppError {
  return new AppError(SEARCH_ERRORS.SEARCH_QUERY_INVALID, 'The search text is empty', { module: 'M02', status: 400 });
}

export function quotaExceeded(): AppError {
  return new AppError(SEARCH_ERRORS.SEARCH_QUOTA_EXCEEDED, 'The daily search quota is used up', { module: 'M02', status: 503 });
}

/**
 * One user search (work order §4): plan the provider calls, run them until enough karaoke videos
 * are found, then filter and rank everything together. Ranking always uses the current rules, so
 * operator changes apply immediately — also to cached provider results.
 */
export async function runSearch(request: SearchRequest, deps: SearchDeps): Promise<SearchOutcome> {
  const query = sanitizeQuery(request.query);
  if (!query) throw invalidQuery();
  const country = request.country && /^[A-Za-z]{2}$/.test(request.country) ? request.country.toUpperCase() : null;
  const { rules, profiles, playback } = deps;
  const profile = profileFor(country, profiles);
  const plan = planQueries({ query, country, profiles, rules });

  const collected: RawVideo[] = [];
  const seen = new Set<string>();
  const steps: SearchStepReport[] = [];
  let partial = false;
  let karaoke = 0;

  for (const [index, step] of plan.entries()) {
    if (index > 0 && karaoke >= rules.minKaraokeResults) break;
    let result: StepResult | 'budget';
    try {
      result = await deps.fetchStep(step);
    } catch (error) {
      // The first call decides: without it there is nothing to show. Later calls only add results.
      if (index === 0) throw error;
      partial = true;
      break;
    }
    if (result === 'budget') {
      if (index === 0) throw quotaExceeded();
      partial = true;
      break;
    }
    steps.push({ purpose: step.purpose, query: step.query, cached: result.cached, count: result.videos.length });
    for (const video of result.videos) {
      if (seen.has(video.videoId)) continue;
      seen.add(video.videoId);
      collected.push(video);
      // A karaoke video that cannot be played here does not make the next planned query unnecessary.
      if (exclusionReason(video, { query, country, rules }) === null && classifyVideo(video, profile) === 'karaoke' && !['blocked', 'suspect'].includes(playbackStatus(video, { country, rules, playback }) ?? '')) karaoke += 1;
    }
  }

  // After the provider's own results, so that they keep the lead among equally ranked videos.
  let fromCatalog: readonly RawVideo[] = [];
  try {
    fromCatalog = deps.catalog?.(query) ?? [];
  } catch {
    // The reviewed lists only add to a search; without them the provider's results stand alone.
  }
  for (const video of fromCatalog.slice(0, CATALOG_MATCHES_MAX)) {
    if (seen.has(video.videoId)) continue;
    seen.add(video.videoId);
    collected.push(video);
  }

  const limit = clamp(Math.floor(request.limit ?? rules.maxResults) || rules.maxResults, 1, rules.maxResults);
  const results = rankVideos(collected, { query, country, profile, rules, playback }).slice(0, limit);
  return { query, country, results, partial, steps };
}
