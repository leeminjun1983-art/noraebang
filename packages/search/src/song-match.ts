import { normalizeText } from '@gk/shared-types';
import { tokenize } from './text';

/**
 * D-110 — which noraebang song a dance video dances, read from the dance video's own title
 * ("[KPOP IN PUBLIC] BIGBANG - BANG BANG BANG Dance Cover"). The operator pastes a dance video;
 * the songs of the catalogue whose name (and singer) appear in its title are offered, best first,
 * and the operator confirms one. Nothing here is certain: a cover titled with a nickname or an
 * abbreviation finds nothing, and the operator then names the song by hand.
 */

/** Words of dance video titles that never name a song (looked for in the catalogue's titles). */
const DANCE_WORDS = new Set([
  'dance', 'cover', 'covers', 'practice', 'mirror', 'mirrored', 'choreography', 'choreo', 'tutorial', 'kpop', 'k', 'pop', 'in', 'public',
  'by', 'from', 'the', 'of', 'a', 'ver', 'version', 'full', 'one', 'take', 'onetake', 'shot', 'fancam', 'fixed', 'cam', 'official',
  'mv', 'video', 'performance', 'dancer', 'team', 'studio', 'challenge', 'shorts', 'short', 'hd', '4k', 'live', 'stage', 'solo',
  'and', 'feat', 'ft', 'with', 'x', 'vs', 'part', 'chorus', 'slow', 'slowed', 'reverb', 'speed', 'up', 'sped',
  '안무', '커버', '댄스', '연습', '거울', '모드', '거울모드', '반전', '1인', '풀버전', '버전', '직캠', '고정캠', '원테이크', '튜토리얼', '배우기', '챌린지',
]);

/**
 * Names of one thing written in several ways ("빅뱅", "BIGBANG"; "뱅뱅뱅", "BANG BANG BANG"): a
 * singer or song written in one script in the dance video's title and in another in the
 * noraebang video's. Each group is the same name.
 */
export type NameAliases = ReadonlyArray<readonly string[]>;

const squashed = (text: string) => tokenize(text).join('');

/** The other spellings of a name, as written in the alias groups ("빅뱅" → "BIGBANG"). */
function aliasesOf(name: string, aliases: NameAliases): string[] {
  const key = squashed(name);
  if (key.length < 2) return [];
  return aliases.filter((group) => group.some((member) => squashed(member) === key)).flatMap((group) => group.filter((member) => squashed(member) !== key));
}

/** The aliases written as text ("빅뱅 = BIGBANG"): empty and one-name lines are dropped. */
export function parseAliasLines(lines: readonly string[]): NameAliases {
  return lines.map((line) => line.split('=').map((part) => part.trim()).filter((part) => squashed(part).length >= 2)).filter((group) => group.length >= 2);
}

/** Search words for the catalogue, taken from a dance video's title (at most 8, two letters or more). */
export function danceTitleWords(title: string, aliases: NameAliases = []): string[] {
  const words = tokenize(title).filter((word) => word.length >= 2 && !DANCE_WORDS.has(word) && !/^\d+$/.test(word));
  // A name written in the title also names the noraebang video in its other spelling.
  const titleWords = tokenize(title);
  const whole = titleWords.join('');
  const extra = aliases
    .filter((group) => group.some((member) => found(tokenize(member), titleWords, whole) > 0))
    .flatMap((group) => group.flatMap((member) => tokenize(member)))
    .filter((word) => word.length >= 2 && !DANCE_WORDS.has(word));
  // The title's own words keep their eight places; the other spellings come after (at most four more).
  const own = [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, 8);
  const other = [...new Set(extra)].filter((word) => !own.includes(word)).sort((a, b) => b.length - a.length).slice(0, 4);
  return [...own, ...other];
}

/** The ways a song or singer may be written: "빅뱅(BIGBANG)" → "빅뱅", "bigbang", the whole. */
export function nameVariants(name: string, aliases: NameAliases = []): string[][] {
  const out: string[][] = [];
  const add = (text: string) => {
    const tokens = tokenize(text);
    if (tokens.length === 0) return;
    // "(Korean Ver.)", "(Feat. …)": remarks, not another name.
    if (tokens.some((token) => token === 'ver' || token === 'version' || token === 'feat' || token === 'ft' || token === 'prod')) return;
    if (!out.some((known) => known.join(' ') === tokens.join(' '))) out.push(tokens);
  };
  const inner = [...name.matchAll(/[([（【]([^)\]）】]*)[)\]）】]/g)].map((match) => match[1] ?? '');
  const outer = name.replace(/[([（【][^)\]）】]*[)\]）】]/g, ' ');
  add(outer);
  for (const part of inner) add(part);
  // A name written "A / B" or "A, B" (several singers): each one.
  for (const part of outer.split(/[,/&×]| x /i)) add(part);
  if (inner.length === 0) add(name);
  // The same name in another spelling (D-110 review: 빅뱅 / BIGBANG).
  for (const known of [...out]) for (const other of aliasesOf(known.join(' '), aliases)) add(other);
  return out;
}

