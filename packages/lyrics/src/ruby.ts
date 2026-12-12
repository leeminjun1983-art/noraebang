/**
 * Readings written into the lyrics themselves, in the notation Japanese texts use (Aozora Bunko):
 *
 *   故郷《ふるさと》            the reading belongs to the ideographs right before it
 *   ｜出ずる《いずる》           ｜ marks where the word starts when it is not only ideographs
 *
 * Songwriters often choose a reading no dictionary knows; this is how lyrics data says so.
 */
export interface RubySegment {
  text: string;
  /** Reading of `text` (kana), when the lyrics give one. */
  reading?: string;
}

export interface ReadingSpan {
  /** Position of the word in the plain text (UTF-16 offsets). */
  start: number;
  end: number;
  reading: string;
}

/**
 * The notation is a Japanese convention. In other languages 《 》 are ordinary punctuation
 * (Chinese puts titles in them), so only Japanese lyrics are read this way.
 */
export function usesReadingNotation(language: string): boolean {
  return /^ja(?:[-_]|$)/i.test(language.trim());
}

const IDEOGRAPH = /[々-〇㐀-鿿豈-﫿]/u;
const START_MARK = /[｜|]/u;

export function parseRuby(text: string): RubySegment[] {
  const segments: RubySegment[] = [];
  let buffer = '';
  /** Index in `buffer` where a ｜-marked word starts, or -1. */
  let marked = -1;
  const pushPlain = (value: string): void => {
    if (value) segments.push({ text: value });
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (START_MARK.test(char)) {
      // Only a mark that is followed by a word and its reading is notation; a lone "|" is punctuation.
      const open = text.indexOf('《', index);
      const word = open > index ? text.slice(index + 1, open) : '';
      if (word !== '' && !/[｜|《》]/u.test(word) && text.indexOf('》', open) > open + 1) {
        marked = buffer.length;
        continue;
      }
    }
    if (char === '《') {
      const close = text.indexOf('》', index);
      if (close > index + 1) {
        let start = marked;
        if (start < 0) {
          // No mark: the reading belongs to the run of ideographs just before it.
          start = buffer.length;
          while (start > 0 && IDEOGRAPH.test(buffer[start - 1]!)) start -= 1;
        }
        const base = buffer.slice(start);
        if (base) {
          pushPlain(buffer.slice(0, start));
          segments.push({ text: base, reading: text.slice(index + 1, close) });
          buffer = '';
          marked = -1;
          index = close;
          continue;
        }
      }
    }
    buffer += char;
  }
  pushPlain(buffer);
  return segments;
}

/** The words without the reading notation — what is shown as the original lyrics. */
export function stripRuby(text: string): string {
  return text.includes('《') ? parseRuby(text).map((segment) => segment.text).join('') : text;
}

/** The plain words plus where each given reading applies (for the pronunciation converters). */
export function rubyReadings(text: string): { plain: string; readings: ReadingSpan[] } {
  if (!text.includes('《')) return { plain: text, readings: [] };
  let plain = '';
  const readings: ReadingSpan[] = [];
  for (const segment of parseRuby(text)) {
    if (segment.reading !== undefined) readings.push({ start: plain.length, end: plain.length + segment.text.length, reading: segment.reading });
    plain += segment.text;
  }
  return { plain, readings };
}

/** One line of lyrics as shown: the plain words, and the readings the lyrics state (Japanese only). */
export function readLine(text: string, language: string): { plain: string; readings: ReadingSpan[] } {
  return usesReadingNotation(language) ? rubyReadings(text) : { plain: text, readings: [] };
}
