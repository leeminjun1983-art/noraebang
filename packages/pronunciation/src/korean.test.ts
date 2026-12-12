import { describe, expect, it } from 'vitest';
import { koreanToKatakana } from './korean-katakana';
import { koreanToLatin } from './korean-latin';

/** [written, romanisation, katakana] — the pronunciation, not the spelling, is transcribed. */
const WORDS: ReadonlyArray<[string, string, string]> = [
  // liaison: the final consonant moves to the next syllable
  ['밥을', 'babeul', 'パブル'],
  ['한국어', 'hangugeo', 'ハングゴ'],
  ['있어', 'isseo', 'イッソ'],
  ['읽어', 'ilgeo', 'イルゴ'],
  ['앉아', 'anja', 'アンジャ'],
  ['값이', 'gapsi', 'カプシ'],
  // ㅎ: silent between vowels, merges with the next consonant
  ['좋아', 'joa', 'チョア'],
  ['많이', 'mani', 'マニ'],
  ['싫어', 'sireo', 'シロ'],
  ['않다', 'anta', 'アンタ'],
  ['많고', 'manko', 'マンコ'],
  ['축하', 'chuka', 'チュカ'],
  ['못하다', 'motada', 'モタダ'],
  // palatalisation
  ['같이', 'gachi', 'カチ'],
  ['해돋이', 'haedoji', 'ヘドジ'],
  ['닫히다', 'dachida', 'タチダ'],
  // nasalisation and liquids
  ['국물', 'gungmul', 'クンムル'],
  ['백마', 'baengma', 'ペンマ'],
  ['감사합니다', 'gamsahamnida', 'カムサハムニダ'],
  ['독립', 'dongnip', 'トンニプ'],
  ['종로', 'jongno', 'チョンノ'],
  ['왕십리', 'wangsimni', 'ワンシムニ'],
  ['신라', 'silla', 'シルラ'],
  ['설날', 'seollal', 'ソルラル'],
  // final sounds
  ['꽃', 'kkot', 'コッ'],
  ['부엌', 'bueok', 'プオク'],
  ['꽃이', 'kkochi', 'コチ'],
  ['없어', 'eopseo', 'オプソ'],
  ['닭고기', 'dakgogi', 'タッコギ'],
  ['읽고', 'ilgo', 'イルコ'],
  // common words whose sound no rule predicts
  ['맛없다', 'madeopda', 'マドプタ'],
  ['꽃잎', 'kkonnip', 'コンニプ'],
  ['못잊어', 'modijeo', 'モディジョ'],
  // everyday words
  ['안녕하세요', 'annyeonghaseyo', 'アンニョンハセヨ'],
  ['사랑해', 'saranghae', 'サランヘ'],
  ['학교', 'hakgyo', 'ハッキョ'],
  ['떡볶이', 'tteokbokki', 'トクポッキ'],
  ['오빠', 'oppa', 'オッパ'],
  ['김치', 'gimchi', 'キムチ'],
  ['비빔밥', 'bibimbap', 'ピビムバプ'],
  ['한국', 'hanguk', 'ハングク'],
  ['행복', 'haengbok', 'ヘンボク'],
];

describe('Korean → Latin letters [F-M06-03]', () => {
  it.each(WORDS)('%s → %s', (written, latin) => {
    expect(koreanToLatin(written)).toBe(latin);
  });

  it('romanises whole lines and keeps everything that is not Hangul', () => {
    expect(koreanToLatin('아리랑 아리랑 아라리요')).toBe('arirang arirang arariyo');
    expect(koreanToLatin('나를 버리고 가시는 님은')).toBe('nareul beorigo gasineun nimeun');
    expect(koreanToLatin('십리도 못가서 발병난다')).toBe('simnido motgaseo balbyeongnanda');
    expect(koreanToLatin('Hello 안녕! 123')).toBe('Hello annyeong! 123');
  });

  it('follows the sound, not the letters', () => {
    // Letter by letter these would be "gati", "gukmul" and "sinra".
    expect(koreanToLatin('같이')).not.toBe('gati');
    expect(koreanToLatin('국물')).not.toBe('gukmul');
    expect(koreanToLatin('신라')).not.toBe('sinra');
  });
});

describe('Korean → katakana [F-M06-04]', () => {
  it.each(WORDS)('%s → (%s) → %s', (written, _latin, katakana) => {
    expect(koreanToKatakana(written)).toBe(katakana);
  });

  it('writes whole lines and keeps everything that is not Hangul', () => {
    expect(koreanToKatakana('아리랑 아리랑 아라리요')).toBe('アリラン アリラン アラリヨ');
    expect(koreanToKatakana('나를 버리고 가시는 님은')).toBe('ナルル ポリゴ カシヌン ニムン');
    expect(koreanToKatakana('사랑해요 Baby')).toBe('サランヘヨ Baby');
  });

  it('plain consonants are voiceless at the start of a word and voiced inside it', () => {
    expect(koreanToKatakana('가')).toBe('カ');
    expect(koreanToKatakana('아가')).toBe('アガ');
    expect(koreanToKatakana('바다')).toBe('パダ');
  });
});
