import { composeSyllable } from './hangul';

/**
 * Japanese kana → Latin letters (Hepburn) and kana → Hangul. Both work on the reading of a text,
 * so kanji must be turned into kana first (see japanese.ts).
 *
 * Conventions chosen for singing along, where every mora gets its own note:
 *  - romaji keeps long vowels as they are written in kana (とうきょう → toukyou, ラーメン → raamen);
 *  - Hangul follows the sound: か is 카 (not 가) everywhere, ん becomes ㄴ / ㅁ / ㅇ depending on
 *    the next sound, っ becomes a ㅅ final, and the long-vowel mark repeats the vowel (ラーメン → 라아멘).
 */

const HIRAGANA_START = 0x3041;
const HIRAGANA_END = 0x3096;

/** Hiragana → katakana; everything else is unchanged. */
export function toKatakana(text: string): string {
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    out += code >= HIRAGANA_START && code <= HIRAGANA_END ? String.fromCodePoint(code + 0x60) : char;
  }
  return out;
}

export function isKana(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return (code >= 0x3041 && code <= 0x3096) || (code >= 0x30a1 && code <= 0x30fa) || code === 0x30fc;
}

interface Mora {
  /** Hepburn consonant part ('' for a bare vowel), e.g. 'k', 'sh', 'ch', 'ts'. */
  c: string;
  /** Hepburn vowel part: a i u e o, or with a glide: ya yu yo. */
  v: string;
  /** Hangul initial and vowel. */
  hi: string;
  hv: string;
}

const m = (c: string, v: string, hi: string, hv: string): Mora => ({ c, v, hi, hv });

/** Single kana. */
const BASE: Record<string, Mora> = {
  ア: m('', 'a', 'ㅇ', 'ㅏ'), イ: m('', 'i', 'ㅇ', 'ㅣ'), ウ: m('', 'u', 'ㅇ', 'ㅜ'), エ: m('', 'e', 'ㅇ', 'ㅔ'), オ: m('', 'o', 'ㅇ', 'ㅗ'),
  カ: m('k', 'a', 'ㅋ', 'ㅏ'), キ: m('k', 'i', 'ㅋ', 'ㅣ'), ク: m('k', 'u', 'ㅋ', 'ㅜ'), ケ: m('k', 'e', 'ㅋ', 'ㅔ'), コ: m('k', 'o', 'ㅋ', 'ㅗ'),
  ガ: m('g', 'a', 'ㄱ', 'ㅏ'), ギ: m('g', 'i', 'ㄱ', 'ㅣ'), グ: m('g', 'u', 'ㄱ', 'ㅜ'), ゲ: m('g', 'e', 'ㄱ', 'ㅔ'), ゴ: m('g', 'o', 'ㄱ', 'ㅗ'),
  サ: m('s', 'a', 'ㅅ', 'ㅏ'), シ: m('sh', 'i', 'ㅅ', 'ㅣ'), ス: m('s', 'u', 'ㅅ', 'ㅡ'), セ: m('s', 'e', 'ㅅ', 'ㅔ'), ソ: m('s', 'o', 'ㅅ', 'ㅗ'),
  ザ: m('z', 'a', 'ㅈ', 'ㅏ'), ジ: m('j', 'i', 'ㅈ', 'ㅣ'), ズ: m('z', 'u', 'ㅈ', 'ㅡ'), ゼ: m('z', 'e', 'ㅈ', 'ㅔ'), ゾ: m('z', 'o', 'ㅈ', 'ㅗ'),
  タ: m('t', 'a', 'ㅌ', 'ㅏ'), チ: m('ch', 'i', 'ㅊ', 'ㅣ'), ツ: m('ts', 'u', 'ㅊ', 'ㅡ'), テ: m('t', 'e', 'ㅌ', 'ㅔ'), ト: m('t', 'o', 'ㅌ', 'ㅗ'),
  ダ: m('d', 'a', 'ㄷ', 'ㅏ'), ヂ: m('j', 'i', 'ㅈ', 'ㅣ'), ヅ: m('z', 'u', 'ㅈ', 'ㅡ'), デ: m('d', 'e', 'ㄷ', 'ㅔ'), ド: m('d', 'o', 'ㄷ', 'ㅗ'),
  ナ: m('n', 'a', 'ㄴ', 'ㅏ'), ニ: m('n', 'i', 'ㄴ', 'ㅣ'), ヌ: m('n', 'u', 'ㄴ', 'ㅜ'), ネ: m('n', 'e', 'ㄴ', 'ㅔ'), ノ: m('n', 'o', 'ㄴ', 'ㅗ'),
  ハ: m('h', 'a', 'ㅎ', 'ㅏ'), ヒ: m('h', 'i', 'ㅎ', 'ㅣ'), フ: m('f', 'u', 'ㅎ', 'ㅜ'), ヘ: m('h', 'e', 'ㅎ', 'ㅔ'), ホ: m('h', 'o', 'ㅎ', 'ㅗ'),
  バ: m('b', 'a', 'ㅂ', 'ㅏ'), ビ: m('b', 'i', 'ㅂ', 'ㅣ'), ブ: m('b', 'u', 'ㅂ', 'ㅜ'), ベ: m('b', 'e', 'ㅂ', 'ㅔ'), ボ: m('b', 'o', 'ㅂ', 'ㅗ'),
  パ: m('p', 'a', 'ㅍ', 'ㅏ'), ピ: m('p', 'i', 'ㅍ', 'ㅣ'), プ: m('p', 'u', 'ㅍ', 'ㅜ'), ペ: m('p', 'e', 'ㅍ', 'ㅔ'), ポ: m('p', 'o', 'ㅍ', 'ㅗ'),
  マ: m('m', 'a', 'ㅁ', 'ㅏ'), ミ: m('m', 'i', 'ㅁ', 'ㅣ'), ム: m('m', 'u', 'ㅁ', 'ㅜ'), メ: m('m', 'e', 'ㅁ', 'ㅔ'), モ: m('m', 'o', 'ㅁ', 'ㅗ'),
  ヤ: m('', 'ya', 'ㅇ', 'ㅑ'), ユ: m('', 'yu', 'ㅇ', 'ㅠ'), ヨ: m('', 'yo', 'ㅇ', 'ㅛ'),
  ラ: m('r', 'a', 'ㄹ', 'ㅏ'), リ: m('r', 'i', 'ㄹ', 'ㅣ'), ル: m('r', 'u', 'ㄹ', 'ㅜ'), レ: m('r', 'e', 'ㄹ', 'ㅔ'), ロ: m('r', 'o', 'ㄹ', 'ㅗ'),
  ワ: m('w', 'a', 'ㅇ', 'ㅘ'), ヰ: m('', 'i', 'ㅇ', 'ㅣ'), ヱ: m('', 'e', 'ㅇ', 'ㅔ'), ヲ: m('', 'o', 'ㅇ', 'ㅗ'),
  ヴ: m('v', 'u', 'ㅂ', 'ㅜ'),
};

