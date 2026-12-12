import { composeSyllable } from './hangul';

/**
 * English pronunciation (ARPAbet phonemes of the CMU Pronouncing Dictionary, American English)
 * → Hangul. The mapping follows the Korean loanword rules (외래어 표기법) applied to the sounds,
 * never to the letters: "night" is N AY T → 나이트, not ㄴ-ㅣ-ㄱ-ㅎ-ㅌ.
 *
 * What Hangul cannot show: f/p, v/b, r/l, th/s and z/j are written with the same letters, a
 * consonant without a vowel gets a weak 으, and unstressed vowels are all written 어.
 */
interface Syllable {
  initial: string;
  medial: string;
  final: string;
}

/** Vowel → medial(s). Diphthongs take two Hangul syllables (AY → 아이). */
const VOWELS: Record<string, readonly string[]> = {
  AA: ['ㅏ'], AE: ['ㅐ'], AH: ['ㅓ'], AO: ['ㅗ'], AW: ['ㅏ', 'ㅜ'], AY: ['ㅏ', 'ㅣ'], EH: ['ㅔ'], ER: ['ㅓ'],
  EY: ['ㅔ', 'ㅣ'], IH: ['ㅣ'], IY: ['ㅣ'], OW: ['ㅗ'], OY: ['ㅗ', 'ㅣ'], UH: ['ㅜ'], UW: ['ㅜ'],
  // Not a CMU symbol: the weak vowel of a syllabic consonant (apple → 애플), see `withSpellingHints`.
  EU: ['ㅡ'],
};
const Y_GLIDE: Record<string, string> = { ㅏ: 'ㅑ', ㅐ: 'ㅒ', ㅓ: 'ㅕ', ㅔ: 'ㅖ', ㅗ: 'ㅛ', ㅜ: 'ㅠ', ㅡ: 'ㅠ', ㅣ: 'ㅣ' };
const W_GLIDE: Record<string, string> = { ㅏ: 'ㅘ', ㅐ: 'ㅙ', ㅓ: 'ㅝ', ㅔ: 'ㅞ', ㅗ: 'ㅝ', ㅜ: 'ㅜ', ㅡ: 'ㅜ', ㅣ: 'ㅟ' };

const ONSET: Record<string, string> = {
  B: 'ㅂ', CH: 'ㅊ', D: 'ㄷ', DH: 'ㄷ', F: 'ㅍ', G: 'ㄱ', HH: 'ㅎ', JH: 'ㅈ', K: 'ㅋ', L: 'ㄹ', M: 'ㅁ', N: 'ㄴ',
  P: 'ㅍ', R: 'ㄹ', S: 'ㅅ', SH: 'ㅅ', T: 'ㅌ', TH: 'ㅅ', V: 'ㅂ', Z: 'ㅈ', ZH: 'ㅈ',
};
/** Vowel a consonant gets when no vowel follows it: 으, or 이 after the "sh / ch / j" sounds. */
const WEAK_VOWEL: Record<string, string> = { CH: 'ㅣ', JH: 'ㅣ', ZH: 'ㅣ', SH: 'ㅣ' };
const NASAL_FINAL: Record<string, string> = { M: 'ㅁ', N: 'ㄴ', NG: 'ㅇ' };
const STOP_FINAL: Record<string, string> = { P: 'ㅂ', T: 'ㅅ', K: 'ㄱ' };
/** After these vowels a final p / t / k closes the syllable (cat → 캣); after long ones it does not (night → 나이트). */
const SHORT_VOWELS = new Set(['IH', 'EH', 'AE', 'AH', 'UH', 'AA']);
/** Only these join a following w into one syllable (queen → 퀸); others keep two (sweet → 스위트). */
const W_JOINING = new Set(['G', 'K', 'HH']);
const SONORANTS = new Set(['L', 'R', 'M', 'N']);
const OBSTRUENTS = new Set(['P', 'B', 'T', 'D', 'K', 'G', 'F', 'V', 'S', 'Z', 'TH', 'DH']);
const SIBILANTS = new Set(['S', 'Z', 'SH', 'ZH', 'CH', 'JH']);

const isVowel = (phone: string | undefined): boolean => phone !== undefined && phone in VOWELS;

/**
 * The dictionary writes the syllabic consonants of "apple", "heaven" and "didn't" as a full weak
 * vowel (AH0). Korean writes them with 으 (애플, 헤븐, 디든트), and a few endings have a fixed
 * form (-ful 풀, -ness 니스, -less 리스). The spelling tells these cases apart.
 */
