import { splitHangulRuns } from './korean-latin';
import { pronounceKorean, type Sound } from './korean-phonology';

/**
 * Korean → katakana, written from the pronunciation the way Korean words are usually
 * transcribed in Japanese: plain ㄱ ㄷ ㅂ ㅈ are voiceless at the start of a word and voiced
 * between voiced sounds (한국 → ハングク), final consonants become ク / プ / ッ / ル / ム / ン.
 *
 * Japanese has fewer sounds than Korean, so the result is an approximation by nature:
 * ㅓ and ㅗ both become オ, ㅡ and ㅜ both become ウ, ㄴ and ㅇ finals both become ン.
 */

/** Kana rows: the five plain vowels a i u e o for each consonant. */
const ROWS: Record<string, [string, string, string, string, string]> = {
  '': ['ア', 'イ', 'ウ', 'エ', 'オ'],
  k: ['カ', 'キ', 'ク', 'ケ', 'コ'],
  g: ['ガ', 'ギ', 'グ', 'ゲ', 'ゴ'],
  s: ['サ', 'シ', 'ス', 'セ', 'ソ'],
  t: ['タ', 'ティ', 'トゥ', 'テ', 'ト'],
  d: ['ダ', 'ディ', 'ドゥ', 'デ', 'ド'],
  n: ['ナ', 'ニ', 'ヌ', 'ネ', 'ノ'],
  h: ['ハ', 'ヒ', 'フ', 'ヘ', 'ホ'],
  p: ['パ', 'ピ', 'プ', 'ペ', 'ポ'],
  b: ['バ', 'ビ', 'ブ', 'ベ', 'ボ'],
  m: ['マ', 'ミ', 'ム', 'メ', 'モ'],
  r: ['ラ', 'リ', 'ル', 'レ', 'ロ'],
  ch: ['チャ', 'チ', 'チュ', 'チェ', 'チョ'],
  j: ['ジャ', 'ジ', 'ジュ', 'ジェ', 'ジョ'],
};

/** Vowel = optional glide (y / w) + one of the five kana vowels (index into a row). */
const VOWELS: Record<string, { glide: '' | 'y' | 'w'; v: 0 | 1 | 2 | 3 | 4 }> = {
  ㅏ: { glide: '', v: 0 }, ㅓ: { glide: '', v: 4 }, ㅗ: { glide: '', v: 4 }, ㅜ: { glide: '', v: 2 }, ㅡ: { glide: '', v: 2 },
  ㅣ: { glide: '', v: 1 }, ㅐ: { glide: '', v: 3 }, ㅔ: { glide: '', v: 3 },
  ㅑ: { glide: 'y', v: 0 }, ㅕ: { glide: 'y', v: 4 }, ㅛ: { glide: 'y', v: 4 }, ㅠ: { glide: 'y', v: 2 }, ㅒ: { glide: 'y', v: 3 }, ㅖ: { glide: 'y', v: 3 },
  ㅘ: { glide: 'w', v: 0 }, ㅝ: { glide: 'w', v: 4 }, ㅙ: { glide: 'w', v: 3 }, ㅚ: { glide: 'w', v: 3 }, ㅞ: { glide: 'w', v: 3 }, ㅟ: { glide: 'w', v: 1 }, ㅢ: { glide: 'w', v: 1 },
};

const SMALL_Y = ['ャ', '', 'ュ', 'ェ', 'ョ'];
const SMALL_VOWEL = ['ァ', 'ィ', 'ゥ', 'ェ', 'ォ'];
const Y_ALONE = ['ヤ', 'イ', 'ユ', 'イェ', 'ヨ'];
const W_ALONE = ['ワ', 'ウィ', 'ウ', 'ウェ', 'ウォ'];

/** Consonants whose kana already contain the palatal sound: 자 = ジャ, so 쟈 is written the same. */
const PALATAL_ROWS = new Set(['ch', 'j']);

