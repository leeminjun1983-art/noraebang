import { isKana, kanaToHangul, kanaToRomaji, toKatakana } from './japanese-kana';

/**
 * Japanese text → reading. Kanji have no fixed reading, so a morphological analyser with a
 * dictionary decides (kuromoji + IPADIC, loaded by the server on first use). The analyser is
 * passed in, which keeps this file free of the dictionary and easy to test.
 *
 * Known limits: names, rare words, classical grammar and readings chosen by the songwriter
 * (故郷 sung as ふるさと) can come out wrong. Lyrics can state a reading themselves
 * (故郷《ふるさと》, see @gk/lyrics) and operators can correct words and lines.
 */
export interface JapaneseToken {
  surface_form: string;
  /** Part of speech, e.g. 名詞, 動詞, 助詞, 助動詞, 記号. */
  pos: string;
  pos_detail_1: string;
  /** Katakana reading as written (トウキョウ); missing or '*' for unknown words. */
  reading?: string;
  /** Katakana pronunciation (トーキョー, particle は = ワ); missing or '*' for unknown words. */
  pronunciation?: string;
}

export type JapaneseTokenizer = (text: string) => JapaneseToken[];

export interface JapaneseOptions {
  /** Operator corrections: a word as written → its form in the target script. */
  overrides?: ReadonlyMap<string, string>;
}

const known = (value: string | undefined): value is string => typeof value === 'string' && value !== '' && value !== '*';

interface Piece {
  /** Kana to convert, or null when `text` is passed through unchanged. */
  kana: string | null;
  text: string;
  /** No space between this piece and the one before it. */
  attach: boolean;
  /** The next piece attaches to this one (prefixes such as お / ご). */
  attachNext: boolean;
}

interface Style {
  /** Which kana to convert: as written (romaji keeps とうきょう = toukyou) or as pronounced. */
  kana: 'written' | 'spoken';
  /** Particles and copulas are written together with the word before them (키미가, 가쿠세이데스). */
  attachParticles: boolean;
}

const VERBAL = new Set(['動詞', '形容詞', '助動詞']);
/** Particles written together with the verb they follow: 見て → mite, 歌いながら → utainagara. */
const JOINED_PARTICLES = new Set(['て', 'で', 'ば', 'ちゃ', 'じゃ', 'たり', 'だり', 'ながら', 'つつ']);
/** Copulas stay a word of their own after a noun: 好きだ → suki da. */
const COPULAS = new Set(['だ', 'です', 'だっ', 'でし', 'だろ', 'でしょ', 'なら', 'な', 'らしい', 'みたい']);
/** Spoken contractions of て + verb: 愛してる → aishiteru, 食べちゃった → tabechatta. */
const CONTRACTION = /^[てでちじとど]/u;

/** Replace runs of tokens that spell an operator-corrected word by one token carrying the correction. */
function applyOverrides(tokens: readonly JapaneseToken[], overrides: ReadonlyMap<string, string> | undefined): Array<JapaneseToken & { literal?: string }> {
  if (!overrides || overrides.size === 0) return [...tokens];
  let longest = 0;
  for (const key of overrides.keys()) longest = Math.max(longest, key.length);
  const out: Array<JapaneseToken & { literal?: string }> = [];
  for (let start = 0; start < tokens.length; ) {
    let surface = '';
    let match: { end: number; surface: string; literal: string } | null = null;
    for (let end = start; end < tokens.length; end += 1) {
      surface += tokens[end]!.surface_form;
      if (surface.length > longest) break;
      const literal = overrides.get(surface);
      if (literal !== undefined) match = { end, surface, literal };
    }
    if (match) {
      out.push({ surface_form: match.surface, pos: '名詞', pos_detail_1: '一般', literal: match.literal });
      start = match.end + 1;
    } else {
      out.push(tokens[start]!);
      start += 1;
    }
  }
  return out;
}

function toPieces(tokens: ReadonlyArray<JapaneseToken & { literal?: string }>, style: Style): Piece[] {
  const pieces: Piece[] = [];
  let previous: JapaneseToken | null = null;
  for (const token of tokens) {
    const surface = token.surface_form;
    if (/^\s*$/u.test(surface)) {
      previous = null;
      continue;
    }
    const particle = token.pos === '助詞';
    let kana: string | null = null;
    let text = surface;
    if (token.literal !== undefined) {
      text = token.literal;
    } else if (known(token.reading)) {
      const spoken = known(token.pronunciation) ? token.pronunciation : token.reading;
      // The particles は / へ / を are read wa / e / o; everything else is romanised as written.
      const readAsSpoken = style.kana === 'spoken' || (particle && (surface === 'は' || surface === 'へ' || surface === 'を'));
      kana = readAsSpoken ? spoken : token.reading;
    } else if (Array.from(surface).every(isKana)) {
      kana = toKatakana(surface);
    }

    let attach = false;
    if (previous) {
      if (token.pos === '助動詞') {
        attach = style.attachParticles || (VERBAL.has(previous.pos) && !(COPULAS.has(surface) && previous.pos !== '助動詞' && previous.pos !== '動詞'));
      } else if (particle) {
        attach = style.attachParticles || (token.pos_detail_1 === '接続助詞' && JOINED_PARTICLES.has(surface) && VERBAL.has(previous.pos));
      } else if (token.pos_detail_1 === '接尾') {
        attach = true;
      } else if (token.pos_detail_1 === '非自立' && VERBAL.has(previous.pos)) {
        attach = token.pos === '形容詞' || (token.pos === '動詞' && CONTRACTION.test(surface));
      }
    }
    pieces.push({ kana, text, attach, attachNext: token.pos === '接頭詞' });
    previous = token;
  }
  return pieces;
}

function render(pieces: readonly Piece[], convert: (kana: string) => string): string {
  // Kana of pieces that belong together are converted in one go, so that a っ at the end of one
  // piece still doubles the consonant of the next (だっ + た → datta).
  const out: string[] = [];
  let kana = '';
  let joinNext = true;
  const flush = (): void => {
    if (kana) out.push(convert(kana));
    kana = '';
  };
  for (const piece of pieces) {
    const joined = piece.attach || joinNext;
    if (!joined) {
      flush();
      out.push(' ');
    }
    if (piece.kana === null) {
      flush();
      out.push(piece.text);
    } else {
      kana += piece.kana;
    }
    joinNext = piece.attachNext;
  }
  flush();
  return out.join('').replace(/\s+/g, ' ').trim();
}

/** Japanese → Latin letters (Hepburn; long vowels as written: とうきょう → toukyou). */
export function japaneseToRomaji(text: string, tokenize: JapaneseTokenizer, options: JapaneseOptions = {}): string {
  return render(toPieces(applyOverrides(tokenize(text), options.overrides), { kana: 'written', attachParticles: false }), kanaToRomaji);
}

/** Japanese → Hangul, following the pronunciation (トーキョー → 토오쿄오); particles join their word. */
export function japaneseToHangul(text: string, tokenize: JapaneseTokenizer, options: JapaneseOptions = {}): string {
  return render(toPieces(applyOverrides(tokenize(text), options.overrides), { kana: 'spoken', attachParticles: true }), kanaToHangul);
}

/** Kanji words the dictionary could not read (they are left as written in the result). */
export function unreadJapanese(text: string, tokenize: JapaneseTokenizer, options: JapaneseOptions = {}): string[] {
  return applyOverrides(tokenize(text), options.overrides)
    .filter((token) => token.literal === undefined && !known(token.reading) && /[㐀-鿿豈-﫿]/u.test(token.surface_form))
    .map((token) => token.surface_form);
}
