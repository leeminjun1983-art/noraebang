import { isHangulSyllable } from './hangul';
import { pronounceKorean, type Sound } from './korean-phonology';

/**
 * Korean → Latin letters, following the Revised Romanization of Korean (국어의 로마자 표기법)
 * applied to the pronunciation, with one deliberate difference for singers: ㅎ merging is always
 * written as it sounds (축하 → chuka), also in nouns.
 */
const INITIAL: Record<string, string> = {
  ㄱ: 'g', ㄲ: 'kk', ㄴ: 'n', ㄷ: 'd', ㄸ: 'tt', ㄹ: 'r', ㅁ: 'm', ㅂ: 'b', ㅃ: 'pp', ㅅ: 's', ㅆ: 'ss',
  ㅇ: '', ㅈ: 'j', ㅉ: 'jj', ㅊ: 'ch', ㅋ: 'k', ㅌ: 't', ㅍ: 'p', ㅎ: 'h',
};
const MEDIAL: Record<string, string> = {
  ㅏ: 'a', ㅐ: 'ae', ㅑ: 'ya', ㅒ: 'yae', ㅓ: 'eo', ㅔ: 'e', ㅕ: 'yeo', ㅖ: 'ye', ㅗ: 'o', ㅘ: 'wa', ㅙ: 'wae',
  ㅚ: 'oe', ㅛ: 'yo', ㅜ: 'u', ㅝ: 'wo', ㅞ: 'we', ㅟ: 'wi', ㅠ: 'yu', ㅡ: 'eu', ㅢ: 'ui', ㅣ: 'i',
};
const FINAL: Record<string, string> = { '': '', ㄱ: 'k', ㄴ: 'n', ㄷ: 't', ㄹ: 'l', ㅁ: 'm', ㅂ: 'p', ㅇ: 'ng' };

export function romanizeSounds(sounds: readonly Sound[]): string {
  let out = '';
  sounds.forEach((sound, index) => {
    const previous = sounds[index - 1];
    // ㄹㄹ is written "ll"; a single ㄹ before a vowel is "r".
    const initial = sound.initial === 'ㄹ' && previous?.final === 'ㄹ' ? 'l' : (INITIAL[sound.initial] ?? '');
    out += initial + (MEDIAL[sound.medial] ?? '') + (FINAL[sound.final] ?? '');
  });
  return out;
}

/** Split text into runs of Hangul syllables and everything else. */
export function splitHangulRuns(text: string): Array<{ hangul: boolean; text: string }> {
  const runs: Array<{ hangul: boolean; text: string }> = [];
  for (const char of text) {
    const hangul = isHangulSyllable(char);
    const last = runs[runs.length - 1];
    if (last && last.hangul === hangul) last.text += char;
    else runs.push({ hangul, text: char });
  }
  return runs;
}

/** Korean text → Latin letters. Everything that is not Hangul is kept as it is. */
export function koreanToLatin(text: string): string {
  return splitHangulRuns(text)
    .map((run) => (run.hangul ? romanizeSounds(pronounceKorean(run.text)) : run.text))
    .join('');
}
