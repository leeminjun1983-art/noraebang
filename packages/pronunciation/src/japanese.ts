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

/** A reading stated by the lyrics themselves for the characters from `start` to `end` of the text. */
export interface ReadingHint {
  start: number;
  end: number;
  /** Kana. */
  reading: string;
}

export interface JapaneseOptions {
  /** Operator corrections: a word as written → its form in the target script. */
  overrides?: ReadonlyMap<string, string>;
  /** Readings given by the lyrics (故郷 sung as ふるさと); they replace the dictionary reading. */
  readings?: readonly ReadingHint[];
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

const allKana = (text: string): boolean => Array.from(text).every(isKana);

/**
 * Give the words named by `readings` the stated reading. A hint that covers several tokens joins
 * them into one word; the part of a token outside the hint must be kana (見渡《みわた》す), else
 * the dictionary reading is kept.
 */
function applyReadings(tokens: readonly JapaneseToken[], readings: readonly ReadingHint[] | undefined): JapaneseToken[] {
  if (!readings || readings.length === 0) return [...tokens];
  const starts: number[] = [];
  let offset = 0;
  for (const token of tokens) {
    starts.push(offset);
    offset += token.surface_form.length;
  }
  const out: JapaneseToken[] = [];
  const hints = [...readings].sort((a, b) => a.start - b.start);
  for (let index = 0; index < tokens.length; ) {
    const tokenStart = starts[index]!;
    const tokenEnd = tokenStart + tokens[index]!.surface_form.length;
    const first = hints.find((entry) => entry.start < tokenEnd && entry.end > tokenStart);
    if (!first) {
      out.push(tokens[index]!);
      index += 1;
      continue;
    }
    // Extend over every token and every further hint that overlaps the growing span.
    let last = index;
    let spanEnd = tokenEnd;
    let covered = [first];
    for (let grew = true; grew; ) {
      grew = false;
      const reach = Math.max(spanEnd, ...covered.map((entry) => entry.end));
      while (last + 1 < tokens.length && starts[last + 1]! < reach) {
        last += 1;
        spanEnd = starts[last]! + tokens[last]!.surface_form.length;
        grew = true;
      }
      const inside = hints.filter((entry) => entry.start < spanEnd && entry.end > tokenStart);
      if (inside.length !== covered.length) {
        covered = inside;
        grew = true;
      }
    }
    const surface = tokens.slice(index, last + 1).map((entry) => entry.surface_form).join('');
    let reading = '';
    let cursor = tokenStart;
    let readable = true;
    for (const hint of covered) {
      const between = surface.slice(cursor - tokenStart, Math.max(cursor, hint.start) - tokenStart);
      if (!allKana(between)) readable = false;
      reading += between + hint.reading;
      cursor = Math.max(cursor, hint.end);
    }
    const tail = surface.slice(cursor - tokenStart);
    if (!allKana(tail)) readable = false;
    reading = toKatakana(reading + tail);
    if (readable && allKana(reading)) {
      // The joined word behaves like its main part (小 + 鮒 is a noun, not a prefix).
      const span = tokens.slice(index, last + 1);
      const head = span.find((entry) => entry.pos !== '接頭詞') ?? span[0]!;
      out.push({ surface_form: surface, pos: head.pos, pos_detail_1: head.pos_detail_1, reading, pronunciation: reading });
    } else {
      out.push(...tokens.slice(index, last + 1));
    }
    index = last + 1;
  }
  return out;
}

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

function prepare(text: string, tokenize: JapaneseTokenizer, options: JapaneseOptions): Array<JapaneseToken & { literal?: string }> {
  return applyOverrides(applyReadings(tokenize(text), options.readings), options.overrides);
}

/** Japanese → Latin letters (Hepburn; long vowels as written: とうきょう → toukyou). */
export function japaneseToRomaji(text: string, tokenize: JapaneseTokenizer, options: JapaneseOptions = {}): string {
  return render(toPieces(prepare(text, tokenize, options), { kana: 'written', attachParticles: false }), kanaToRomaji);
}

/** Japanese → Hangul, following the pronunciation (トーキョー → 토오쿄오); particles join their word. */
export function japaneseToHangul(text: string, tokenize: JapaneseTokenizer, options: JapaneseOptions = {}): string {
  return render(toPieces(prepare(text, tokenize, options), { kana: 'spoken', attachParticles: true }), kanaToHangul);
}

/** Kanji words the dictionary could not read (they are left as written in the result). */
export function unreadJapanese(text: string, tokenize: JapaneseTokenizer, options: JapaneseOptions = {}): string[] {
  return prepare(text, tokenize, options)
    .filter((token) => token.literal === undefined && !known(token.reading) && /[㐀-鿿豈-﫿]/u.test(token.surface_form))
    .map((token) => token.surface_form);
}
