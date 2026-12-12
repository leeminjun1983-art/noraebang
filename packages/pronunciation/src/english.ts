import { arpabetToHangul } from './english-arpabet';
import { ENGLISH_EXCEPTIONS } from './english-exceptions';
import { guessEnglishPhonemes } from './english-guess';

/**
 * English words → Hangul. The pronunciation comes from a pronouncing dictionary (looked up by the
 * caller's `lookup`), never from the letters; only words missing from the dictionary are guessed
 * from their spelling, and those are reported so that the screen can mark them.
 */
export type EnglishLookup = (word: string) => string | undefined;

export interface EnglishWord {
  text: string;
  /** The word was not in the dictionary; its pronunciation was guessed from the spelling. */
  guessed: boolean;
  /** False when nothing could be done (the original word is returned). */
  converted: boolean;
}

/** Letter → [its name in dictionary phonemes, its usual Korean name]. */
const LETTER_NAMES: Readonly<Record<string, readonly [string, string]>> = {
  a: ['EY', '에이'], b: ['B IY', '비'], c: ['S IY', '시'], d: ['D IY', '디'], e: ['IY', '이'], f: ['EH F', '에프'], g: ['JH IY', '지'],
  h: ['EY CH', '에이치'], i: ['AY', '아이'], j: ['JH EY', '제이'], k: ['K EY', '케이'], l: ['EH L', '엘'], m: ['EH M', '엠'], n: ['EH N', '엔'],
  o: ['OW', '오'], p: ['P IY', '피'], q: ['K Y UW', '큐'], r: ['AA R', '아르'], s: ['EH S', '에스'], t: ['T IY', '티'], u: ['Y UW', '유'],
  v: ['V IY', '브이'], w: ['D AH B AH L Y UW', '더블유'], x: ['EH K S', '엑스'], y: ['W AY', '와이'], z: ['Z IY', '지'],
};
/** Sounds people write without a vowel (hmm, shh, zzz): never spelled out letter by letter. */
const INTERJECTION = /^(h*m+|s+h+|z+|b+r+|g+r+|p+s+t+|t+s+k+|p+f+t*)$/;
const VOICELESS = new Set(['P', 'T', 'K', 'F', 'TH']);
const SIBILANTS = new Set(['S', 'Z', 'SH', 'ZH', 'CH', 'JH']);
const lastPhone = (phones: string): string => (phones.split(' ').pop() ?? '').replace(/\d/g, '');

/** Plural / possessive / third person "s": cats → S, dogs → Z, kisses → IH Z. */
function addS(phones: string): string {
  const last = lastPhone(phones);
  if (SIBILANTS.has(last)) return `${phones} IH0 Z`;
  return `${phones} ${VOICELESS.has(last) ? 'S' : 'Z'}`;
}

function addEd(phones: string): string {
  const last = lastPhone(phones);
  if (last === 'T' || last === 'D') return `${phones} IH0 D`;
  return `${phones} ${VOICELESS.has(last) || SIBILANTS.has(last) ? 'T' : 'D'}`;
}