function kana(row: string, medial: string): string {
  const vowel = VOWELS[medial];
  const cells = ROWS[row];
  if (!vowel || !cells) return '';
  if (vowel.glide === '') return cells[vowel.v];
  if (vowel.glide === 'y') {
    if (row === '') return Y_ALONE[vowel.v]!;
    if (PALATAL_ROWS.has(row)) return cells[vowel.v];
    if (row === 's') return ['シャ', 'シ', 'シュ', 'シェ', 'ショ'][vowel.v]!;
    // キャ, ニュ, ミョ …: the i-column kana and a small ya / yu / ye / yo.
    return cells[1] + SMALL_Y[vowel.v]!;
  }
  // w-glides: ワ ウィ ウェ ウォ on their own, otherwise the u-column kana and a small vowel.
  if (row === '') return W_ALONE[vowel.v]!;
  if (row === 'h') return ['ファ', 'フィ', 'フ', 'フェ', 'フォ'][vowel.v]!;
  if (row === 's' && vowel.v === 1) return 'シュィ';
  return cells[2] + SMALL_VOWEL[vowel.v]!;
}

const VOICED_ROW: Record<string, string> = { ㄱ: 'g', ㄷ: 'd', ㅂ: 'b', ㅈ: 'j' };
const PLAIN_ROW: Record<string, string> = {
  ㄱ: 'k', ㄲ: 'k', ㅋ: 'k', ㄴ: 'n', ㄷ: 't', ㄸ: 't', ㅌ: 't', ㄹ: 'r', ㅁ: 'm', ㅂ: 'p', ㅃ: 'p', ㅍ: 'p',
  ㅅ: 's', ㅆ: 's', ㅇ: '', ㅈ: 'ch', ㅉ: 'ch', ㅊ: 'ch', ㅎ: 'h',
};
const TENSE = new Set(['ㄲ', 'ㄸ', 'ㅃ', 'ㅆ', 'ㅉ']);
const SONORANT_FINALS = new Set(['ㄴ', 'ㅁ', 'ㅇ', 'ㄹ']);
/** Initials in front of which a ㄱ / ㅂ final is heard only as a pause (ッ). */
const K_LIKE = new Set(['ㄱ', 'ㄲ', 'ㅋ']);
const P_LIKE = new Set(['ㅂ', 'ㅃ', 'ㅍ']);

export function katakanaFromSounds(sounds: readonly Sound[]): string {
  let out = '';
  sounds.forEach((sound, index) => {
    const previous = sounds[index - 1];
    const next = sounds[index + 1];
    // Voiced only between voiced sounds: after a vowel or after ㄴ ㅁ ㅇ ㄹ, and never when tense.
    const afterVoiced = previous !== undefined && (previous.final === '' || SONORANT_FINALS.has(previous.final));
    const voiced = afterVoiced && !sound.tensed && sound.initial in VOICED_ROW;
    const row = voiced ? VOICED_ROW[sound.initial]! : (PLAIN_ROW[sound.initial] ?? '');
    // A tense consonant after a vowel is written with a small ッ in front: 오빠 → オッパ.
    if (TENSE.has(sound.initial) && previous !== undefined && previous.final === '') out += 'ッ';
    // ㅢ after a consonant is pronounced [ㅣ]: 희망 → [히망].
    out += kana(row, sound.medial === 'ㅢ' && sound.initial !== 'ㅇ' ? 'ㅣ' : sound.medial);

    switch (sound.final) {
      case 'ㄴ':
      case 'ㅇ':
        out += 'ン';
        break;
      case 'ㅁ':
        out += 'ム';
        break;
      case 'ㄹ':
        out += 'ル';
        break;
      case 'ㄱ':
        out += next && K_LIKE.has(next.initial) ? 'ッ' : 'ク';
        break;
      case 'ㅂ':
        out += next && P_LIKE.has(next.initial) ? 'ッ' : 'プ';
        break;
      case 'ㄷ':
        out += 'ッ';
        break;
      default:
        break;
    }
  });
  return out;
}

/** Korean text → katakana. Everything that is not Hangul is kept as it is. */
export function koreanToKatakana(text: string): string {
  return splitHangulRuns(text)
    .map((run) => (run.hangul ? katakanaFromSounds(pronounceKorean(run.text)) : run.text))
    .join('');
}