/** Kana followed by a small kana. */
const COMBINED: Record<string, Mora> = {
  キャ: m('ky', 'a', 'ㅋ', 'ㅑ'), キュ: m('ky', 'u', 'ㅋ', 'ㅠ'), キョ: m('ky', 'o', 'ㅋ', 'ㅛ'),
  ギャ: m('gy', 'a', 'ㄱ', 'ㅑ'), ギュ: m('gy', 'u', 'ㄱ', 'ㅠ'), ギョ: m('gy', 'o', 'ㄱ', 'ㅛ'),
  シャ: m('sh', 'a', 'ㅅ', 'ㅑ'), シュ: m('sh', 'u', 'ㅅ', 'ㅠ'), ショ: m('sh', 'o', 'ㅅ', 'ㅛ'), シェ: m('sh', 'e', 'ㅅ', 'ㅖ'),
  ジャ: m('j', 'a', 'ㅈ', 'ㅏ'), ジュ: m('j', 'u', 'ㅈ', 'ㅜ'), ジョ: m('j', 'o', 'ㅈ', 'ㅗ'), ジェ: m('j', 'e', 'ㅈ', 'ㅔ'),
  ヂャ: m('j', 'a', 'ㅈ', 'ㅏ'), ヂュ: m('j', 'u', 'ㅈ', 'ㅜ'), ヂョ: m('j', 'o', 'ㅈ', 'ㅗ'),
  チャ: m('ch', 'a', 'ㅊ', 'ㅏ'), チュ: m('ch', 'u', 'ㅊ', 'ㅜ'), チョ: m('ch', 'o', 'ㅊ', 'ㅗ'), チェ: m('ch', 'e', 'ㅊ', 'ㅔ'),
  ニャ: m('ny', 'a', 'ㄴ', 'ㅑ'), ニュ: m('ny', 'u', 'ㄴ', 'ㅠ'), ニョ: m('ny', 'o', 'ㄴ', 'ㅛ'),
  ヒャ: m('hy', 'a', 'ㅎ', 'ㅑ'), ヒュ: m('hy', 'u', 'ㅎ', 'ㅠ'), ヒョ: m('hy', 'o', 'ㅎ', 'ㅛ'),
  ビャ: m('by', 'a', 'ㅂ', 'ㅑ'), ビュ: m('by', 'u', 'ㅂ', 'ㅠ'), ビョ: m('by', 'o', 'ㅂ', 'ㅛ'),
  ピャ: m('py', 'a', 'ㅍ', 'ㅑ'), ピュ: m('py', 'u', 'ㅍ', 'ㅠ'), ピョ: m('py', 'o', 'ㅍ', 'ㅛ'),
  ミャ: m('my', 'a', 'ㅁ', 'ㅑ'), ミュ: m('my', 'u', 'ㅁ', 'ㅠ'), ミョ: m('my', 'o', 'ㅁ', 'ㅛ'),
  リャ: m('ry', 'a', 'ㄹ', 'ㅑ'), リュ: m('ry', 'u', 'ㄹ', 'ㅠ'), リョ: m('ry', 'o', 'ㄹ', 'ㅛ'),
  // Sounds used for foreign words.
  ファ: m('f', 'a', 'ㅍ', 'ㅏ'), フィ: m('f', 'i', 'ㅍ', 'ㅣ'), フェ: m('f', 'e', 'ㅍ', 'ㅔ'), フォ: m('f', 'o', 'ㅍ', 'ㅗ'), フュ: m('fy', 'u', 'ㅍ', 'ㅠ'),
  ティ: m('t', 'i', 'ㅌ', 'ㅣ'), ディ: m('d', 'i', 'ㄷ', 'ㅣ'), トゥ: m('t', 'u', 'ㅌ', 'ㅜ'), ドゥ: m('d', 'u', 'ㄷ', 'ㅜ'),
  テュ: m('ty', 'u', 'ㅌ', 'ㅠ'), デュ: m('dy', 'u', 'ㄷ', 'ㅠ'),
  ウィ: m('w', 'i', 'ㅇ', 'ㅟ'), ウェ: m('w', 'e', 'ㅇ', 'ㅞ'), ウォ: m('w', 'o', 'ㅇ', 'ㅝ'),
  ヴァ: m('v', 'a', 'ㅂ', 'ㅏ'), ヴィ: m('v', 'i', 'ㅂ', 'ㅣ'), ヴェ: m('v', 'e', 'ㅂ', 'ㅔ'), ヴォ: m('v', 'o', 'ㅂ', 'ㅗ'),
  ツァ: m('ts', 'a', 'ㅊ', 'ㅏ'), ツィ: m('ts', 'i', 'ㅊ', 'ㅣ'), ツェ: m('ts', 'e', 'ㅊ', 'ㅔ'), ツォ: m('ts', 'o', 'ㅊ', 'ㅗ'),
  イェ: m('y', 'e', 'ㅇ', 'ㅖ'), クァ: m('kw', 'a', 'ㅋ', 'ㅘ'), クィ: m('kw', 'i', 'ㅋ', 'ㅟ'), クェ: m('kw', 'e', 'ㅋ', 'ㅞ'), クォ: m('kw', 'o', 'ㅋ', 'ㅝ'),
  グァ: m('gw', 'a', 'ㄱ', 'ㅘ'),
};

