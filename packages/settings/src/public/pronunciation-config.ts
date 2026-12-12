import { ADAPTER_IDS, isTargetScript, primaryLanguage, type AdapterId, type TargetScript } from '@gk/pronunciation';

/**
 * M06 operator settings (work order §17 "언어 및 발음 변환 설정"):
 *  - converters can be switched off one by one (the pair is then shown as "not supported");
 *  - the script a singer gets by default follows the language they chose for the app.
 */
export interface PronunciationConfig {
  disabledAdapters: AdapterId[];
  /** App language (ko, ja, …) → the script shown by default. */
  defaults: Record<string, TargetScript>;
  /** For every app language not listed in `defaults`. */
  fallback: TargetScript;
}

export function defaultPronunciationConfig(): PronunciationConfig {
  return { disabledAdapters: [], defaults: { ko: 'hangul', ja: 'katakana' }, fallback: 'latin' };
}

/** Forgiving reader for the browser: anything unexpected falls back to the defaults. */
export function sanitizePronunciationConfig(raw: unknown): PronunciationConfig {
  const fallback = defaultPronunciationConfig();
  if (typeof raw !== 'object' || raw === null) return fallback;
  const source = raw as Record<string, unknown>;
  const disabledAdapters = Array.isArray(source.disabledAdapters)
    ? ADAPTER_IDS.filter((id) => (source.disabledAdapters as unknown[]).includes(id))
    : fallback.disabledAdapters;
  let defaults = fallback.defaults;
  if (typeof source.defaults === 'object' && source.defaults !== null && !Array.isArray(source.defaults)) {
    defaults = {};
    for (const [language, script] of Object.entries(source.defaults as Record<string, unknown>)) {
      if (/^[a-z]{2,3}$/.test(language) && isTargetScript(script)) defaults[language] = script;
    }
  }
  return { disabledAdapters, defaults, fallback: isTargetScript(source.fallback) ? source.fallback : fallback.fallback };
}

/** The script shown first to someone who uses the app in `appLanguage` (the app language decides, not the location). */
export function defaultScriptFor(config: PronunciationConfig, appLanguage: string): TargetScript {
  return config.defaults[primaryLanguage(appLanguage)] ?? config.fallback;
}
