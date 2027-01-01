import { parseSongInfo } from './classify';

/**
 * One singer is often written in several scripts: "크러쉬" and "Crush", "米津玄師" and "Kenshi
 * Yonezu", "周杰倫" and "Jay Chou". Titles of karaoke and lyrics videos often carry both, in the
 * place of the artist: "Sunset - 크러쉬(Crush)", "BLACKPINK (블랙핑크) - 불장난", "Kenshi Yonezu
 * (米津玄師) - Lemon". Those pairs are read here, so that a search in one script also finds titles
 * written in the other (see D-087). Only the artist part of a title is read: a song title with its
 * translation ("그냥(Just)") is no second name of a singer.
 */

export type NameScript = 'hangul' | 'cjk' | 'latin' | 'cyrillic' | 'thai' | 'arabic' | 'hebrew' | 'devanagari' | 'greek' | 'other';

const SCRIPTS: Array<[NameScript, RegExp]> = [
  ['hangul', /\p{Script=Hangul}/u],
  ['cjk', /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ['latin', /\p{Script=Latin}/u],
  ['cyrillic', /\p{Script=Cyrillic}/u],
  ['thai', /\p{Script=Thai}/u],
  ['arabic', /\p{Script=Arabic}/u],
  ['hebrew', /\p{Script=Hebrew}/u],
  ['devanagari', /\p{Script=Devanagari}/u],
  ['greek', /\p{Script=Greek}/u],
];

/** The script most letters of a name are written in (null: no letters). */
export function nameScript(name: string): NameScript | null {
  const counts = new Map<NameScript, number>();
  for (const char of name) {
    if (!/\p{L}/u.test(char)) continue;
    const script = SCRIPTS.find(([, pattern]) => pattern.test(char))?.[0] ?? 'other';
    counts.set(script, (counts.get(script) ?? 0) + 1);
  }
  let best: NameScript | null = null;
  let most = 0;
  for (const [script, count] of counts) if (count > most) [best, most] = [script, count];
  return best;
}

/** Lower case, width and accents unified, punctuation as spaces: the form names are compared in. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Words in brackets that are remarks, not names ("Feat. 아이유", "드라마 OST", "KY.12345", "Live"). */
const REMARK = /feat|ft\.|with |prod|remix|ver\b|version|live|cover|karaoke|inst|\bmr\b|\bost\b|key|노래방|드라마|영화|키|멜로디|라이브|ドラマ|映画|主題歌|カラオケ|伴奏|\d{3,}/i;

function plausibleName(name: string): boolean {
  const normal = normalizeName(name);
  // "넬", "쿨", "비": one syllable is a whole name in Hangul.
  const syllable = /^\p{Script=Hangul}$/u.test(normal);
  if ((normal.length < 2 && !syllable) || name.length > 40 || normal.split(' ').length > 6) return false;
  if (REMARK.test(name)) return false;
  // Mostly digits is a number, not a name.
  return syllable || (normal.match(/\p{L}/gu)?.length ?? 0) >= 2;
}

/** A pair of two names of one singer, in two different scripts (as written, trimmed). */
export type NamePair = readonly [string, string];

function pairOf(first: string, second: string): NamePair | null {
  const a = first.trim();
  const b = second.trim();
  if (!plausibleName(a) || !plausibleName(b)) return null;
  const scriptA = nameScript(a);
  const scriptB = nameScript(b);
  if (!scriptA || !scriptB || scriptA === scriptB) return null;
  return [a, b];
}

/** "Name(Other name)" or "Name (Other name)" at the start of an artist part, also "A,B(가,나)". */
export function pairsInArtist(artist: string): NamePair[] {
  // "[MIRRORED] aespa(에스파)": the mark in front is no part of the name.
  const match = /^([^()]+?)\s*\(([^()]+)\)/.exec(artist.replace(/^\s*(?:\[[^\]]*\]\s*)+/, '').trim());
  if (!match) return [];
  const outside = match[1]!.split(/\s*[,&]\s*/);
  const inside = match[2]!.split(/\s*[,&]\s*/);
  if (outside.length !== inside.length) return [];
  return outside.map((name, index) => pairOf(name, inside[index]!)).filter((pair): pair is NamePair => pair !== null);
}

/**
 * The name pairs a video title holds in its artist part. Karaoke catalogues also write
 * "Song - 아이유(Through the Night - IU)": the singer's other name is the part after the dash.
 */
export function namePairs(title: string, channelTitle = ''): NamePair[] {
  const pairs: NamePair[] = [];
  const translated = /\s-\s([^()\-]+?)\s*\(([^()]*?)\s-\s([^()]+?)\)/.exec(title.normalize('NFKC'));
  if (translated) {
    const pair = pairOf(translated[1]!, translated[3]!);
    if (pair) pairs.push(pair);
  }
  const { artist } = parseSongInfo(title, channelTitle);
  if (artist) pairs.push(...pairsInArtist(artist));
  return pairs;
}
