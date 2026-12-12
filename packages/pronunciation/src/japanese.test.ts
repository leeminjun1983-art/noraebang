import { describe, expect, it } from 'vitest';
import { japaneseToHangul, japaneseToRomaji, unreadJapanese, type JapaneseToken, type JapaneseTokenizer } from './japanese';
import { kanaToHangul, kanaToRomaji } from './japanese-kana';

/** [kana, romaji, Hangul] */
const KANA: ReadonlyArray<[string, string, string]> = [
  ['さくら', 'sakura', '사쿠라'],
  ['やよい', 'yayoi', '야요이'],
  ['ふるさと', 'furusato', '후루사토'],
  // long vowels are kept as written, so that every beat of the melody has its syllable
  ['とうきょう', 'toukyou', '토우쿄우'],
  ['トーキョー', 'tookyoo', '토오쿄오'],
  ['ラーメン', 'raamen', '라아멘'],
  // small っ doubles the next consonant
  ['きっと', 'kitto', '킷토'],
  ['ずっと', 'zutto', '즛토'],
  ['まっちゃ', 'matcha', '맛차'],
  ['がっこう', 'gakkou', '갓코우'],
  // ん takes the place of articulation of the next sound in Hangul
  ['さんぽ', 'sanpo', '삼포'],
  ['げんき', 'genki', '겡키'],
  ['おんな', 'onna', '온나'],
  ['こんや', "kon'ya", '콘야'],
  // contracted sounds and loanword kana
  ['にゃんこ', 'nyanko', '냥코'],
  ['ちゅうい', 'chuui', '추우이'],
  ['りょうり', 'ryouri', '료우리'],
  ['チェック', 'chekku', '쳇쿠'],
  ['ファイト', 'faito', '파이토'],
  ['ウィンク', 'winku', '윙쿠'],
  ['つづく', 'tsuzuku', '츠즈쿠'],
];

describe('kana → Latin letters and Hangul', () => {
  it.each(KANA)('%s → %s / %s', (kana, romaji, hangul) => {
    expect(kanaToRomaji(kana)).toBe(romaji);
    expect(kanaToHangul(kana)).toBe(hangul);
  });
});

const token = (surface_form: string, pos: string, reading?: string, pronunciation?: string, pos_detail_1 = '*'): JapaneseToken => ({
  surface_form, pos, pos_detail_1, reading, pronunciation: pronunciation ?? reading,
});

/** A stand-in for the dictionary: answers only the sentences of these tests, the way the real analyser splits them. */
const SENTENCES: Record<string, JapaneseToken[]> = {
  東京へ行きました: [
    token('東京', '名詞', 'トウキョウ', 'トーキョー', '固有名詞'),
    token('へ', '助詞', 'ヘ', 'エ', '格助詞'),
    token('行き', '動詞', 'イキ', 'イキ', '自立'),
    token('まし', '助動詞', 'マシ'),
    token('た', '助動詞', 'タ'),
  ],
  私は学生です: [token('私', '名詞', 'ワタシ'), token('は', '助詞', 'ハ', 'ワ', '係助詞'), token('学生', '名詞', 'ガクセイ', 'ガクセー'), token('です', '助動詞', 'デス')],
  歌を歌いながら: [token('歌', '名詞', 'ウタ'), token('を', '助詞', 'ヲ', 'オ', '格助詞'), token('歌い', '動詞', 'ウタイ', 'ウタイ', '自立'), token('ながら', '助詞', 'ナガラ', 'ナガラ', '接続助詞')],
  愛してる: [token('愛し', '動詞', 'アイシ', 'アイシ', '自立'), token('てる', '動詞', 'テル', 'テル', '非自立')],
  好きだった: [token('好き', '名詞', 'スキ', 'スキ', '形容動詞語幹'), token('だっ', '助動詞', 'ダッ'), token('た', '助動詞', 'タ')],
  お元気: [token('お', '接頭詞', 'オ'), token('元気', '名詞', 'ゲンキ')],
  忘れがたき故郷: [token('忘れ', '動詞', 'ワスレ', 'ワスレ', '自立'), token('がたき', '形容詞', 'ガタキ', 'ガタキ', '非自立'), token('故郷', '名詞', 'コキョウ', 'コキョー')],
  故郷の山: [token('故郷', '名詞', 'コキョウ', 'コキョー'), token('の', '助詞', 'ノ', 'ノ', '連体化'), token('山', '名詞', 'ヤマ')],
  鬱蒼の森: [token('鬱蒼', '名詞'), token('の', '助詞', 'ノ', 'ノ', '連体化'), token('森', '名詞', 'モリ')],
};
const tokenize: JapaneseTokenizer = (text) => {
  const tokens = SENTENCES[text];
  if (!tokens) throw new Error(`no test tokens for "${text}"`);
  return tokens;
};

describe('Japanese → Latin letters [F-M06-02]', () => {
  it('reads kanji through the dictionary and separates words', () => {
    expect(japaneseToRomaji('東京へ行きました', tokenize)).toBe('toukyou e ikimashita');
    expect(japaneseToRomaji('私は学生です', tokenize)).toBe('watashi wa gakusei desu');
  });

  it('reads the particles は / へ / を as wa / e / o', () => {
    expect(japaneseToRomaji('歌を歌いながら', tokenize)).toBe('uta o utainagara');
  });

  it('keeps verb endings and prefixes with their word', () => {
    expect(japaneseToRomaji('愛してる', tokenize)).toBe('aishiteru');
    expect(japaneseToRomaji('好きだった', tokenize)).toBe('suki datta');
    expect(japaneseToRomaji('お元気', tokenize)).toBe('ogenki');
    expect(japaneseToRomaji('忘れがたき故郷', tokenize)).toBe('wasuregataki kokyou');
  });
});

describe('Japanese → Hangul [F-M06-01]', () => {
  it('follows the pronunciation and joins particles to their word', () => {
    expect(japaneseToHangul('東京へ行きました', tokenize)).toBe('토오쿄오에 이키마시타');
    expect(japaneseToHangul('私は学生です', tokenize)).toBe('와타시와 가쿠세에데스');
    expect(japaneseToHangul('歌を歌いながら', tokenize)).toBe('우타오 우타이나가라');
    expect(japaneseToHangul('好きだった', tokenize)).toBe('스키닷타');
  });
});

describe('operator corrections and unreadable words', () => {
  it('a corrected word replaces the dictionary reading; particles still join it [F-M06-10]', () => {
    expect(japaneseToRomaji('忘れがたき故郷', tokenize, { overrides: new Map([['故郷', 'furusato']]) })).toBe('wasuregataki furusato');
    expect(japaneseToHangul('故郷の山', tokenize, { overrides: new Map([['故郷', '후루사토']]) })).toBe('후루사토노 야마');
  });

  it('a word the dictionary cannot read stays as written and is reported', () => {
    expect(japaneseToRomaji('鬱蒼の森', tokenize)).toBe('鬱蒼 no mori');
    expect(unreadJapanese('鬱蒼の森', tokenize)).toEqual(['鬱蒼']);
    expect(unreadJapanese('私は学生です', tokenize)).toEqual([]);
  });
});