const SMALL_AS_FULL: Record<string, string> = { ァ: 'ア', ィ: 'イ', ゥ: 'ウ', ェ: 'エ', ォ: 'オ', ャ: 'ヤ', ュ: 'ユ', ョ: 'ヨ', ヮ: 'ワ', ヵ: 'カ', ヶ: 'ケ' };

type Unit = { kind: 'mora'; mora: Mora } | { kind: 'n' } | { kind: 'stop' } | { kind: 'long' } | { kind: 'other'; text: string };

/** Split katakana into sound units. Unknown characters are passed through. */
function parse(katakana: string): Unit[] {
  const chars = Array.from(katakana);
  const units: Unit[] = [];
  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i]!;
    const pair = char + (chars[i + 1] ?? '');
    if (COMBINED[pair]) {
      units.push({ kind: 'mora', mora: COMBINED[pair]! });
      i += 1;
    } else if (BASE[char]) {
      units.push({ kind: 'mora', mora: BASE[char]! });
    } else if (char === 'ン') {
      units.push({ kind: 'n' });
    } else if (char === 'ッ') {
      units.push({ kind: 'stop' });
    } else if (char === 'ー') {
      units.push({ kind: 'long' });
    } else if (SMALL_AS_FULL[char] && BASE[SMALL_AS_FULL[char]!]) {
      // A small kana in a combination this table does not know: read it as its full-size kana.
      units.push({ kind: 'mora', mora: BASE[SMALL_AS_FULL[char]!]! });
    } else {
      units.push({ kind: 'other', text: char });
    }
  }
  return units;
}

