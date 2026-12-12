import type { SearchRules } from './types';

/**
 * Default ranking and exclusion rules (work order §4.4):
 *   1 karaoke backing video  2 trusted karaoke source  3 lyrics video  4 official MV  5 other
 * combined with title match, artist match and regional fit. The operator can change every value.
 *
 * The default trusted sources are matched by channel NAME. They are well-known karaoke channel
 * names used as a ranking preference only; the service has no relationship with them. Operators
 * should replace them with exact channel ids once the search provider is connected.
 */
export const DEFAULT_SEARCH_RULES: SearchRules = Object.freeze({
  kindWeights: Object.freeze({ karaoke: 100, lyrics: 55, official_mv: 40, other: 10 }),
  trustedTierWeight: 80,
  trustedBonus: 20,
  titleMatchWeight: 30,
  artistMatchWeight: 15,
  regionFitWeight: 10,
  trustedChannels: [
    { match: 'name', value: 'TJ노래방', countries: ['KR'] },
    { match: 'name', value: 'TJ KARAOKE', countries: ['KR'] },
    { match: 'name', value: '금영노래방', countries: ['KR'] },
    { match: 'name', value: 'KY Karaoke', countries: ['KR'] },
    { match: 'name', value: 'JOYSOUND', countries: ['JP'] },
    { match: 'name', value: 'DAM CHANNEL', countries: ['JP'] },
    { match: 'name', value: 'Sing King', countries: [] },
    { match: 'name', value: 'KaraFun', countries: [] },
  ],
  excludeKeywords: ['reaction', '리액션', 'tutorial', 'how to sing'],
  excludeChannels: [],
  minDurationSec: 45,
  maxDurationSec: 900,
  maxResults: 20,
  providerMaxResults: 25,
  maxProviderCalls: 2,
  minKaraokeResults: 4,
  cacheTtlHours: 24,
  dailyUnitBudget: 9000,
}) as SearchRules;

export function defaultSearchRules(): SearchRules {
  return {
    ...DEFAULT_SEARCH_RULES,
    kindWeights: { ...DEFAULT_SEARCH_RULES.kindWeights },
    trustedChannels: DEFAULT_SEARCH_RULES.trustedChannels.map((channel) => ({ ...channel, countries: [...channel.countries] })),
    excludeKeywords: [...DEFAULT_SEARCH_RULES.excludeKeywords],
    excludeChannels: [...DEFAULT_SEARCH_RULES.excludeChannels],
  };
}

/** Hard limits for rule values (also enforced by the settings schema). */
export const SEARCH_LIMITS = {
  queryMaxLength: 100,
  /** YouTube API policy: stored API data must be refreshed or deleted within 30 days. */
  cacheTtlHoursMax: 720,
  providerMaxResultsMax: 50,
  maxProviderCallsMax: 4,
} as const;
