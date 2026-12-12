import { describe, expect, it } from 'vitest';
import { englishWordToHangul, type EnglishLookup } from './english';
import { arpabetToHangul } from './english-arpabet';
import { guessEnglishPhonemes } from './english-guess';

/** [word, dictionary pronunciation, Hangul] */
const WORDS: ReadonlyArray<[string, string, string]> = [
  ['amazing', 'AH0 M EY1 Z IH0 NG', '어메이징'],
  ['grace', 'G R EY1 S', '그레이스'],
  ['sweet', 'S W IY1 T', '스위트'],
  ['sound', 'S AW1 N D', '사운드'],
  ['night', 'N AY1 T', '나이트'],
  ['love', 'L AH1 V', '러브'],
  // p / t / k close the syllable after a short vowel, and get their own after a long one
  ['cat', 'K AE1 T', '캣'],
  ['book', 'B UH1 K', '북'],
  ['act', 'AE1 K T', '액트'],
  ['make', 'M EY1 K', '메이크'],
  ['heart', 'HH AA1 R T', '하트'],
  ['week', 'W IY1 K', '위크'],
  // l between sounds is written twice
  ['hello', 'HH AH0 L OW1', '헐로'],
  ['blue', 'B L UW1', '블루'],
  ['believe', 'B IH0 L IY1 V', '빌리브'],
  ['lovely', 'L AH1 V L IY0', '러블리'],
  // groups of consonants
  ['street', 'S T R IY1 T', '스트리트'],
  ['three', 'TH R IY1', '스리'],
  ['next', 'N EH1 K S T', '넥스트'],
  ['thanks', 'TH AE1 NG K S', '생크스'],
  ['film', 'F IH1 L M', '필름'],
  ['singing', 'S IH1 NG IH0 NG', '싱잉'],
  // r after a vowel
  ['here', 'HH IY1 R', '히어'],
  ['there', 'DH EH1 R', '데어'],
  ['more', 'M AO1 R', '모어'],
  ['short', 'SH AO1 R T', '쇼트'],
  ['war', 'W AO1 R', '워'],
  ['power', 'P AW1 ER0', '파워'],
  ['fire', 'F AY1 ER0', '파이어'],
  ['hurry', 'HH ER1 IY0', '허리'],
  ['world', 'W ER1 L D', '월드'],
  // w and y glides
  ['queen', 'K W IY1 N', '퀸'],
  ['always', 'AO1 L W EY2 Z', '올웨이즈'],
  ['want', 'W AA1 N T', '원트'],
  ['music', 'M Y UW1 Z IH0 K', '뮤직'],
  ['you', 'Y UW1', '유'],
  // sh / ch / j
  ['she', 'SH IY1', '시'],
  ['show', 'SH OW1', '쇼'],
  ['fish', 'F IH1 SH', '피시'],
  ['shrimp', 'SH R IH1 M P', '슈림프'],
  ['much', 'M AH1 CH', '머치'],
  ['bridge', 'B R IH1 JH', '브리지'],
  // endings
  ["it's", 'IH1 T S', '이츠'],
  ['friends', 'F R EH1 N D Z', '프렌즈'],
  ['apple', 'AE1 P AH0 L', '애플'],
  ['little', 'L IH1 T AH0 L', '리틀'],
  ['heaven', 'HH EH1 V AH0 N', '헤븐'],
  ['reason', 'R IY1 Z AH0 N', '리즌'],
  ["didn't", 'D IH1 D AH0 N T', '디든트'],
  ['wonderful', 'W AH1 N D ER0 F AH0 L', '원더풀'],
  ['happiness', 'HH AE1 P IY0 N AH0 S', '해피니스'],
  ['kisses', 'K IH1 S AH0 Z', '키시즈'],
];

describe('English pronunciation → Hangul [F-M06-05]', () => {
  it.each(WORDS)('%s (%s) → %s', (word, phonemes, hangul) => {
    expect(arpabetToHangul(phonemes, word)).toBe(hangul);
  });

  it('returns nothing for a pronunciation without a vowel', () => {
    expect(arpabetToHangul('SH')).toBe('');
    expect(arpabetToHangul('')).toBe('');
  });
});

