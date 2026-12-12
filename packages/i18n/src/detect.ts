import { DEFAULT_LOCALE, LOCALE_CODES, type LocaleCode } from './locales';

interface ParsedTag {
  lang: string;
  script?: string;
  region?: string;
}

const LEGACY_LANG: Record<string, string> = { iw: 'he', in: 'id', ji: 'yi', jw: 'jv', tl: 'fil' };

export function parseLanguageTag(tag: string): ParsedTag | null {
  const parts = tag.trim().replace(/_/g, '-').split('-').filter(Boolean);
  const first = parts[0]?.toLowerCase();
  if (!first || !/^[a-z]{2,3}$/.test(first)) return null;
  const parsed: ParsedTag = { lang: LEGACY_LANG[first] ?? first };
  for (const part of parts.slice(1)) {
    if (/^[A-Za-z]{4}$/.test(part)) parsed.script = part[0]!.toUpperCase() + part.slice(1).toLowerCase();
    else if (/^[A-Za-z]{2}$/.test(part) || /^\d{3}$/.test(part)) parsed.region = part.toUpperCase();
  }
  return parsed;
}

/** Parse an HTTP Accept-Language header into tags ordered by preference. */
export function parseAcceptLanguage(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      let q = 1;
      for (const p of params) {
        const m = p.trim().match(/^q=([0-9.]+)$/i);
        if (m) q = Number(m[1]);
      }
      return { tag: tag.trim(), q: Number.isFinite(q) ? q : 0, index };
    })
    .filter((x) => x.tag && x.tag !== '*' && x.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index)
    .map((x) => x.tag);
}

const TRADITIONAL_CHINESE_REGIONS = new Set(['TW', 'HK', 'MO']);

/**
 * Pick the best supported UI language for an ordered list of preferred tags
 * (navigator.languages or a parsed Accept-Language header).
 * The browser language always wins over the estimated country (work order §3.1).
 */
export function matchLocale(
  preferred: readonly string[] | null | undefined,
  supported: readonly string[] = LOCALE_CODES,
  fallback: string = DEFAULT_LOCALE,
): LocaleCode {
  for (const tag of preferred ?? []) {
    const p = parseLanguageTag(tag);
    if (!p) continue;
    if (p.lang === 'zh') {
      const traditional = p.script === 'Hant' || (!p.script && !!p.region && TRADITIONAL_CHINESE_REGIONS.has(p.region));
      const candidate = traditional ? 'zh-TW' : 'zh-CN';
      if (supported.includes(candidate)) return candidate as LocaleCode;
      continue;
    }
    const exact = supported.find((s) => s.toLowerCase() === (p.region ? `${p.lang}-${p.region.toLowerCase()}` : p.lang));
    if (exact) return exact as LocaleCode;
    const byLanguage = supported.find((s) => s.toLowerCase().split('-')[0] === p.lang);
    if (byLanguage) return byLanguage as LocaleCode;
  }
  return fallback as LocaleCode;
}
