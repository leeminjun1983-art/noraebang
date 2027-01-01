import type { BookAnswer, BookSong } from './api';
import { nameScript, pairsInArtist, type NameScript } from './aliases';
import { isKaraokeNotice } from './classify';
import type { ChartSong } from './chart';
import { flatTitle, singerForms, songForms } from './same-song';
import { choseongOf, isChoseongQuery } from './suggest';
import { isOrdinaryTrack, songVersion } from './versions';

/**
 * D-251 — the songbook: what the known karaoke makers have, as songs with their singers instead of
 * videos, looked up by singer, by song or by both, like the book in a noraebang. It is made of the
 * names of the makers' videos (`channel_titles`), so looking something up asks the provider nothing.
 */
export interface BookEntry {
  videoId: string;
  channelId: string;
  title: string;
  /** How often the video was watched; 0 when not known. */
  views?: number;
}
/** Channels that write "singer - song". All others of the makers write the song first. */
const SINGER_FIRST = new Set(['UCzv4mCu3YS_9WjAWSt9Xg9Q', 'UCFumn6op29lOyzUU85bpQ2Q', 'UCz9GBSHaCF4omH_7LdP5_CA', 'UCSFcaZ88ay5as6BdAVar4Yg']);

/** From here on a title speaks of the video, not of the song. */
const TAIL =
  /\s*(?:[([]\s*(?:KY|TJ)[.\s]?\s?\[?\d{2,}|[([]\s*(?:원|남자?|여자?|남성|여성)\s*키|\s여기\s?MR|[([]?\s*고퀄리티|(?<=\s)I\s+고퀄리티|싱잇\s*노래방|[/|]\s*(?:JW\s*Karaoke|원곡\s*노래방|MAGICSING|KY\s*KARAOKE)|[_\s]노래방\s*(?:\(\s*karaoke|mr\b|karaoke)|(?<=\s)karaoke\s*\||[/\s]\s*LaLa\s?Karaoke|\/\s*(?:노래방|가사|악보|MR|반주)(?![\p{L}\p{N}])|[([]\s*(?:Melody|Instrumental|Karaoke|MR\b)|[([]\s*원곡\s*\+|[([]\s*(?:멜로디|코러스)|\[\s*(?:ZZang|KY\s)).*$/isu;
/** "[KY ENTERTAINMENT]", "[JW노래방]", "[멜로디제거]", "【カラオケ】" in front. */
const LEAD = /^\s*(?:(?:\[[^\]]*\]|【[^】]*】|\((?:KY|TJ)[.\s]?\d+\))\s*)+/iu;

/** The song and its singer as a maker's title tells them; null when it is none to sing from the book. */
export function bookSong(entry: Pick<BookEntry, 'title' | 'channelId'>): (BookSong & { plain: boolean; translated: BookSong | null }) | null {
  const raw = entry.title.normalize('NFKC').replace(/[\u200B-\u200D\uFE0F]/gu, '');
  const plain = isOrdinaryTrack(raw);
  if ((!plain && songVersion(raw) === 'standard') || isKaraokeNotice(raw) || /일반인|메들리|medley/iu.test(raw)) return null;
  const text = raw.replace(LEAD, '').replace(TAIL, '').replace(/[\s|/_-]+$/u, '').trim();
  const halves = split(text);
  if (!halves) return null;
  let [title, artist] = SINGER_FIRST.has(entry.channelId) ? [halves[1], halves[0]] : halves;
  // "좋니 - 윤종신(Like it - YOON JONG SHIN)": both names once more, in the other script.
  let translated: BookSong | null = null;
  const inside = /^(.*?)\s*\((.+)\s[-–—]\s(.+?)\)\s*$/u.exec(artist);
  if (inside) {
    artist = inside[1]!;
    translated = { title: inside[2]!.trim(), artist: inside[3]!.trim() };
  }
  title = tidy(title);
  artist = tidy(artist);
  if (!title || !artist || !/[\p{L}\p{N}]/u.test(title) || !/[\p{L}\p{N}]/u.test(artist)) return null;
  return { title, artist, plain, translated };
}

const tidy = (name: string): string =>
  name
    .replace(/[\s(]*(?<![a-z])(?:feat|ft|prod|narr)\.?\s*[^()]*(?:\([^()]*\)[^()]*)*\)?/giu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/\s+\)/gu, ')')
    .trim()
    .slice(0, 120);

/** At the first mark between two names that stands in no bracket. */
function split(text: string): [string, string] | null {
  for (const mark of [/^\s[-–—]\s/u, /^\s\/\s/u, /^\s?_\s?/u, /^\s?\|\s?/u, /^\s?[-–—]\s?/u]) {
    let depth = 0;
    for (let i = 1; i < text.length - 1; i += 1) {
      const char = text[i - 1]!;
      if ('([{<〈《'.includes(char)) depth += 1;
      else if (')]}>〉》'.includes(char)) depth = Math.max(0, depth - 1);
      if (depth > 0) continue;
      const found = mark.exec(text.slice(i, i + 4));
      if (!found) continue;
      const pair: [string, string] = [text.slice(0, i).trim(), text.slice(i + found[0].length).trim()];
      if (pair[0] && pair[1]) return pair;
    }
  }
  return null;
}

/** One singer's names, where the makers' titles may not say so. What the titles show more often wins. */
const KNOWN_NAMES: ReadonlyArray<readonly [string, string]> = [
  ['god', '지오디'], ['IU', '아이유'], ['BTS', '방탄소년단'], ['BIGBANG', '빅뱅'], ['G-DRAGON', '지드래곤'], ['2NE1', '투애니원'], ['H.O.T.', '에이치오티'], ['S.E.S.', '에스이에스'],
  ['Fin.K.L', '핑클'], ['DJ DOC', '디제이덕'], ['SECHSKIES', '젝스키스'], ['g.o.d', '지오디'], ['EXO', '엑소'], ['SHINee', '샤이니'], ['BLACKPINK', '블랙핑크'], ['TWICE', '트와이스'],
  ['Red Velvet', '레드벨벳'], ['aespa', '에스파'], ['NewJeans', '뉴진스'], ['IVE', '아이브'], ['LE SSERAFIM', '르세라핌'], ['(G)I-DLE', '(여자)아이들'], ['ITZY', '있지'], ['SEVENTEEN', '세븐틴'],
  ['DAY6', '데이식스'], ['NCT DREAM', '엔시티 드림'], ['TXT', '투모로우바이투게더'], ['ENHYPEN', '엔하이픈'], ['RIIZE', '라이즈'], ['ILLIT', '아일릿'], ['STAYC', '스테이씨'], ['MAMAMOO', '마마무'],
  ['EXID', '이엑스아이디'], ['AOA', '에이오에이'], ['Apink', '에이핑크'], ['T-ARA', '티아라'], ['KARA', '카라'], ['SISTAR', '씨스타'], ['f(x)', '에프엑스'], ['Wonder Girls', '원더걸스'], ['miss A', '미쓰에이'],
  ['Crush', '크러쉬'], ['ZICO', '지코'], ['Heize', '헤이즈'], ['DEAN', '딘'], ['WINNER', '위너'], ['iKON', '아이콘'], ['Highlight', '하이라이트'], ['BTOB', '비투비'], ['INFINITE', '인피니트'],
  ['CNBLUE', '씨엔블루'], ['FTISLAND', '에프티아일랜드'], ['AKMU', '악뮤'], ['10CM', '십센치'], ['QWER', '큐더블유이알'], ['BABYMONSTER', '베이비몬스터'], ['NMIXX', '엔믹스'], ['WOODZ', '우즈'], ['YB', '윤도현밴드'],
];

const SEPARATE = /[,&/·ㆍ・+×]|\s(?:x|and)\s/iu;
const WORDS_BESIDE = /(?:노래방|karaoke|가라오케|カラオケ)/giu;
const SONGS_SHOWN = 300;
const SINGERS_SHOWN = 12;
/** A song side that names a singer of this many songs, beside a name nobody knows, stands the wrong way round. */
const KNOWN_SINGER = 5;

/** Words in brackets behind this many songs of one singer, or of anybody, name a show or a drama ("(나는 가수다)"), not the song. */
const NOT_A_NAME = { ofOne: 3, ofAll: 12 };
const BRACKETS = /\s*[([][^()[\]]*[)\]]/gu;

interface Song extends BookSong {
  /** "|좋은날|goodday|" */
  keys: string;
  singers: number[];
  /** Those of them who sing it by their own name, not as the group a singer is of ("김태우(GOD)"). */
  own: number[];
  /** Video ids, ordinary tracks first. */
  videos: string[];
  makers: number;
  /** Of all its videos together. */
  views: number;
  /** Where its name came from: the lower, the better it reads. */
  order: number;
}
interface Singer {
  name: string;
  forms: string[];
  songs: number[];
  /** Several names written together ("청하, 창모"): found by that whole name only. */
  several: boolean;
}

export class SongBook {
  private songs: Song[] = [];
  private singers: Singer[] = [];
  private readonly singerOf = new Map<string, number>();
  /** Place in today's popularity chart, by song. */
  private ranks = new Map<number, number>();
  private readonly initials: { songs: string[]; singers: string[] } = { songs: [], singers: [] };

  get size(): { songs: number; singers: number } {
    return { songs: this.songs.length, singers: this.singers.filter((singer) => !singer.several).length };
  }

  /**
   * Makes a book of the entries, a few at a time (the server is small: it goes on answering in
   * between). `makers`: the channels, those whose titles read best first.
   */
  static *make(entries: readonly BookEntry[], makers: readonly string[] = [], atOnce = 200): Generator<void, SongBook> {
    const book = new SongBook();
    const order = new Map(makers.map((id, i) => [id, i]));
    type Row = { entry: BookEntry; title: string; artist: string; plain: boolean; translated: BookSong | null; forms: string[] };
    const rows: Row[] = [];
    let steps = 0;
    for (const entry of entries) {
      const song = bookSong(entry);
      if (song) rows.push({ entry, ...song, forms: [] });
      if (++steps % atOnce === 0) yield;
    }
    // Which names are singers' at all.
    const known = new Map<string, number>();
    for (const row of rows) {
      const form = flatTitle(row.artist);
      known.set(form, (known.get(form) ?? 0) + 1);
      if (++steps % (atOnce * 5) === 0) yield;
    }
    // One singer's names in two scripts, the pairs seen most often first: "TWICE" is 트와이스, not 나연(TWICE).
    const pairs = new Map<string, { a: string; b: string; n: number }>();
    const same = (first: string, second: string) => {
      const [a, b] = [flatTitle(first), flatTitle(second)];
      if (!a || !b || a === b) return;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      const pair = pairs.get(key) ?? { a, b, n: 0 };
      pair.n += 1;
      pairs.set(key, pair);
    };
    for (const row of rows) {
      if ((known.get(flatTitle(row.artist)) ?? 0) < 2 && (known.get(flatTitle(row.title)) ?? 0) >= KNOWN_SINGER) [row.title, row.artist] = [row.artist, row.title];
      for (const [a, b] of pairsInArtist(row.artist)) same(a, b);
      if (row.translated && nameScript(row.translated.artist) !== nameScript(row.artist)) same(row.artist, row.translated.artist);
      if (++steps % atOnce === 0) yield;
    }
    for (const [a, b] of KNOWN_NAMES) same(a, b);
    const head = new Map<string, string>();
    const headOf = (name: string): string => {
      let at = name;
      while (head.has(at)) at = head.get(at)!;
      return at;
    };
    const taken = new Map<string, Set<NameScript | null>>();
    const scripts = (name: string) => taken.get(headOf(name)) ?? new Set([nameScript(name)]);
    for (const { a, b } of [...pairs.values()].sort((x, y) => y.n - x.n)) {
      const [one, two] = [headOf(a), headOf(b)];
      if (one === two) continue;
      const [ofOne, ofTwo] = [scripts(a), scripts(b)];
      if ([...ofOne].some((script) => ofTwo.has(script))) continue;
      head.set(two, one);
      taken.set(one, new Set([...ofOne, ...ofTwo]));
    }
    yield;

    const named = new Map<number, Map<string, number>>();
    const singerAt = (name: string, several: boolean, counts: boolean): number => {
      const form = flatTitle(name);
      const key = headOf(form);
      let at = book.singerOf.get(key);
      if (at === undefined) {
        at = book.singers.push({ name, forms: [key], songs: [], several }) - 1;
        book.singerOf.set(key, at);
      }
      const singer = book.singers[at]!;
      if (!several) singer.several = false;
      if (!singer.forms.includes(form)) {
        singer.forms.push(form);
        book.singerOf.set(form, at);
      }
      if (counts) {
        const names = named.get(at) ?? new Map<string, number>();
        // The Hangul name where there is one: that is what the book is read by.
        names.set(name, (names.get(name) ?? 0) + (/\p{Script=Hangul}/u.test(name) ? 1000 : 1));
        named.set(at, names);
      }
      return at;
    };

    // What the titles have in brackets, by the names it stands behind.
    const behind = new Map<string, { all: Set<string>; of: Map<string, Set<string>> }>();
    const nameOf = (title: string) => flatTitle(title.replace(BRACKETS, ' ')) || flatTitle(title);
    for (const row of rows) {
      row.forms = [...new Set([...songForms(row.title), ...(row.translated ? songForms(row.translated.title) : [])])].filter(Boolean);
      const [name, singer] = [nameOf(row.title), nameOf(row.artist)];
      for (const form of row.forms) {
        if (form === name) continue;
        const seen = behind.get(form) ?? { all: new Set(), of: new Map() };
        seen.all.add(name);
        seen.of.set(singer, (seen.of.get(singer) ?? new Set()).add(name));
        behind.set(form, seen);
      }
      if (++steps % atOnce === 0) yield;
    }
    const tells = (form: string, { title, artist }: Row): boolean => {
      const seen = form === nameOf(title) ? undefined : behind.get(form);
      return !seen || (seen.all.size < NOT_A_NAME.ofAll && (seen.of.get(nameOf(artist))?.size ?? 0) < NOT_A_NAME.ofOne);
    };

    const songAt = new Map<string, number>();
    for (const row of rows) {
      const { entry, title, artist, plain } = row;
      const singers = new Set<number>();
      const outer = artist.replace(BRACKETS, ' ').replace(/\s+/gu, ' ').trim() || artist;
      const names = outer.split(SEPARATE).map((name) => name.trim()).filter((name) => flatTitle(name));
      if (names.length > 1) singers.add(singerAt(outer, true, false));
      for (const name of names) singers.add(singerAt(name, false, true));
      const own = [...singers];
      // What stands in brackets: another spelling, or the group.
      const plainForms = new Set([flatTitle(outer), ...names.map(flatTitle)]);
      for (const form of singerForms(artist)) if (!plainForms.has(form)) singers.add(singerAt(form, false, false));
      const forms = row.forms.filter((form) => tells(form, row));
      if (singers.size === 0 || forms.length === 0) continue;
      const keys = [...singers].flatMap((singer) => forms.map((form) => `${singer}|${form}`));
      let at = keys.map((key) => songAt.get(key)).find((found) => found !== undefined);
      const rank = (order.get(entry.channelId) ?? makers.length) + (plain ? 0 : 100);
      if (at === undefined) at = book.songs.push({ title, artist, keys: '|', singers: [], own: [], videos: [], makers: 0, views: 0, order: rank }) - 1;
      const song = book.songs[at]!;
      song.views += entry.views ?? 0;
      for (const key of keys) if (!songAt.has(key)) songAt.set(key, at);
      for (const form of forms) if (!song.keys.includes(`|${form}|`)) song.keys += `${form}|`;
      for (const singer of singers) {
        if (song.singers.includes(singer)) continue;
        song.singers.push(singer);
        book.singers[singer]!.songs.push(at);
      }
      for (const singer of own) if (!song.own.includes(singer)) song.own.push(singer);
      if (rank < song.order) Object.assign(song, { title, artist, order: rank });
      // Ordinary tracks first, each in the order the channels were read.
      if (plain) song.videos.splice(song.makers++, 0, entry.videoId);
      else song.videos.push(entry.videoId);
      if (++steps % atOnce === 0) yield;
    }
    for (const [at, names] of named) book.singers[at]!.name = [...names].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]![0];
    for (const song of book.songs) {
      book.initials.songs.push(`|${choseongOf(song.title)}`);
      if (++steps % atOnce === 0) yield;
    }
    for (const singer of book.singers) {
      book.initials.singers.push(singer.several ? '' : `|${choseongOf(singer.name)}|`);
      if (++steps % atOnce === 0) yield;
    }
    return book;
  }

  /** Today's popularity chart: its songs stand first, in its order, wherever songs are listed. `spellings`: a singer's other names. */
  rank(chart: readonly ChartSong[], spellings: (name: string) => readonly string[] = () => []): void {
    const ranks = new Map<number, number>();
    for (const { rank, title, artist } of chart) {
      const names = [artist, ...artist.split(SEPARATE), ...spellings(artist)].flatMap((name) => [flatTitle(name), ...singerForms(name)]);
      const singers = new Set(names.flatMap((name) => this.singerOf.get(name) ?? []));
      const forms = songForms(title).filter(Boolean);
      for (const singer of singers)
        for (const at of this.singers[singer]!.songs)
          if (forms.some((form) => this.songs[at]!.keys.includes(`|${form}|`))) ranks.set(at, Math.min(rank, ranks.get(at) ?? rank));
    }
    this.ranks = ranks;
  }

  /** How many songs of the chart the book has. */
  get ranked(): number {
    return new Set(this.ranks.values()).size;
  }

  /** The videos of a song of the book, ordinary tracks first. */
  videosOf({ title, artist }: BookSong): string[] {
    return this.songs.find((song) => song.title === title && song.artist === artist)?.videos ?? [];
  }

  search(text: string): BookAnswer | null {
    const words = text.normalize('NFKC').replace(WORDS_BESIDE, ' ').trim().split(/\s+/u).filter((word) => flatTitle(word));
    const query = words.join(' ');
    const answer = (part: Partial<BookAnswer>): BookAnswer => ({ query: text, singer: null, singers: [], songs: [], songCount: 0, exact: false, ...part });
    if (isChoseongQuery(query)) return this.byInitials(choseongOf(query), answer);
    const key = flatTitle(query);
    if (!key) return null;

    const at = this.singerOf.get(key);
    const exact: number[] = [];
    const begins: number[] = [];
    const holds: number[] = [];
    // A few letters inside a longer Latin word say nothing ("god" in "Gimme that hotdog").
    const inside = /^[a-z0-9]+$/.test(key) ? key.length >= 5 : key.length >= 2;
    this.songs.forEach((song, i) => {
      if (song.keys.includes(`|${key}|`)) exact.push(i);
      else if (song.keys.includes(`|${key}`)) begins.push(i);
      else if (inside && song.keys.includes(key)) holds.push(i);
    });

    if (words.length > 1 && at === undefined && exact.length === 0) {
      const both = this.byBoth(words);
      if (both.length > 0) return answer({ ...this.list(both), exact: both.length === 1 });
    }
    const found = [...this.sorted(exact), ...this.sorted(begins), ...this.sorted(holds)];
    const singers = this.singers
      .filter((singer, i) => i !== at && !singer.several && singer.forms.some((form) => form.startsWith(key) || (inside && form.includes(key))))
      .sort((a, b) => b.songs.length - a.songs.length)
      .slice(0, SINGERS_SHOWN)
      .map(({ name, songs }) => ({ name, count: songs.length }));
    if (at === undefined && found.length === 0 && singers.length === 0) return null;
    return answer({ singer: at === undefined ? null : this.ofSinger(at), singers, ...this.list(found) });
  }

  private ofSinger(at: number): BookAnswer['singer'] {
    const { name, songs } = this.singers[at]!;
    // Songs of a member alone, or with a member as a guest, come after the singer's own.
    const own = (i: number) => this.songs[i]!.own.includes(at);
    const sorted = this.sorted(songs);
    const theirs = sorted.filter(own);
    return { name, count: songs.length, own: theirs.length || songs.length, songs: this.list([...theirs, ...sorted.filter((i) => !own(i))]).songs };
  }

  /** "아이유 좋은날", "좋은 날 아이유": a singer's name at one end, the song's (or its beginning) at the other. */
  private byBoth(words: readonly string[]): number[] {
    for (const whole of [true, false]) {
      const found = new Set<number>();
      for (let cut = 1; cut < words.length; cut += 1) {
        const [front, back] = [flatTitle(words.slice(0, cut).join('')), flatTitle(words.slice(cut).join(''))];
        for (const [singer, song] of [[front, back], [back, front]] as const) {
          const at = this.singerOf.get(singer);
          if (at !== undefined) for (const i of this.singers[at]!.songs) if (this.songs[i]!.keys.includes(whole ? `|${song}|` : `|${song}`)) found.add(i);
        }
      }
      if (found.size > 0) return this.sorted([...found]);
    }
    return [];
  }

  private byInitials(key: string, answer: (part: Partial<BookAnswer>) => BookAnswer): BookAnswer | null {
    if (key.length < 2) return null;
    const { songs, singers } = this.initials;
    const found = songs.flatMap((initials, i) => (initials.startsWith(`|${key}`) ? [i] : []));
    const named = singers.flatMap((initials, i) => (initials.startsWith(`|${key}`) ? [{ whole: initials === `|${key}|`, singer: this.singers[i]! }] : []));
    if (found.length === 0 && named.length === 0) return null;
    return answer({
      singers: named
        .sort((a, b) => Number(b.whole) - Number(a.whole) || b.singer.songs.length - a.singer.songs.length)
        .slice(0, SINGERS_SHOWN)
        .map(({ singer }) => ({ name: singer.name, count: singer.songs.length })),
      ...this.list(this.sorted(found)),
    });
  }

  /** The most popular first: today's chart, then what is watched most, then what most makers recorded. */
  private sorted(songs: readonly number[]): number[] {
    const rank = (at: number) => this.ranks.get(at) ?? Number.MAX_SAFE_INTEGER;
    return [...songs].sort((a, b) => rank(a) - rank(b) || this.songs[b]!.views - this.songs[a]!.views || this.songs[b]!.makers - this.songs[a]!.makers || (this.songs[a]!.title < this.songs[b]!.title ? -1 : 1));
  }

  private list(songs: readonly number[]): { songs: BookSong[]; songCount: number } {
    return { songs: songs.slice(0, SONGS_SHOWN).map((i) => ({ title: this.songs[i]!.title, artist: this.songs[i]!.artist })), songCount: songs.length };
  }
}
