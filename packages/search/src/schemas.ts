import { z } from 'zod';
import { defaultKeywordProfiles } from './profiles';
import { DEFAULT_SEARCH_RULES, defaultSearchRules, SEARCH_LIMITS } from './rules';
import type { KeywordProfilesConfig, SearchRules } from './types';

/**
 * Validation schemas of the operator-editable search settings (work order §4.4, §17). They are
 * registered in `@gk/settings`; the browser bundle never imports this file.
 */
const word = (max: number) => z.string().trim().min(1, 'must not be empty').max(max);
const Country = z.string().regex(/^[A-Z]{2}$/, 'expected a 2-letter country code such as KR');
const weight = (fallback: number) => z.number().min(0).max(1000).default(fallback);
const D = DEFAULT_SEARCH_RULES;

export const TrustedChannelSchema = z.object({
  match: z.enum(['id', 'name']).default('name'),
  value: word(100),
  countries: z.array(Country).max(60).default([]),
});

export const SearchRulesSchema = z
  .object({
    kindWeights: z
      .object({
        karaoke: weight(D.kindWeights.karaoke),
        lyrics: weight(D.kindWeights.lyrics),
        official_mv: weight(D.kindWeights.official_mv),
        other: weight(D.kindWeights.other),
      })
      .default(() => ({ ...D.kindWeights })),
    trustedTierWeight: weight(D.trustedTierWeight),
    trustedBonus: weight(D.trustedBonus),
    titleMatchWeight: weight(D.titleMatchWeight),
    artistMatchWeight: weight(D.artistMatchWeight),
    regionFitWeight: weight(D.regionFitWeight),
    trustedChannels: z.array(TrustedChannelSchema).max(200).default(() => defaultSearchRules().trustedChannels),
    blockedChannels: z.array(TrustedChannelSchema).max(200).default(() => defaultSearchRules().blockedChannels),
    verifiedBonus: weight(D.verifiedBonus),
    excludeKeywords: z.array(word(60)).max(200).default(() => [...D.excludeKeywords]),
    excludeChannels: z.array(word(100)).max(500).default(() => [...D.excludeChannels]),
    minDurationSec: z.number().int().min(0).max(3600).default(D.minDurationSec),
    maxDurationSec: z.number().int().min(60).max(43_200).default(D.maxDurationSec),
    maxResults: z.number().int().min(1).max(50).default(D.maxResults),
    providerMaxResults: z.number().int().min(5).max(SEARCH_LIMITS.providerMaxResultsMax).default(D.providerMaxResults),
    maxProviderCalls: z.number().int().min(1).max(SEARCH_LIMITS.maxProviderCallsMax).default(D.maxProviderCalls),
    minKaraokeResults: z.number().int().min(0).max(50).default(D.minKaraokeResults),
    cacheTtlHours: z.number().int().min(0).max(SEARCH_LIMITS.cacheTtlHoursMax).default(D.cacheTtlHours),
    dailyUnitBudget: z.number().int().min(0).max(100_000_000).default(D.dailyUnitBudget),
  })
  .superRefine((value, ctx) => {
    if (value.minDurationSec >= value.maxDurationSec) {
      ctx.addIssue({ code: 'custom', path: ['minDurationSec'], message: 'the shortest allowed length must be below the longest' });
    }
  });

export const KeywordProfileSchema = z.object({
  country: z.string().regex(/^([A-Z]{2}|DEFAULT)$/, 'expected a 2-letter country code such as KR, or DEFAULT'),
  karaoke: z.array(word(40)).min(1, 'at least one karaoke keyword is required').max(10),
  brands: z.array(word(40)).max(10).default([]),
  lyrics: z.array(word(40)).max(10).default([]),
  quickSearches: z.array(word(60)).max(12).default([]),
});

export const KeywordProfilesSchema = z
  .object({
    profiles: z.array(KeywordProfileSchema).max(120).default(() => defaultKeywordProfiles().profiles),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.profiles.forEach((profile, index) => {
      if (seen.has(profile.country)) ctx.addIssue({ code: 'custom', path: ['profiles', index, 'country'], message: `duplicate profile for ${profile.country}` });
      seen.add(profile.country);
    });
  });

// Compile-time proof that the schema outputs match the plain types used by the engine.
const rulesShapeMatches: z.infer<typeof SearchRulesSchema> extends SearchRules ? true : false = true;
const profilesShapeMatches: z.infer<typeof KeywordProfilesSchema> extends KeywordProfilesConfig ? true : false = true;
void rulesShapeMatches;
void profilesShapeMatches;
