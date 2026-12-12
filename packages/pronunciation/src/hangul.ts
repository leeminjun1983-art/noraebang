/**
 * Hangul syllable arithmetic (Unicode block U+AC00–U+D7A3): a syllable is
 * initial consonant × 21 × 28 + vowel × 28 + final consonant.
 */
export const INITIALS = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'] as const;
export const MEDIALS = ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ', 'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ'] as const;
export const FINALS = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'] as const;

const SYLLABLE_BASE = 0xac00;
const SYLLABLE_LAST = 0xd7a3;

export interface Jamo {
  /** Initial consonant; 'ㅇ' when the syllable starts with its vowel. */
  initial: string;
  medial: string;
  /** Final consonant (받침) or '' for none. */
  final: string;
}

export function isHangulSyllable(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return code >= SYLLABLE_BASE && code <= SYLLABLE_LAST;
}

export function decomposeSyllable(char: string): Jamo | null {
  const code = char.codePointAt(0) ?? 0;
  if (code < SYLLABLE_BASE || code > SYLLABLE_LAST) return null;
  const offset = code - SYLLABLE_BASE;
  return {
    initial: INITIALS[Math.floor(offset / 588)] as string,
    medial: MEDIALS[Math.floor((offset % 588) / 28)] as string,
    final: FINALS[offset % 28] as string,
  };
}

/** Build one syllable; returns '' when a part is not a valid jamo for its position. */
export function composeSyllable(initial: string, medial: string, final = ''): string {
  const i = (INITIALS as readonly string[]).indexOf(initial);
  const m = (MEDIALS as readonly string[]).indexOf(medial);
  const f = (FINALS as readonly string[]).indexOf(final);
  if (i < 0 || m < 0 || f < 0) return '';
  return String.fromCodePoint(SYLLABLE_BASE + i * 588 + m * 28 + f);
}
