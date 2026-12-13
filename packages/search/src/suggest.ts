import { normalizeText } from '@gk/shared-types';

/**
 * Search-as-you-type suggestions (autocomplete). The suggestions come only from what this service
 * already knows — the popular chart it shows on the start screen, searches people ran before, and
 * the visitor's own history — never from a provider call per keystroke (each provider search
 * costs quota) and never from YouTube's own suggestion service (it is not part of the official API).
 */

const CHOSEONG = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const HANGUL_FIRST = 0xac00;
const HANGUL_LAST = 0xd7a3;
const CHOSEONG_SET = new Set(CHOSEONG);

/** Text reduced for matching: lower case, no punctuation, no spaces ("눈이 오잖아" = "눈이오잖아"). */
export function suggestKey(text: string): string {
  // Text normalization turns typed consonants ("ㄴ") into their combining forms; turn them back so
  // that they compare equal to the initial consonants taken from whole syllables.
  return normalizeText(text)
    .replace(/ /g, '')
    .replace(/[\u1100-\u1112]/g, (char) => CHOSEONG[char.charCodeAt(0) - 0x1100]!);
}

/** The initial consonants of Hangul syllables ("눈이 오잖아" → "ㄴㅇㅇㅈㅇ"); other characters stay. */
export function choseongOf(text: string): string {
  let out = '';
  for (const char of suggestKey(text)) {
    const code = char.codePointAt(0)!;
    out += code >= HANGUL_FIRST && code <= HANGUL_LAST ? CHOSEONG[Math.floor((code - HANGUL_FIRST) / 588)]! : char;
  }
  return out;
}

/** True when the text consists of Hangul initial consonants only (a "초성" query such as "ㄴㅇㅇㅈㅇ"). */
export function isChoseongQuery(text: string): boolean {
  const key = suggestKey(text);
  return key.length > 0 && Array.from(key).every((char) => CHOSEONG_SET.has(char));
}

const JONGSEONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const isSyllable = (code: number) => code >= HANGUL_FIRST && code <= HANGUL_LAST;

/**
 * Does `text` start with what was typed? While Korean is being typed the last syllable is often
 * unfinished, so two more cases count as a start:
 *  - "오자" → "오잖아": the last syllable gains a final consonant;
 *  - "눈" → "누나": the final consonant typed so far becomes the start of the next syllable.
 */
function startsWithTyped(text: string, typed: string): boolean {
  if (text.startsWith(typed)) return true;
  const a = Array.from(text);
  const b = Array.from(typed);
  if (b.length === 0 || a.length < b.length) return false;
  for (let i = 0; i < b.length - 1; i += 1) if (a[i] !== b[i]) return false;
  const last = b.at(-1)!.codePointAt(0)!;
  if (!isSyllable(last)) return false;
  const actual = a[b.length - 1]!.codePointAt(0)!;
  const final = (last - HANGUL_FIRST) % 28;
  if (final === 0) return isSyllable(actual) && actual > last && actual < last + 28;
  const next = a[b.length]?.codePointAt(0);
  if (actual !== last - final || next === undefined || !isSyllable(next)) return false;
  return CHOSEONG[Math.floor((next - HANGUL_FIRST) / 588)] === JONGSEONG[final];
}

/**
 * How well a candidate fits the typed text: 4 = starts with it, 3 = a word starts with it,
 * 2 = contains it, 1 = its initial consonants match somewhere, 0 = no match.
 */
export function suggestMatch(input: string, candidate: string): number {
  const typed = suggestKey(input);
  const key = suggestKey(candidate);
  if (!typed || !key) return 0;
  if (isChoseongQuery(input)) {
    const initials = choseongOf(candidate);
    if (initials.startsWith(typed)) return 4;
    return initials.includes(typed) ? 1 : 0;
  }
  if (startsWithTyped(key, typed)) return 4;
  const words = normalizeText(candidate).split(' ').filter(Boolean);
  for (let index = 1; index < words.length; index += 1) {
    if (startsWithTyped(words.slice(index).join(''), typed)) return 3;
  }
  return key.includes(typed) ? 2 : 0;
}

export interface SuggestCandidate {
  /** The text that is searched when the suggestion is chosen. */
  text: string;
  /** Larger = offered earlier among equally good matches (e.g. how often it was searched). */
  weight?: number;
}

/**
 * The best suggestions for the typed text: better matches first, then heavier candidates, then
 * shorter texts; without repeats (texts that differ only in spacing or case count as one).
 */
export function rankSuggestions(input: string, candidates: Iterable<SuggestCandidate>, limit = 8): string[] {
  const typed = suggestKey(input);
  if (!typed) return [];
  const best = new Map<string, { text: string; match: number; weight: number; order: number }>();
  let order = 0;
  for (const candidate of candidates) {
    const text = candidate.text.trim().replace(/\s+/g, ' ');
    const key = suggestKey(text);
    order += 1;
    if (!key || key === typed) continue;
    const match = suggestMatch(input, text);
    if (match === 0) continue;
    const weight = candidate.weight ?? 0;
    const known = best.get(key);
    if (!known || match > known.match || (match === known.match && weight > known.weight)) best.set(key, { text, match, weight, order: known?.order ?? order });
  }
  return [...best.values()]
    .sort((a, b) => b.match - a.match || b.weight - a.weight || a.text.length - b.text.length || a.order - b.order)
    .slice(0, Math.max(0, limit))
    .map((entry) => entry.text);
}
