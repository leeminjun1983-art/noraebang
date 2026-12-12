import { isCountryCode } from '@gk/shared-types';
import { DEFAULT_FEATURES, sanitizeFeatures, type FeatureFlags } from './features';
import { defaultThemesConfig, sanitizeThemesConfig, type ThemesConfig } from './themes-config';

/**
 * The subset of configuration the browser needs, assembled by the server (`GET /api/config`).
 * It never contains secrets. If the request fails, the web app runs on `defaultPublicConfig()`.
 */
export interface PublicConfig {
  version: string;
  features: FeatureFlags;
  themes: ThemesConfig;
  /** Country reported by a CDN / reverse-proxy geo header, when available. */
  geo: { country: string | null };
}

export function defaultPublicConfig(version = '0.0.0'): PublicConfig {
  return { version, features: { ...DEFAULT_FEATURES }, themes: defaultThemesConfig(), geo: { country: null } };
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
  };
}
