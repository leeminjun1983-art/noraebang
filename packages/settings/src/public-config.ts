import { FeatureFlagsSchema, type FeatureFlags } from './schemas/features';
import { ThemesConfigSchema, type ThemesConfig } from './schemas/themes';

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
  return {
    version,
    features: FeatureFlagsSchema.parse({}),
    themes: ThemesConfigSchema.parse({}),
    geo: { country: null },
  };
}
