import { DEFAULT_SKIN_ID, isHexColor, isSkinId, SKIN_COLOR_KEYS, SKIN_IDS, type SkinColorOverrides } from '@gk/themes';

/** M11 skin management: which skins are offered, the default, and optional color overrides. */
export interface ThemesConfig {
  enabled: string[];
  defaultSkin: string;
  overrides: Record<string, SkinColorOverrides>;
}

export function defaultThemesConfig(): ThemesConfig {
  return { enabled: [...SKIN_IDS], defaultSkin: DEFAULT_SKIN_ID, overrides: {} };
}

/**
 * Browser-side reading of the operator's skin settings. The server has already validated them
 * strictly (including text contrast) before storing; here anything unexpected is simply dropped
 * so that a damaged cache can never break the screen.
 */
export function sanitizeThemesConfig(raw: unknown): ThemesConfig {
  const fallback = defaultThemesConfig();
  if (typeof raw !== 'object' || raw === null) return fallback;
  const source = raw as Record<string, unknown>;
  const enabled = Array.isArray(source.enabled) ? [...new Set(source.enabled.filter(isSkinId))] : [];
  if (enabled.length === 0) return fallback;
  const defaultSkin = isSkinId(source.defaultSkin) && enabled.includes(source.defaultSkin) ? source.defaultSkin : enabled[0]!;
  const overrides: Record<string, SkinColorOverrides> = {};
  if (typeof source.overrides === 'object' && source.overrides !== null) {
    for (const [skinId, colors] of Object.entries(source.overrides as Record<string, unknown>)) {
      if (!isSkinId(skinId) || typeof colors !== 'object' || colors === null) continue;
      const clean: Record<string, string> = {};
      for (const key of SKIN_COLOR_KEYS) {
        const value = (colors as Record<string, unknown>)[key];
        if (isHexColor(value)) clean[key] = value;
      }
      if (Object.keys(clean).length > 0) overrides[skinId] = clean as SkinColorOverrides;
    }
  }
  return { enabled, defaultSkin, overrides };
}
