import type { AdapterId, ConversionMethod, LimitId, PairSupport, SupportLevel, TargetScript } from './types';
import { TARGET_SCRIPTS } from './types';

interface AdapterInfo {
  source: 'ja' | 'ko' | 'en' | 'zh';
  target: TargetScript;
  level: Extract<SupportLevel, 'supported' | 'limited'>;
  method: ConversionMethod;
  limits: readonly LimitId[];
}

/** The converters that exist (work order §8.3). Everything else is "unsupported" or "same script". */
export const ADAPTERS: Readonly<Record<AdapterId, AdapterInfo>> = {
  'ja-hangul': { source: 'ja', target: 'hangul', level: 'supported', method: 'dictionary', limits: ['ja-kanji-readings', 'ja-hangul-sounds'] },
  'ja-latin': { source: 'ja', target: 'latin', level: 'supported', method: 'dictionary', limits: ['ja-kanji-readings'] },
  'ko-latin': { source: 'ko', target: 'latin', level: 'supported', method: 'rules', limits: ['ko-word-dependent'] },
  'ko-katakana': { source: 'ko', target: 'katakana', level: 'limited', method: 'rules', limits: ['ko-word-dependent', 'ko-katakana-sounds'] },
  'en-hangul': { source: 'en', target: 'hangul', level: 'supported', method: 'dictionary', limits: ['en-unknown-words', 'en-two-readings', 'en-hangul-sounds'] },
  'zh-latin': { source: 'zh', target: 'latin', level: 'supported', method: 'dictionary', limits: ['zh-readings'] },
};

/** Script a language is normally written in; languages not listed here use Latin letters. */
const NATIVE_SCRIPT: Readonly<Record<string, TargetScript | 'other'>> = {
  ko: 'hangul', ja: 'katakana', zh: 'other', ru: 'other', uk: 'other', bg: 'other', sr: 'other', el: 'other', ar: 'other', fa: 'other',
  ur: 'other', he: 'other', hi: 'other', bn: 'other', ta: 'other', te: 'other', th: 'other', km: 'other', lo: 'other', my: 'other',
  ka: 'other', hy: 'other', am: 'other', mn: 'other', ne: 'other', si: 'other',
};

/** "zh-Hant-TW" → "zh"; anything unusable → "und". */
export function primaryLanguage(language: string): string {
  const primary = language.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  return /^[a-z]{2,3}$/.test(primary) ? primary : 'und';
}

export function adapterFor(language: string, target: TargetScript): AdapterId | null {
  const source = primaryLanguage(language);
  const id = `${source}-${target}`;
  return id in ADAPTERS ? (id as AdapterId) : null;
}

/** What can be done for lyrics in `language` shown in `target` (work order §8.4). */
export function describePair(language: string, target: TargetScript, disabled: readonly string[] = []): PairSupport {
  const source = primaryLanguage(language);
  const native = source === 'und' ? 'other' : (NATIVE_SCRIPT[source] ?? 'latin');
  if (native === target) return { source, target, level: 'same', method: 'none', adapter: null, limits: [] };
  const adapter = adapterFor(source, target);
  if (!adapter || disabled.includes(adapter)) return { source, target, level: 'unsupported', method: 'none', adapter: null, limits: [] };
  const info = ADAPTERS[adapter];
  return { source, target, level: info.level, method: info.method, adapter, limits: info.limits };
}

/** Every script the lyrics of `language` can be converted into (not counting their own script). */
export function convertibleTargets(language: string, disabled: readonly string[] = []): TargetScript[] {
  return TARGET_SCRIPTS.filter((target) => {
    const level = describePair(language, target, disabled).level;
    return level === 'supported' || level === 'limited';
  });
}

/**
 * The script a person most likely reads, from the language they chose for the app
 * (the app language decides, not the location — work order §8.9).
 */
export function defaultTargetFor(appLanguage: string): TargetScript {
  const primary = primaryLanguage(appLanguage);
  if (primary === 'ko') return 'hangul';
  if (primary === 'ja') return 'katakana';
  return 'latin';
}