/** Pronunciation of a word that is not in the dictionary itself but is built from one that is. */
function derive(word: string, lookup: EnglishLookup): string | undefined {
  const first = (...candidates: string[]): string | undefined => {
    for (const candidate of candidates) {
      const found = candidate.length > 1 ? lookup(candidate) : undefined;
      if (found) return found;
    }
    return undefined;
  };
  let base: string | undefined;
  // singin' → singing with the last sound changed
  if (word.endsWith("in'") && (base = first(`${word.slice(0, -1)}g`))) return base.replace(/NG$/, 'N');
  if (word.endsWith("'s") && (base = first(word.slice(0, -2)))) return addS(base);
  if (word.endsWith("s'") && (base = first(word.slice(0, -1)))) return base;
  if (word.endsWith("'ll") && (base = first(word.slice(0, -3)))) return `${base} L`;
  if (word.endsWith("'d") && (base = first(word.slice(0, -2)))) return `${base} D`;
  if (word.endsWith("'ve") && (base = first(word.slice(0, -3)))) return `${base} V`;
  if (word.endsWith("'re") && (base = first(word.slice(0, -3)))) return `${base} R`;
  const bare = word.replace(/^'+|'+$/g, '');
  if (bare !== word && (base = first(bare))) return base;
  if (word.includes("'")) return undefined;
  if (word.endsWith('ies') && (base = first(`${word.slice(0, -3)}y`))) return addS(base);
  if (word.endsWith('es') && (base = first(word.slice(0, -2), word.slice(0, -1)))) return addS(base);
  if (word.endsWith('s') && !word.endsWith('ss') && (base = first(word.slice(0, -1)))) return addS(base);
  if (word.endsWith('ied') && (base = first(`${word.slice(0, -3)}y`))) return addEd(base);
  if (word.endsWith('ed') && (base = first(word.slice(0, -2), word.slice(0, -1), word.slice(0, -3)))) return addEd(base);
  if (word.endsWith('ing') && (base = first(word.slice(0, -3), `${word.slice(0, -3)}e`, word.slice(0, -4)))) return `${base} IH0 NG`;
  if (word.endsWith('in') && (base = first(`${word}g`))) return base.replace(/NG$/, 'N');
  if (word.endsWith('ly') && (base = first(word.slice(0, -2)))) return `${base} L IY0`;
  if (word.endsWith('er') && (base = first(word.slice(0, -2), word.slice(0, -1), word.slice(0, -3)))) return `${base} ER0`;
  if (word.endsWith('est') && (base = first(word.slice(0, -3), word.slice(0, -2), word.slice(0, -4)))) return `${base} AH0 S T`;
  return undefined;
}

/** Lower case, straight apostrophes, no accents: the form the dictionary and corrections are keyed by. */
export function normalizeEnglishWord(word: string): string {
  return word
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’ʼ]/g, "'")
    .toLowerCase();
}

export function englishWordToHangul(word: string, lookup: EnglishLookup, overrides?: ReadonlyMap<string, string>): EnglishWord {
  const key = normalizeEnglishWord(word);
  const unchanged: EnglishWord = { text: word, guessed: false, converted: false };
  if (!/[a-z]/.test(key)) return unchanged;

  const corrected = overrides?.get(key);
  if (corrected !== undefined) return { text: corrected, guessed: false, converted: true };
  const usual = ENGLISH_EXCEPTIONS[key];
  if (usual !== undefined) return { text: usual, guessed: false, converted: true };

  // Words read letter by letter (USA, DJ, BTS): each letter keeps its own name (유에스에이, not 유에세이).
  const letters = Array.from(key.replace(/[^a-z]/g, ''));
  const known = lookup(key);
  const short = letters.length >= 2 && letters.length <= 5 && letters.length === key.length;
  const spelledOut = (): EnglishWord => ({ text: letters.map((letter) => LETTER_NAMES[letter]![1]).join(''), guessed: false, converted: true });
  if (short && known && known.replace(/\d/g, '') === letters.map((letter) => LETTER_NAMES[letter]![0]).join(' ')) return spelledOut();
  const capitals = word === word.toUpperCase();
  if (short && capitals && letters.length <= 4 && !/[aeiouy]/.test(key) && !INTERJECTION.test(key)) return spelledOut();

  const phones = known ?? derive(key, lookup);
  if (phones) {
    const text = arpabetToHangul(phones, key);
    if (text) return { text, guessed: false, converted: true };
  }
  // NYC, LOL: capitals that are no known word
  if (short && capitals && letters.length <= 4 && !INTERJECTION.test(key)) return spelledOut();

  const guess = guessEnglishPhonemes(key);
  const text = guess ? arpabetToHangul(guess, key) : '';
  return text ? { text, guessed: true, converted: true } : unchanged;
}
