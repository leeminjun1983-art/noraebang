import { isCountryCode } from '@gk/shared-types';
import { DEFAULT_FEATURES, sanitizeFeatures, type FeatureFlags } from './features';
import { defaultThemesConfig, sanitizeThemesConfig, type ThemesConfig } from './themes-config';
import { defaultPronunciationConfig, sanitizePronunciationConfig, type PronunciationConfig } from './pronunciation-config';
import { defaultAdsConfig, sanitizeAdsConfig, type AdsConfig } from './ads-config';
import { defaultMicrophoneConfig, sanitizeMicrophoneConfig, type MicrophoneConfig } from './microphone-config';
import { defaultDanceConfig, sanitizeDanceConfig, type DanceConfig } from './dance-config';

/**
 * The subset of configuration the browser needs, assembled by the server (`GET /api/config`).
 * It never contains secrets. If the request fails, the web app runs on `defaultPublicConfig()`.
 */
/**
 * Whether song search can be used right now:
 *  ready            the provider is connected
 *  not_configured   no API key (or the key was rejected) — songs can still be added by link
 *  quota_exceeded   today's provider quota is used up
 *  unknown          the browser has not heard from the server yet
 */
export const SEARCH_STATES = ['ready', 'not_configured', 'quota_exceeded', 'unknown'] as const;
export type SearchState = (typeof SEARCH_STATES)[number];

export interface PublicSearchStatus {
  state: SearchState;
  /** True for the built-in sample catalog (development / automated tests) — not real search results. */
  sample: boolean;
}

export interface PublicConfig {
  version: string;
  features: FeatureFlags;
  themes: ThemesConfig;
  /** Country reported by a CDN / reverse-proxy geo header, when available. */
  geo: { country: string | null };
  search: PublicSearchStatus;
  /** M06: converters switched off by the operator and the default script per app language. */
  pronunciation: PronunciationConfig;
  /** M12 / M13: characters on offer, practice routine, view. */
  dance: DanceConfig;
  /** M15: ad spaces and house promotions. */
  ads: AdsConfig;
  microphone: MicrophoneConfig;
}

export function defaultPublicConfig(version = '0.0.0'): PublicConfig {
  return {
    version,
    features: { ...DEFAULT_FEATURES },
    themes: defaultThemesConfig(),
    geo: { country: null },
    search: { state: 'unknown', sample: false },
    pronunciation: defaultPronunciationConfig(),
    dance: defaultDanceConfig(),
    ads: defaultAdsConfig(),
    microphone: defaultMicrophoneConfig(),
  };
}

export function sanitizeSearchStatus(raw: unknown): PublicSearchStatus {
  const source = (typeof raw === 'object' && raw !== null ? raw : {}) as { state?: unknown; sample?: unknown };
  return {
    state: (SEARCH_STATES as readonly unknown[]).includes(source.state) ? (source.state as SearchState) : 'unknown',
    sample: source.sample === true,
  };
}

/**
 * Read a config payload (from the server or from the browser cache). Returns null when it is not
 * an object at all; otherwise every malformed part falls back to its safe default.
 */
export function sanitizePublicConfig(raw: unknown, fallbackVersion = '0.0.0'): PublicConfig | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const geo = (typeof source.geo === 'object' && source.geo !== null ? source.geo : {}) as { country?: unknown };
  return {
    version: typeof source.version === 'string' && source.version !== '' ? source.version.slice(0, 40) : fallbackVersion,
    features: sanitizeFeatures(source.features),
    themes: sanitizeThemesConfig(source.themes),
    geo: { country: isCountryCode(geo.country) ? geo.country : null },
    search: sanitizeSearchStatus(source.search),
    pronunciation: sanitizePronunciationConfig(source.pronunciation),
    dance: sanitizeDanceConfig(source.dance),
    ads: sanitizeAdsConfig(source.ads),
    microphone: sanitizeMicrophoneConfig(source.microphone),
  };
}