const letters = (tokens: readonly string[]) => tokens.join('');
const isLatin = (text: string) => /^[a-z0-9]+$/.test(text);

/** How well one way of writing a name appears in the title's words: its length in letters, or 0. */
function found(variant: readonly string[], words: readonly string[], squashed: string): number {
  const length = letters(variant).length;
  if (length < 2) return 0;
  // As whole words, in order ("bang bang bang" in "bigbang bang bang bang dance cover").
  for (let start = 0; start + variant.length <= words.length; start += 1) {
    if (variant.every((token, index) => words[start + index] === token)) return length;
  }
  // Written together or in another script spacing ("뱅뱅뱅" in "빅뱅뱅뱅뱅"): only long enough names.
  const joined = letters(variant);
  if ((isLatin(joined) ? joined.length >= 6 : joined.length >= 3) && squashed.includes(joined)) return length;
  return 0;
}

/** Whether the text names it, in any way of writing it, spaced differently or not ("한발짝두발짝", "한 발짝 두 발짝"). */
export function namedIn(text: string, name: string, aliases: NameAliases = []): boolean {
  const words = tokenize(text);
  const whole = words.join('');
  return nameVariants(name, aliases).some((variant) => found(variant, words, whole) > 0);
}

export interface SongMatchInput {
  songTitle: string;
  artist: string;
}

export interface SongMatchScore {
  /** Letters of the song's name found in the dance title (the longest way it is written). */
  title: number;
  /** The singer was found too. */
  artist: boolean;
  score: number;
}

/**
 * D-231 — the title without the singer's name, so that "Oh My" is not found in "OH MY GIRL
 * (오마이걸) - Liar Liar". The name in another script beside it goes too: known by the brackets,
 * when something else is left to name the song.
 */
function withoutSinger(title: string, singer: readonly string[][], song: readonly string[][]): string[] {
  const isSinger = (text: string) => singer.some((variant) => letters(variant) === squashed(text));
  const isSong = (text: string) => song.some((variant) => letters(variant) === squashed(text));
  const parts = title.split(/\s[-–—|/]\s/);
  const kept = parts.map((part) => {
    const names = /^(?:\s*[[【〈<][^\]】〉>]*[\]】〉>])*\s*([^()（）]+)[(（]([^()（）]+)[)）]\s*$/.exec(part);
    const [outer = '', inner = ''] = names ? [names[1], names[2]] : [];
    return names && ((isSinger(inner) && !isSong(outer)) || (isSinger(outer) && !isSong(inner))) ? '' : part;
  });
  const words = tokenize(kept.some((part) => tokenize(part).some((word) => !DANCE_WORDS.has(word))) ? kept.join(' ') : title);
  for (const variant of [...singer].sort((a, b) => b.length - a.length)) {
    for (let start = 0; start + variant.length <= words.length; start += 1) {
      if (variant.every((token, index) => words[start + index] === token)) words.splice(start, variant.length);
    }
  }
  return words;
}

/**
 * How well a catalogue song matches a dance video's title, or null when it does not. The song's
 * name must appear; a short name (under five letters, such as "OMG") also needs its singer.
 */
export function scoreSongMatch(danceTitle: string, song: SongMatchInput, aliases: NameAliases = []): SongMatchScore | null {
  const words = tokenize(danceTitle);
  const joinedTitle = normalizeText(danceTitle).replace(/\s+/g, '');
  // A name made only of dance words ("Dance", "Cover") is in every title: it alone proves nothing.
  const singer = nameVariants(song.artist, aliases);
  const names = nameVariants(song.songTitle, aliases);
  const rest = withoutSinger(danceTitle, singer, names);
  // A song that carries the singer's name ("like JENNIE", or named as the group is) is looked for in the whole title.
  const own = (variant: readonly string[]) => singer.some((one) => letters(variant).includes(letters(one)));
  const hits = names.map((variant) => ({ length: own(variant) ? found(variant, words, joinedTitle) : found(variant, rest, letters(rest)), common: variant.every((token) => DANCE_WORDS.has(token)) }));
  const title = Math.max(0, ...hits.map((hit) => hit.length));
  if (title === 0) return null;
  const common = hits.every((hit) => hit.length === 0 || hit.common);
  const artist = singer.some((variant) => found(variant, words, joinedTitle) > 0);
  if (!artist && (title < 5 || common)) return null;
  return { title, artist, score: title + (artist ? 10 : 0) };
}
