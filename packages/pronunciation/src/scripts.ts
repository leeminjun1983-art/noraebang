/** Classes of characters, as far as choosing a converter needs them. */
export type CharClass = 'hangul' | 'kana' | 'han' | 'latin' | 'digit' | 'other';

export interface Run {
  kind: CharClass;
  text: string;
}

const APOSTROPHES = new Set(["'", '’', '‘', 'ʼ']);

function classOf(code: number): CharClass {
  if ((code >= 0xac00 && code <= 0xd7a3) || (code >= 0x1100 && code <= 0x11ff) || (code >= 0x3130 && code <= 0x318f)) return 'hangul';
  // hiragana, katakana (with ー and the iteration marks ゝゞヽヾ), katakana phonetic extensions
  if ((code >= 0x3041 && code <= 0x309f) || (code >= 0x30a1 && code <= 0x30fa) || (code >= 0x30fc && code <= 0x30ff) || (code >= 0x31f0 && code <= 0x31ff)) return 'kana';
  // CJK ideographs, their extension A, compatibility ideographs, and the marks 々 〆 〇
  if ((code >= 0x3400 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0x20000 && code <= 0x2fa1f) || code === 0x3005 || code === 0x3006 || code === 0x3007) return 'han';
  if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || (code >= 0xc0 && code <= 0x24f && code !== 0xd7 && code !== 0xf7)) return 'latin';
  if (code >= 0x30 && code <= 0x39) return 'digit';
  return 'other';
}

/**
 * Full-width Latin letters, digits and punctuation, half-width katakana and the ideographic space
 * become their usual forms, so that the converters see one spelling of each.
 */
export function normalizeWidth(text: string): string {
  return text.replace(/[！-～･-ﾟ]+/g, (match) => match.normalize('NFKC')).replace(/　/g, ' ');
}

/** Split a line into runs of one character class. Apostrophes inside or next to a Latin word belong to it. */
export function splitRuns(text: string): Run[] {
  const chars = Array.from(text);
  const runs: Run[] = [];
  chars.forEach((char, index) => {
    let kind = classOf(char.codePointAt(0) ?? 0);
    if (kind === 'other' && APOSTROPHES.has(char)) {
      const before = index > 0 ? classOf(chars[index - 1]!.codePointAt(0) ?? 0) : 'other';
      const after = index + 1 < chars.length ? classOf(chars[index + 1]!.codePointAt(0) ?? 0) : 'other';
      // don't, lovin', 'cause — but not a quotation mark standing alone
      if (after === 'latin' || before === 'latin') kind = 'latin';
    }
    const last = runs[runs.length - 1];
    if (last && last.kind === kind) last.text += char;
    else runs.push({ kind, text: char });
  });
  return runs;
}

const PUNCTUATION: Readonly<Record<string, string>> = {
  '、': ', ', '。': '. ', '，': ', ', '．': '. ', '！': '! ', '？': '? ', '：': ': ', '；': '; ', '・': ' ', '「': ' "', '」': '" ',
  '『': ' "', '』': '" ', '（': ' (', '）': ') ', '〜': '~', '～': '~', '…': '… ', '　': ' ',
};

/** East Asian punctuation → the forms used with Latin letters and Hangul. */
export function mapPunctuation(text: string): string {
  return Array.from(text, (char) => PUNCTUATION[char] ?? char).join('');
}

/** Tidy the spaces that joining converted pieces leaves behind. */
export function tidySpaces(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/ ([,.!?;:)\]])/g, '$1')
    .replace(/([([]) /g, '$1')
    // "yā,yòu" → "yā, yòu" (not inside numbers such as 3,000)
    .replace(/([,;:!?])(?=[^\s\d,.;:!?)"'\]])/g, '$1 ')
    .trim();
}
