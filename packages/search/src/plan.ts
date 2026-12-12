import { clamp } from '@gk/shared-types';
import { KARAOKE_MARKERS } from './classify';
import { profileFor } from './profiles';
import { SEARCH_LIMITS } from './rules';
import { containsKeyword, scriptsOf, tokenize } from './text';
import type { KeywordProfile, QueryPlanStep, SearchRules } from './types';

/**
 * Clean the text a user typed into the search box:
 *  - Unicode NFKC (full-width letters become normal ones), control characters removed;
 *  - whitespace collapsed, at most 100 characters;
 *  - the provider's search operators are neutralised (`|` = OR, a leading `-` = NOT), so a query
 *    always means "all of these words" and cache keys stay predictable.
 */
export function sanitizeQuery(input: string): string {
  const words = input
    .normalize('NFKC')
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\|/g, ' ')
    .split(/\s+/)
    .map((word) => word.replace(/^-+/, ''))
    .filter(Boolean);
  return Array.from(words.join(' ')).slice(0, SEARCH_LIMITS.queryMaxLength).join('').trim();
}

/** Countries whose own profile is used for a query written in Han characters only. */
const HAN_PROFILE_COUNTRIES = new Set(['CN', 'TW', 'HK', 'JP']);

/**
 * Which country's karaoke keyword fits the writing system of the query. A song typed in Hangul
 * is found best with "노래방", one typed in Kana with "カラオケ" — wherever the user is.
 * Latin text says nothing about the country, so the user's own profile is used (null).
 */
export function keywordCountryForQuery(query: string, userProfile: KeywordProfile): string | null {
  const scripts = scriptsOf(query);
  if (scripts.includes('hangul')) return 'KR';
  if (scripts.includes('kana')) return 'JP';
  if (scripts.includes('han')) return HAN_PROFILE_COUNTRIES.has(userProfile.country) ? userProfile.country : 'CN';
  if (scripts.includes('cyrillic')) return 'RU';
  if (scripts.includes('thai')) return 'TH';
  if (scripts.includes('arabic')) return 'SA';
  return null;
}

/** True when the query itself already asks for a karaoke / backing-track video. */
export function queryHasKaraokeMarker(query: string, profiles: readonly KeywordProfile[]): boolean {
  const tokens = tokenize(query);
  const squashed = tokens.join('');
  if (KARAOKE_MARKERS.some((marker) => containsKeyword(tokens, squashed, marker))) return true;
  return profiles.some((profile) => profile.karaoke.some((keyword) => containsKeyword(tokens, squashed, keyword)));
}

export interface PlanInput {
  query: string;
  /** The user's search country (ISO code) or null when unknown. */
  country: string | null;
  profiles: readonly KeywordProfile[];
  rules: Pick<SearchRules, 'maxProviderCalls'>;
}

/**
 * Turn one user query into the provider calls to make, most valuable first (work order §4.3):
 *
 *   1. "<query> <karaoke keyword>"  — karaoke backing videos (the keyword fits the query's script
 *                                     or the user's country profile)
 *   2. "<query>"                     — everything else: lyrics videos, official videos
 *   3. "<query> <next keyword>" …    — further karaoke keywords of the profile
 *
 * Every call carries exactly one keyword, so a call means "all of these words" and nothing depends
 * on provider-specific OR syntax. The list is cut at `maxProviderCalls`; the engine stops earlier
 * once enough karaoke videos were found, because every call costs provider quota.
 *
 * A query in any language is sent as typed: a Korean query is never limited to Korean songs.
 */
export function planQueries(input: PlanInput): QueryPlanStep[] {
  const query = sanitizeQuery(input.query);
  if (!query) return [];
  const country = input.country && /^[A-Za-z]{2}$/.test(input.country) ? input.country.toUpperCase() : null;
  const regionCode = country;
  const maxCalls = clamp(Math.floor(input.rules.maxProviderCalls) || 1, 1, SEARCH_LIMITS.maxProviderCallsMax);

  if (queryHasKaraokeMarker(query, input.profiles)) return [{ purpose: 'karaoke', query, regionCode }];

  const userProfile = profileFor(country, input.profiles);
  const scriptCountry = keywordCountryForQuery(query, userProfile);
  const scriptProfile = scriptCountry ? profileFor(scriptCountry, input.profiles) : null;
  const sources = scriptProfile && scriptProfile.country !== userProfile.country ? [scriptProfile, userProfile] : [userProfile];

  // Interleave the keyword lists (first keyword of each profile, then the second ones, …).
  const keywords: string[] = [];
  const seen = new Set<string>();
  const longest = Math.max(...sources.map((profile) => profile.karaoke.length));
  for (let i = 0; i < longest; i += 1) {
    for (const profile of sources) {
      const keyword = profile.karaoke[i]?.trim();
      const key = keyword ? tokenize(keyword).join(' ') : '';
      if (!keyword || !key || seen.has(key)) continue;
      seen.add(key);
      keywords.push(keyword);
    }
  }

  const steps: QueryPlanStep[] = [];
  const [first, ...rest] = keywords;
  if (first) steps.push({ purpose: 'karaoke', query: `${query} ${first}`, regionCode });
  steps.push({ purpose: 'general', query, regionCode });
  for (const keyword of rest) steps.push({ purpose: 'karaoke', query: `${query} ${keyword}`, regionCode });
  return steps.slice(0, maxCalls);
}
