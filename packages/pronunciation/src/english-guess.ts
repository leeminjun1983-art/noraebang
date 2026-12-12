/**
 * A rough guess at the pronunciation of an English word that is not in the dictionary (new slang,
 * names, made-up words). Letter patterns only — results are marked as guessed wherever they are shown.
 */
const PATTERNS: ReadonlyArray<[RegExp, string]> = [
  // endings
  [/^tion/, 'SH AH N'], [/^sion/, 'ZH AH N'], [/^ture/, 'CH ER'], [/^ous$/, 'AH S'],
  // consonant groups
  [/^tch/, 'CH'], [/^dge/, 'JH'], [/^sch/, 'S K'], [/^sh/, 'SH'], [/^ch/, 'CH'], [/^th/, 'TH'], [/^ph/, 'F'], [/^wh/, 'W'],
  [/^ck/, 'K'], [/^ng/, 'NG'], [/^qu/, 'K W'], [/^gh/, ''], [/^x/, 'K S'],
  // vowels followed by r
  [/^air/, 'EH R'], [/^ear/, 'IH R'], [/^eer/, 'IH R'], [/^oor/, 'UH R'], [/^ore/, 'AO R'], [/^our/, 'AW R'],
  [/^ar/, 'AA R'], [/^or/, 'AO R'], [/^er/, 'ER'], [/^ir/, 'ER'], [/^ur/, 'ER'],
  // vowel groups
  [/^eigh/, 'EY'], [/^igh/, 'AY'], [/^ough/, 'OW'], [/^augh/, 'AO'],
  [/^ee/, 'IY'], [/^ea/, 'IY'], [/^oo/, 'UW'], [/^ou/, 'AW'], [/^ow/, 'OW'], [/^oa/, 'OW'], [/^ai/, 'EY'], [/^ay/, 'EY'],
  [/^ei/, 'EY'], [/^ey/, 'EY'], [/^ie/, 'IY'], [/^oi/, 'OY'], [/^oy/, 'OY'], [/^au/, 'AO'], [/^aw/, 'AO'], [/^ew/, 'UW'],
  [/^ue/, 'UW'], [/^ui/, 'UW'],
];
const SHORT: Record<string, string> = { a: 'AE', e: 'EH', i: 'IH', o: 'AA', u: 'AH', y: 'IH' };
const LONG: Record<string, string> = { a: 'EY', e: 'IY', i: 'AY', o: 'OW', u: 'UW', y: 'AY' };
const FINAL_VOWEL: Record<string, string> = { a: 'AH', e: '', i: 'IY', o: 'OW', u: 'UW', y: 'IY' };
const CONSONANTS: Record<string, string> = {
  b: 'B', c: 'K', d: 'D', f: 'F', g: 'G', h: 'HH', j: 'JH', k: 'K', l: 'L', m: 'M', n: 'N', p: 'P', q: 'K', r: 'R', s: 'S',
  t: 'T', v: 'V', w: 'W', z: 'Z',
};
const VOWEL_SOUND = /\b(AA|AE|AH|AO|AW|AY|EH|ER|EY|IH|IY|OW|OY|UH|UW)\b/;
const isVowelLetter = (char: string | undefined): boolean => char !== undefined && 'aeiouy'.includes(char);

/** @returns ARPAbet phonemes without stress marks, or '' when the word has no vowel sound */
export function guessEnglishPhonemes(word: string): string {
  const letters = word.toLowerCase().replace(/[^a-z]/g, '');
  const phones: string[] = [];
  let hasVowel = false;
  for (let at = 0; at < letters.length; ) {
    const rest = letters.slice(at);
    const char = letters[at]!;
    const next = letters[at + 1];
    const afterNext = letters[at + 2];

    if (at === 0 && /^(kn|gn|wr)/.test(rest)) {
      at += 1;
      continue;
    }
    if (char === 'y' && isVowelLetter(next) && (at === 0 || isVowelLetter(letters[at - 1]))) {
      phones.push('Y');
      at += 1;
      continue;
    }
    const pattern = PATTERNS.find(([expression]) => expression.test(rest));
    if (pattern) {
      const [expression, sounds] = pattern;
      if (sounds) phones.push(sounds);
      if (VOWEL_SOUND.test(sounds)) hasVowel = true;
      at += (rest.match(expression)?.[0] ?? char).length;
      continue;
    }
    if (isVowelLetter(char)) {
      const isLast = at === letters.length - 1;
      let sound: string;
      if (isLast) {
        // "me", "go", "sky": a lone final vowel is long; the e of "love" is silent.
        sound = hasVowel ? (FINAL_VOWEL[char] ?? '') : (LONG[char] ?? '');
      } else if (!isVowelLetter(next) && afterNext === 'e' && at + 3 === letters.length) {
        // vowel + one consonant + final e: "time", "home"
        sound = LONG[char] ?? '';
      } else {
        sound = SHORT[char] ?? '';
      }
      if (sound) {
        phones.push(sound);
        hasVowel = true;
      }
      at += 1;
      continue;
    }
    if (char === next) {
      // doubled consonant letters are one sound
      at += 1;
      continue;
    }
    if (char === 'c' && next !== undefined && 'eiy'.includes(next)) phones.push('S');
    else if (char === 'g' && next !== undefined && 'eiy'.includes(next) && at > 0) phones.push('JH');
    else if (char === 'n' && next === 'k') phones.push('NG');
    else if (char === 's' && at === letters.length - 1 && at > 0 && !'ptkf'.includes(letters[at - 1]!)) phones.push('Z');
    else if (char === 'b' && at === letters.length - 1 && letters[at - 1] === 'm') {
      // "climb": silent b
    } else if (CONSONANTS[char]) phones.push(CONSONANTS[char]);
    at += 1;
  }
  return hasVowel ? phones.join(' ') : '';
}