function withSpellingHints(raw: readonly string[], spelling: string): string[] {
  const phones = raw.map((phone) => phone.replace(/\d/g, ''));
  const word = spelling.toLowerCase();
  /** Position of the weak vowel when the word ends in [...before, AH0, ...after (+ one of `tails`)]. */
  const weakBefore = (after: readonly string[], tails: readonly string[], before: (phone: string) => boolean): number => {
    for (const tail of ['', ...tails]) {
      const end = tail ? [...after, tail] : [...after];
      const at = raw.length - end.length - 1;
      if (at < 1 || raw[at] !== 'AH0' || !before(phones[at - 1]!)) continue;
      if (end.every((phone, offset) => phones[at + 1 + offset] === phone)) return at;
    }
    return -1;
  };
  const consonant = (phone: string): boolean => !isVowel(phone);
  const obstruent = (phone: string): boolean => OBSTRUENTS.has(phone);
  const set = (at: number, vowel: string): void => {
    if (at >= 0) phones[at] = vowel;
  };

  if (/[^aeiou]le[sd]?$/.test(word)) set(weakBefore(['L'], ['Z', 'D'], consonant), 'EU');
  else if (/[^aeiou]en(s|ed)?$/.test(word)) set(weakBefore(['N'], ['Z', 'D'], obstruent), 'EU');
  else if (/[^aeiou]ons?$/.test(word)) set(weakBefore(['N'], ['Z'], (phone) => phone === 'T' || phone === 'S' || phone === 'Z'), 'EU');
  else if (/n't$/.test(word)) set(weakBefore(['N', 'T'], [], obstruent), 'EU');
  else if (/ful$/.test(word)) set(weakBefore(['L'], [], (phone) => phone === 'F'), 'UH');
  else if (/(ness|less)$/.test(word)) set(weakBefore(['S'], [], (phone) => phone === 'N' || phone === 'L'), 'IH');
  // kisses → 키시즈, needed → 니디드
  else if (/es$/.test(word)) set(weakBefore(['Z'], [], (phone) => SIBILANTS.has(phone)), 'IH');
  else if (/ed$/.test(word)) set(weakBefore(['D'], [], (phone) => phone === 'T' || phone === 'D'), 'IH');
  return phones;
}

/** "more", "door", "four": the r after this vowel is heard as 어 at the end of the word (모어, 도어). */
const OPEN_OR = /(ore|oor|our|oar)(s|d|es|ed)?$/;

/**
 * @param pronunciation ARPAbet phonemes separated by spaces, e.g. "AH0 M EY1 Z IH0 NG"
 * @param spelling the word as written (optional; improves a few endings)
 * @returns the word in Hangul, or '' when the phonemes contain no vowel
 */
export function arpabetToHangul(pronunciation: string, spelling = ''): string {
  const phones = withSpellingHints(pronunciation.trim().split(/\s+/).filter(Boolean), spelling);
  if (!phones.some(isVowel)) return '';
  const count = phones.length;
  const out: Syllable[] = [];
  const last = (): Syllable | undefined => out[out.length - 1];
  const startsNucleus = (at: number): boolean => isVowel(phones[at]) || ((phones[at] === 'Y' || phones[at] === 'W') && isVowel(phones[at + 1]));
  const standalone = (phone: string, vowel?: string): void => {
    out.push({ initial: ONSET[phone] ?? 'ㅇ', medial: vowel ?? WEAK_VOWEL[phone] ?? 'ㅡ', final: '' });
  };

  /** A consonant that is not directly followed by a vowel. Returns how many phonemes it used. */
  const closing = (at: number): number => {
    const phone = phones[at]!;
    const previous = phones[at - 1];
    const next = phones[at + 1];
    const syllable = last();
    const endsWord = at === count - 1;
    const nextEndsWord = at + 1 === count - 1;

    if (phone in NASAL_FINAL) {
      const final = NASAL_FINAL[phone]!;
      if (syllable && syllable.final === '') syllable.final = final;
      // film → 필름, kiln → 킬른
      else out.push({ initial: syllable?.final === 'ㄹ' && phone !== 'NG' ? 'ㄹ' : 'ㅇ', medial: 'ㅡ', final });
      return 1;
    }
    if (phone === 'L') {
      if (syllable && syllable.final === '') syllable.final = 'ㄹ';
      else out.push({ initial: 'ㅇ', medial: 'ㅡ', final: 'ㄹ' });
      return 1;
    }
    if (phone === 'R') {
      if (previous === 'AW' && syllable?.medial === 'ㅜ') {
        // hour → 아워
        syllable.medial = 'ㅝ';
      } else if (previous === 'AO') {
        // more → 모어, doors → 도어즈; but short → 쇼트, war → 워
        if ((endsWord || nextEndsWord) && syllable?.medial !== 'ㅝ' && OPEN_OR.test(spelling.toLowerCase())) out.push({ initial: 'ㅇ', medial: 'ㅓ', final: '' });
      } else if (previous !== undefined && isVowel(previous) && !['AA', 'ER', 'AH', 'EU'].includes(previous)) {
        // here → 히어, there → 데어, sure → 슈어
        out.push({ initial: 'ㅇ', medial: 'ㅓ', final: '' });
      }
      return 1;
    }
    if (phone in STOP_FINAL) {
      if (phone === 'T' && next === 'S' && nextEndsWord) {
        // it's → 이츠, nights → 나이츠
        out.push({ initial: 'ㅊ', medial: 'ㅡ', final: '' });
        return 2;
      }
      const short = previous !== undefined && SHORT_VOWELS.has(previous);
      if (short && syllable && syllable.final === '' && !(next !== undefined && SONORANTS.has(next))) syllable.final = STOP_FINAL[phone]!;
      else standalone(phone);
      return 1;
    }
    if (phone === 'D' && next === 'Z' && nextEndsWord) {
      // friends → 프렌즈, words → 워즈
      out.push({ initial: 'ㅈ', medial: 'ㅡ', final: '' });
      return 2;
    }
    if (phone === 'SH') {
      // fish → 피시, but shrimp → 슈림프
      standalone(phone, endsWord ? 'ㅣ' : 'ㅠ');
      return 1;
    }
    if (phone in ONSET) standalone(phone);
    return 1;
  };

  /** A vowel with the glide and the consonant in front of it. Returns the index after the vowel. */
  const nucleus = (start: number, onset: string | null): number => {
    let at = start;
    let glide: string | null = null;
    if (phones[at] === 'Y' || phones[at] === 'W') {
      glide = phones[at]!;
      at += 1;
    }
    const vowel = phones[at]!;
    const beforeVowel = phones[at - 1];
    const medials = [...VOWELS[vowel]!];
    let initial = 'ㅇ';

    if (onset === null) {
      // hurry → 허리, forever → 퍼레버: the r of "er" starts the next syllable.
      if (glide === null && beforeVowel === 'ER') initial = 'ㄹ';
    } else if (onset === 'NG') {
      closing(start - 1);
    } else if (glide === 'W' && !W_JOINING.has(onset)) {
      // sweet → 스위트, always → 올웨이즈
      if (onset in NASAL_FINAL || onset === 'L' || onset === 'R') closing(start - 1);
      else standalone(onset, onset === 'SH' ? 'ㅠ' : undefined);
    } else {
      initial = ONSET[onset] ?? 'ㅇ';
      if (onset === 'L') {
        // hello → 헐로, blue → 블루: l between sounds is written twice.
        const syllable = last();
        if (syllable && syllable.final === '') syllable.final = 'ㄹ';
      }
      if (onset === 'SH') {
        // she → 시, show → 쇼
        medials[0] = Y_GLIDE[medials[0]!] ?? medials[0]!;
        if (glide === 'Y') glide = null;
      }
      if (glide === 'Y' && (onset === 'CH' || onset === 'JH' || onset === 'ZH')) glide = null;
    }

    if (glide === 'Y') medials[0] = Y_GLIDE[medials[0]!] ?? medials[0]!;
    // want → 원트, quality → 퀄러티 (the usual Korean spelling follows "wo")
    if (glide === 'W') medials[0] = vowel === 'AA' ? 'ㅝ' : (W_GLIDE[medials[0]!] ?? medials[0]!);

    const previousSyllable = last();
    if (vowel === 'ER' && onset === null && glide === null && beforeVowel === 'AW' && previousSyllable?.medial === 'ㅜ' && previousSyllable.initial === 'ㅇ') {
      // power → 파워, flower → 플라워
      previousSyllable.medial = 'ㅝ';
      return at + 1;
    }
    out.push({ initial, medial: medials[0]!, final: '' });
    for (const medial of medials.slice(1)) out.push({ initial: 'ㅇ', medial, final: '' });
    return at + 1;
  };

  for (let at = 0; at < count; ) {
    if (startsNucleus(at)) at = nucleus(at, null);
    else if (startsNucleus(at + 1)) at = nucleus(at + 1, phones[at]!);
    else at += closing(at);
  }
  return out.map((syllable) => composeSyllable(syllable.initial, syllable.medial, syllable.final)).join('');
}