const DICTIONARY: Record<string, string> = Object.fromEntries(WORDS.map(([word, phonemes]) => [word, phonemes]));
Object.assign(DICTIONARY, {
  through: 'TH R UW1', though: 'DH OW1', thought: 'TH AO1 T', tough: 'T AH1 F', knight: 'N AY1 T', loving: 'L AH1 V IH0 NG', girl: 'G ER1 L',
  kiss: 'K IH1 S', dance: 'D AE1 N S', cry: 'K R AY1', usa: 'Y UW2 EH2 S EY1', cafe: 'K AH0 F EY1', good: 'G UH1 D', lol: 'L AA1 L',
});
const lookup: EnglishLookup = (word) => DICTIONARY[word];

describe('English words → Hangul [F-M06-05]', () => {
  it('uses the pronunciation, not the letters: the same letters "ough" give four different sounds', () => {
    expect(englishWordToHangul('through', lookup).text).toBe('스루');
    expect(englishWordToHangul('though', lookup).text).toBe('도');
    expect(englishWordToHangul('thought', lookup).text).toBe('소트');
    expect(englishWordToHangul('tough', lookup).text).toBe('터프');
  });

  it('silent letters stay silent, and capitals or accents do not matter', () => {
    expect(englishWordToHangul('Knight', lookup)).toEqual({ text: '나이트', guessed: false, converted: true });
    expect(englishWordToHangul('NIGHT', lookup).text).toBe('나이트');
    expect(englishWordToHangul('Café', lookup).text).toBe('커페이');
    expect(englishWordToHangul('It’s', lookup).text).toBe('이츠');
  });

  it('builds forms the dictionary does not list from the word they come from', () => {
    expect(englishWordToHangul("lovin'", lookup)).toEqual({ text: '러빈', guessed: false, converted: true });
    expect(englishWordToHangul("girl's", lookup).text).toBe('걸즈');
    expect(englishWordToHangul('danced', lookup).text).toBe('댄스트');
    expect(englishWordToHangul('crying', lookup).text).toBe('크라이잉');
    expect(englishWordToHangul("heart'll", lookup).text).toBe('하틀');
  });

  it('reads abbreviations letter by letter', () => {
    expect(englishWordToHangul('USA', lookup).text).toBe('유에스에이');
    expect(englishWordToHangul('BTS', lookup).text).toBe('비티에스');
    expect(englishWordToHangul('NYC', lookup).text).toBe('엔와이시');
    // …but a word written in capitals is still a word
    expect(englishWordToHangul('LOVE', lookup).text).toBe('러브');
    expect(englishWordToHangul('LOL', lookup).text).toBe('랄');
  });

  it('uses the usual Korean spelling of very common words', () => {
    expect(englishWordToHangul('good', lookup).text).toBe('굿');
    expect(englishWordToHangul('and', lookup).text).toBe('앤드');
  });

  it('marks words that are not in the dictionary as guessed', () => {
    expect(englishWordToHangul('blackpink', lookup)).toEqual({ text: '블랙핑크', guessed: true, converted: true });
    expect(englishWordToHangul('yolo', lookup).guessed).toBe(true);
  });

  it('leaves sounds without a vowel as they are', () => {
    expect(englishWordToHangul('mmm', lookup)).toEqual({ text: 'mmm', guessed: false, converted: false });
    expect(englishWordToHangul('Shh', lookup).converted).toBe(false);
    expect(englishWordToHangul('SKRRT', lookup).converted).toBe(false);
  });

  it('an operator correction wins over the dictionary and the built-in list [F-M06-10]', () => {
    const overrides = new Map([['good', '구웃'], ['night', '나잇']]);
    expect(englishWordToHangul('Good', lookup, overrides).text).toBe('구웃');
    expect(englishWordToHangul('night', lookup, overrides).text).toBe('나잇');
  });
});

describe('guessing words that are not in the dictionary', () => {
  it.each([
    ['blackpink', 'B L AE K P IH NG K'],
    ['time', 'T AY M'],
    ['luv', 'L AH V'],
    ['sky', 'S K AY'],
    ['phone', 'F OW N'],
  ])('%s → %s', (word, phonemes) => {
    expect(guessEnglishPhonemes(word)).toBe(phonemes);
  });

  it('gives up on words without a vowel', () => {
    expect(guessEnglishPhonemes('skrrt')).toBe('');
    expect(guessEnglishPhonemes('zzz')).toBe('');
  });
});
