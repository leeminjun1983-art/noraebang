import { normalizeText } from '@gk/shared-types';

export type Script = 'hangul' | 'kana' | 'han' | 'latin' | 'cyrillic' | 'thai' | 'arabic' | 'other';

const SCRIPT_TESTS: Array<[Script, RegExp]> = [
  ['hangul', /\p{Script=Hangul}/u],
  ['kana', /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ['han', /\p{Script=Han}/u],
  ['cyrillic', /\p{Script=Cyrillic}/u],
  ['thai', /\p{Script=Thai}/u],
  ['arabic', /\p{Script=Arabic}/u],
  ['latin', /\p{Script=Latin}/u],
];

/** Writing systems that occur in a text (used to guess which country's karaoke keywords fit). */
export function scriptsOf(text: string): Script[] {
  return SCRIPT_TESTS.filter(([, pattern]) => pattern.test(text)).map(([script]) => script);
}

const CJK = '\\p{Script=Hangul}\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}';
const LATIN_THEN_CJK = new RegExp(`([a-z0-9])([${CJK}])`, 'gu');
const CJK_THEN_LATIN = new RegExp(`([${CJK}])([a-z0-9])`, 'gu');
const ANY_CJK = new RegExp(`[${CJK}]`, 'u');

/**
 * Words of a normalized text. Words are also split where Latin letters meet CJK characters
 * ("TJ노래방" → "tj", "노래방"); CJK text without spaces otherwise stays one token.
 */
export function tokenize(text: string): string[] {
  const normalized = normalizeText(text).replace(LATIN_THEN_CJK, '$1 $2').replace(CJK_THEN_LATIN, '$1 $2');
  return normalized ? normalized.split(' ') : [];
}

const isCjk = (token: string) => ANY_CJK.test(token);

/** Levenshtein distance with an upper bound (stops early once the bound is exceeded). */
export function editDistance(a: string, b: string, max = 2): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
      current.push(value);
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return max + 1;
    previous = current;
  }
  return previous[b.length]!;
}

function bigrams(text: string): Set<string> {
  const chars = Array.from(text);
  const out = new Set<string>();
  for (let i = 0; i < chars.length - 1; i += 1) out.add(chars[i]! + chars[i + 1]!);
  return out;
}

/** Share of the needle's character pairs that occur in the haystack (0 – 1). */
export function bigramCoverage(needle: string, haystack: string): number {
  const wanted = bigrams(needle);
  if (wanted.size === 0) return haystack.includes(needle) ? 1 : 0;
  const have = bigrams(haystack);
  let hits = 0;
  for (const pair of wanted) if (have.has(pair)) hits += 1;
  return hits / wanted.size;
}

/**
 * How well one query word is found in a text (0 – 1). Tolerates spacing differences (the text is
 * compared without spaces) and small typos (one wrong letter in longer Latin words, partial
 * overlap for CJK words).
 */
export function tokenMatch(token: string, textTokens: readonly string[], squashedText: string): number {
  if (!token) return 0;
  // Short non-CJK words ("iu", "go") must be whole words; "iu" is not found inside "sirius".
  if (!isCjk(token) && Array.from(token).length <= 3) return textTokens.includes(token) ? 1 : 0;
  if (squashedText.includes(token)) return 1;
  if (isCjk(token)) {
    const coverage = bigramCoverage(token, squashedText);
    return coverage >= 0.5 ? 0.4 + 0.5 * coverage : 0;
  }
  if (token.length >= 4) {
    const allowed = token.length >= 8 ? 2 : 1;
    for (const candidate of textTokens) {
      if (editDistance(token, candidate, allowed) <= allowed) return 0.75;
      // A typo inside a longer word: compare with the same-length prefix.
      if (candidate.length > token.length && editDistance(token, candidate.slice(0, token.length), 1) <= 1) return 0.6;
    }
  }
  return 0;
}

/** Average match of all query words against a text (0 – 1). */
export function queryMatch(queryTokens: readonly string[], text: string): number {
  if (queryTokens.length === 0) return 0;
  const textTokens = tokenize(text);
  const squashed = textTokens.join('');
  let total = 0;
  for (const token of queryTokens) total += tokenMatch(token, textTokens, squashed);
  // A query typed without spaces ("좋은날") against a spaced title ("좋은 날") and vice versa.
  const whole = queryTokens.join('');
  if (Array.from(whole).length >= (isCjk(whole) ? 2 : 4) && squashed.includes(whole)) return 1;
  return total / queryTokens.length;
}

/** Scripts that separate words with spaces, where a keyword must be a whole word. */
const SPACED_WORD = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]+$/u;
const sameWord = (token: string, word: string) => token === word || (word.length >= 4 && (token === `${word}s` || token === `${word}es`));

interface Keyword {
  parts: string[];
  /** Written together, for scripts without spaces; null: whole words are compared. */
  whole: string | null;
}
/** The same few hundred keywords are looked for in every title: each is taken apart once. */
const KEYWORDS = new Map<string, Keyword>();
const KEYWORDS_MAX = 5000;
function keywordOf(keyword: string): Keyword {
  const known = KEYWORDS.get(keyword);
  if (known) return known;
  const parts = tokenize(keyword);
  const read = { parts, whole: parts.every((part) => SPACED_WORD.test(part)) ? null : parts.join('') };
  if (KEYWORDS.size >= KEYWORDS_MAX) KEYWORDS.clear();
  KEYWORDS.set(keyword, read);
  return read;
}

/**
 * Does the text contain the keyword? In scripts that separate words with spaces the keyword must
 * be a whole word (or its plural): "cover" is not found in "Discovery", "mr" not in "Mrs".
 * Multi-word keywords must appear as a sequence. In other scripts the keyword may be part of a
 * longer run of characters ("노래방" in "코인노래방").
 */
export function containsKeyword(textTokens: readonly string[], squashedText: string, keyword: string): boolean {
  const { parts, whole } = keywordOf(keyword);
  if (parts.length === 0) return false;
  if (whole !== null) return squashedText.includes(whole);
  const last = parts.length - 1;
  for (let i = 0; i + parts.length <= textTokens.length; i += 1) {
    if (parts.every((part, offset) => (offset === last ? sameWord(textTokens[i + offset]!, part) : textTokens[i + offset] === part))) return true;
  }
  return false;
}

/**
 * What a title tells does not change, and lists of the same titles are read again and again (the
 * songs of the dance list several times every two minutes): each answer is worked out once.
 */
export function readOnce<T>(read: (...texts: string[]) => T, most = 5000): (...texts: string[]) => T {
  const known = new Map<string, T>();
  return (...texts) => {
    const key = texts.join('\u0000');
    const before = known.get(key);
    if (before !== undefined) return before;
    const answer = read(...texts);
    if (known.size >= most) known.clear();
    known.set(key, answer);
    return answer;
  };
}