const lastVowel = (romaji: string): string => romaji.match(/[aiueo](?!.*[aiueo])/)?.[0] ?? '';

/** Katakana or hiragana → Hepburn romaji. */
export function kanaToRomaji(kana: string): string {
  const units = parse(toKatakana(kana));
  let out = '';
  units.forEach((unit, index) => {
    const next = units[index + 1];
    switch (unit.kind) {
      case 'mora':
        out += unit.mora.c + unit.mora.v;
        break;
      case 'n':
        // An apostrophe keeps "n" apart from a following vowel or y: こんや → kon'ya.
        out += next?.kind === 'mora' && (next.mora.c === '' || next.mora.c === 'y') ? "n'" : 'n';
        break;
      case 'stop': {
        // っ doubles the next consonant; "tch" before ch.
        if (next?.kind !== 'mora' || next.mora.c === '') break;
        out += next.mora.c.startsWith('ch') ? 't' : next.mora.c[0];
        break;
      }
      case 'long':
        out += lastVowel(out);
        break;
      default:
        out += unit.text;
    }
  });
  return out;
}

/** The vowel that is held when a mora is lengthened: 쿄 → 오, 슈 → 우. */
const HELD_VOWEL: Record<string, string> = {
  ㅏ: 'ㅏ', ㅑ: 'ㅏ', ㅘ: 'ㅏ', ㅣ: 'ㅣ', ㅟ: 'ㅣ', ㅜ: 'ㅜ', ㅠ: 'ㅜ', ㅡ: 'ㅡ', ㅔ: 'ㅔ', ㅖ: 'ㅔ', ㅞ: 'ㅔ', ㅗ: 'ㅗ', ㅛ: 'ㅗ', ㅝ: 'ㅓ',
};
const LIP_SOUNDS = new Set(['ㅁ', 'ㅂ', 'ㅍ']);
const BACK_SOUNDS = new Set(['ㅋ', 'ㄱ']);

/** Katakana or hiragana → Hangul. */
export function kanaToHangul(kana: string): string {
  const units = parse(toKatakana(kana));
  // Each entry is one Hangul syllable under construction, or text that is passed through.
  const out: Array<{ initial: string; medial: string; final: string } | string> = [];
  const lastSyllable = () => {
    const last = out[out.length - 1];
    return typeof last === 'object' ? last : null;
  };
  units.forEach((unit, index) => {
    const next = units[index + 1];
    const previous = lastSyllable();
    switch (unit.kind) {
      case 'mora':
        out.push({ initial: unit.mora.hi, medial: unit.mora.hv, final: '' });
        break;
      case 'n': {
        const following = next?.kind === 'mora' ? next.mora.hi : '';
        const final = LIP_SOUNDS.has(following) ? 'ㅁ' : BACK_SOUNDS.has(following) ? 'ㅇ' : 'ㄴ';
        if (previous && previous.final === '') previous.final = final;
        else out.push({ initial: 'ㅇ', medial: 'ㅡ', final: 'ㅇ' });
        break;
      }
      case 'stop':
        if (previous && previous.final === '') previous.final = 'ㅅ';
        break;
      case 'long':
        if (previous) out.push({ initial: 'ㅇ', medial: HELD_VOWEL[previous.medial] ?? previous.medial, final: '' });
        break;
      default:
        out.push(unit.text);
    }
  });
  return out.map((entry) => (typeof entry === 'string' ? entry : composeSyllable(entry.initial, entry.medial, entry.final))).join('');
}
