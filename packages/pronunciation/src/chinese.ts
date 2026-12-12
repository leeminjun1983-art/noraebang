/**
 * Chinese → Hanyu Pinyin with tone marks, one syllable per character (the way lyrics are sung).
 * The readings come from a dictionary-based library that the server passes in; this file only
 * arranges the result.
 */
export type PinyinReader = (hanText: string) => string[];

export interface PinyinResult {
  text: string;
  /** Characters the reader had no reading for (kept as written). */
  unread: string[];
}

export function chineseToPinyin(hanText: string, read: PinyinReader, overrides?: ReadonlyMap<string, string>): PinyinResult {
  // Operator corrections replace whole words before the reader sees the rest.
  const parts: Array<{ text: string; literal: boolean }> = [{ text: hanText, literal: false }];
  if (overrides && overrides.size > 0) {
    const keys = [...overrides.keys()].filter(Boolean).sort((a, b) => b.length - a.length);
    for (const key of keys) {
      for (let index = 0; index < parts.length; index += 1) {
        const part = parts[index]!;
        if (part.literal) continue;
        const at = part.text.indexOf(key);
        if (at < 0) continue;
        const replacement = [
          { text: part.text.slice(0, at), literal: false },
          { text: overrides.get(key)!, literal: true },
          { text: part.text.slice(at + key.length), literal: false },
        ].filter((piece) => piece.text !== '');
        parts.splice(index, 1, ...replacement);
        index -= 1;
      }
    }
  }
  const syllables: string[] = [];
  const unread: string[] = [];
  for (const part of parts) {
    if (part.literal) {
      syllables.push(part.text);
      continue;
    }
    const chars = Array.from(part.text);
    const readings = read(part.text);
    if (readings.length !== chars.length) {
      // The reader could not align its answer with the characters: keep the text rather than guess.
      syllables.push(part.text);
      unread.push(...chars);
      continue;
    }
    readings.forEach((reading, index) => {
      const char = chars[index]!;
      if (!reading || reading === char) unread.push(char);
      syllables.push(reading || char);
    });
  }
  return { text: syllables.join(' '), unread };
}
