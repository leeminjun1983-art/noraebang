import type { BookAnswer, BookSong } from './api';
import { nameScript, pairsInArtist, type NameScript } from './aliases';
import { isKaraokeNotice } from './classify';
import type { ChartSong } from './chart';
import { compact, Lists, type Texts, TextsMaker } from './packed';
import { flatTitle, singerForms, songForms } from './same-song';
import { choseongOf, isChoseongQuery } from './suggest';
import { catalogNumber, isOrdinaryTrack, songVersion } from './versions';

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

/** KY's number of a song, as its machines have it: "(KY.9246)". Other makers' titles tell none, or one of their own. */
const numberIn = (title: string): number => Number(/^KY\.(\d+)$/u.exec(catalogNumber(title) ?? '')?.[1] ?? 0);
/** "9246", "금영 9246", "KY.9246번": a song's number was typed. */
const NUMBER = /^(?:금영|KY)?\.?\s*(\d{3,6})\s*번?$/iu;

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

const BAR = 124;
const hasHangul = (text: string): boolean => /\p{Script=Hangul}/u.test(text);

/** A maker's title, read. */
type Row = BookSong & { entry: BookEntry; plain: boolean; translated: BookSong | null; forms: string[] };

/** A song while the book is being made. */
interface Draft extends BookSong {
  /** "|좋은날|goodday|" */
  keys: string;
  /** Singers, each times two; one more for who sings it by their own name, not as the group a singer is of ("김태우(GOD)"). */
  singers: number[];
  views: number;
  /** Where its name came from: the lower, the better it reads. */
  order: number;
  /** KY's number, 0 for none, and whether the ordinary track told it. */
  ky: number;
  kyPlain: boolean;
}
interface DraftSinger {
  name: string;
  /** How often the name was seen, a Hangul one before all others: that is what the book is read by. */
  seen: number;
  /** Other names, where there are any, as often as each was seen. */
  others: Map<string, number> | null;
  forms: string;
  /** Several names written together ("청하, 창모"): found by that whole name only. */
  several: boolean;
}

/** What the book is when it is made: bytes, not objects. The live server has little room (see `packed`). */
interface Pages {
  songs: { title: Texts; artist: Texts; /** "|좋은날|goodday|" */ keys: Texts; initials: Texts; views: Float64Array; /** Ordinary tracks: how many makers have it. */ makers: Uint16Array; /** KY's numbers, 0 for none. */ numbers: Uint32Array; videos: Lists };
  singers: { name: Texts; forms: Texts; initials: Texts; several: Uint8Array; /** Times two; one more where they sing it by their own name. */ songs: Lists };
  ids: Texts;
}

export class SongBook {
  /** Place in today's popularity chart, by song. */
  private ranks = new Map<number, number>();

  private constructor(private readonly pages: Pages) {}

  get size(): { songs: number; singers: number } {
    return { songs: this.pages.songs.title.length, singers: this.pages.singers.several.reduce((count, several) => count + (several ? 0 : 1), 0) };
  }

  /**
   * Makes a book of the entries, a few at a time (the server is small: it goes on answering in
   * between). `read` gives the entries anew for each of the three readings, page by page, so that
   * they are never all in memory: the live server has room for little more than the book itself.
   * `makers`: the channels, those whose titles read best first.
   */
  static async make(read: () => AsyncIterable<readonly BookEntry[]> | Iterable<readonly BookEntry[]>, makers: readonly string[] = [], pause: () => Promise<void> = async () => undefined, atOnce = 200): Promise<SongBook> {
    const songs: Draft[] = [];
    const singers: DraftSinger[] = [];
    const singerOf = new Map<string, number>();
    const ids = new TextsMaker();
    /** By video: its song times two; one more for an ordinary track. */
    const tracks: number[] = [];
    const order = new Map(makers.map((id, i) => [id, i]));
    let steps = 0;
    const rest = async (every = atOnce) => {
      if (++steps % every === 0) await pause();
    };
    // Which names are singers' at all.
    const known = new Map<string, number>();
    for await (const entries of read())
      for (const entry of entries) {
        const song = bookSong(entry);
        if (song) {
          const form = compact(flatTitle(song.artist));
          known.set(form, (known.get(form) ?? 0) + 1);
        }
        await rest();
      }
    /** "GOD, YOUR MAMA AND ME - FLORIDA GEORGIA LINE/BACKSTREET BOYS": several singers stand where the song belongs, one of them well known, and not all before them are singers. */
    const severalBehind = (title: string, artist: string): boolean => {
      const parts = (text: string) => text.split(SEPARATE).map(flatTitle).filter(Boolean);
      const [ofTitle, ofArtist] = [parts(title), parts(artist)];
      return ofTitle.length > 1 && ofArtist.length > 1 && ofTitle.some((name) => name.length >= 4 && (known.get(name) ?? 0) >= KNOWN_SINGER) && ofArtist.some((name) => !known.has(name));
    };
    /** The song of an entry, turned round where its title is written the other way. */
    const songOf = (entry: BookEntry): Row | null => {
      const song = bookSong(entry);
      if (!song) return null;
      if ((known.get(flatTitle(song.artist)) ?? 0) < 2 && ((known.get(flatTitle(song.title)) ?? 0) >= KNOWN_SINGER || (SINGER_FIRST.has(entry.channelId) && severalBehind(song.title, song.artist)))) [song.title, song.artist] = [song.artist, song.title];
      const forms = [...new Set([...songForms(song.title), ...(song.translated ? songForms(song.translated.title) : [])])].filter(Boolean);
      return { ...song, entry, forms };
    };
    // One singer's names in two scripts, the pairs seen most often first: "TWICE" is 트와이스, not 나연(TWICE).
    const pairs = new Map<string, { a: string; b: string; n: number }>();
    const same = (first: string, second: string) => {
      const [a, b] = [compact(flatTitle(first)), compact(flatTitle(second))];
      if (!a || !b || a === b) return;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      const pair = pairs.get(key) ?? { a, b, n: 0 };
      pair.n += 1;
      pairs.set(key, pair);
    };
    // What the titles have in brackets, by the names it stands behind: as many of them as the limits ask for.
    const behind = new Map<string, string[]>();
    const nameOf = (title: string) => flatTitle(title.replace(BRACKETS, ' ')) || flatTitle(title);
    const seenBehind = (form: string, name: string, most: number) => {
      const names = behind.get(form);
      if (!names) behind.set(compact(form), [compact(name)]);
      else if (names.length < most && !names.includes(name)) names.push(compact(name));
    };
    for await (const entries of read())
      for (const entry of entries) {
        const row = songOf(entry);
        if (row) {
          for (const [a, b] of pairsInArtist(row.artist)) same(a, b);
          if (row.translated && nameScript(row.translated.artist) !== nameScript(row.artist)) same(row.artist, row.translated.artist);
          const name = nameOf(row.title);
          for (const form of row.forms) {
            if (form === name) continue;
            seenBehind(form, name, NOT_A_NAME.ofAll);
            seenBehind(`${form}|${nameOf(row.artist)}`, name, NOT_A_NAME.ofOne);
          }
        }
        await rest();
      }
    const tells = (form: string, { title, artist }: Row): boolean =>
      form === nameOf(title) || ((behind.get(form)?.length ?? 0) < NOT_A_NAME.ofAll && (behind.get(`${form}|${nameOf(artist)}`)?.length ?? 0) < NOT_A_NAME.ofOne);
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
    pairs.clear();
    await pause();

    const singerAt = (name: string, several: boolean, counts: boolean): number => {
      const form = compact(flatTitle(name));
      const key = headOf(form);
      let at = singerOf.get(key);
      if (at === undefined) {
        at = singers.push({ name: compact(name), seen: 0, others: null, forms: `|${key}|`, several }) - 1;
        singerOf.set(key, at);
      }
      const singer = singers[at]!;
      if (!several) singer.several = false;
      if (!singer.forms.includes(`|${form}|`)) {
        singer.forms = compact(`${singer.forms}${form}|`);
        singerOf.set(form, at);
      }
      if (counts) {
        const weight = hasHangul(name) ? 1000 : 1;
        if (singer.seen === 0) Object.assign(singer, { name: compact(name), seen: weight });
        else if (singer.name === name) singer.seen += weight;
        else {
          singer.others ??= new Map();
          const seen = singer.others.get(name);
          singer.others.set(seen === undefined ? compact(name) : name, (seen ?? 0) + weight);
        }
      }
      return at;
    };

    const songAt = new Map<string, number>();
    const add = ({ entry, title, artist, plain, forms: all, translated }: Row) => {
      const of = new Set<number>();
      const outer = artist.replace(BRACKETS, ' ').replace(/\s+/gu, ' ').trim() || artist;
      const names = outer.split(SEPARATE).map((name) => name.trim()).filter((name) => flatTitle(name));
      if (names.length > 1) of.add(singerAt(outer, true, false));
      for (const name of names) of.add(singerAt(name, false, true));
      const own = new Set(of);
      // What stands in brackets: another spelling, or the group.
      const plainForms = new Set([flatTitle(outer), ...names.map(flatTitle)]);
      for (const form of singerForms(artist)) if (!plainForms.has(form)) of.add(singerAt(form, false, false));
      const forms = all.filter((form) => tells(form, { entry, title, artist, plain, forms: all, translated }));
      if (of.size === 0 || forms.length === 0) return;
      const keys = [...of].flatMap((singer) => forms.map((form) => `${singer}|${form}`));
      let at = keys.map((key) => songAt.get(key)).find((found) => found !== undefined);
      const rank = (order.get(entry.channelId) ?? makers.length) + (plain ? 0 : 100);
      if (at === undefined) at = songs.push({ title: '', artist: '', keys: '|', singers: [], views: 0, order: Number.MAX_SAFE_INTEGER, ky: 0, kyPlain: false }) - 1;
      const song = songs[at]!;
      song.views += entry.views ?? 0;
      for (const key of keys) if (!songAt.has(key)) songAt.set(compact(key), at);
      const more = forms.filter((form) => !song.keys.includes(`|${form}|`));
      if (more.length > 0) song.keys = compact(`${song.keys}${more.join('|')}|`);
      // Made anew instead of added to: an array that grows takes room for many more.
      for (const singer of of) {
        const has = song.singers.find((link) => link >> 1 === singer);
        if (has === undefined) song.singers = [...song.singers, singer * 2 + (own.has(singer) ? 1 : 0)];
        else if (has % 2 === 0 && own.has(singer)) song.singers = song.singers.map((link) => (link === has ? has + 1 : link));
      }
      // KY's other versions (with a chorus, without the melody) carry the song's own number; the ordinary track's goes first.
      const ky = numberIn(entry.title);
      if (ky > 0 && (song.ky === 0 || (plain && !song.kyPlain))) Object.assign(song, { ky, kyPlain: plain });
      if (rank < song.order) Object.assign(song, { title: compact(title), artist: compact(artist), order: rank });
      ids.add(entry.videoId);
      tracks.push(at * 2 + (plain ? 1 : 0));
    };
    for await (const entries of read())
      for (const entry of entries) {
        const row = songOf(entry);
        if (row) add(row);
        await rest();
      }
    for (const done of [songAt, singerOf, known, behind, head, taken]) done.clear();

    const text = async <T>(from: readonly T[], of: (one: T) => string): Promise<Texts> => {
      const texts = new TextsMaker();
      for (const one of from) {
        texts.add(of(one));
        await rest();
      }
      return texts.done();
    };
    for (const singer of singers) if (singer.others) singer.name = [[singer.name, singer.seen] as const, ...singer.others].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]![0];
    const plain = new Uint16Array(songs.length);
    for (const track of tracks) if (track % 2 === 1) plain[track >> 1]! += 1;
    return new SongBook({
      songs: {
        title: await text(songs, (song) => song.title),
        artist: await text(songs, (song) => song.artist),
        keys: await text(songs, (song) => song.keys),
        initials: await text(songs, (song) => choseongOf(song.title)),
        views: Float64Array.from(songs, (song) => song.views),
        makers: plain,
        numbers: Uint32Array.from(songs, (song) => song.ky),
        // Ordinary tracks first, each in the order the channels were read.
        videos: new Lists(songs.length, (put) => {
          for (const wanted of [1, 0]) tracks.forEach((track, id) => track % 2 === wanted && put(track >> 1, id));
        }),
      },
      singers: {
        name: await text(singers, (singer) => singer.name),
        forms: await text(singers, (singer) => singer.forms),
        initials: await text(singers, (singer) => (singer.several ? '' : choseongOf(singer.name))),
        several: Uint8Array.from(singers, (singer) => (singer.several ? 1 : 0)),
        songs: new Lists(singers.length, (put) => songs.forEach((song, at) => song.singers.forEach((link) => put(link >> 1, at * 2 + (link % 2))))),
      },
      ids: ids.done(),
    });
  }

  /** The singer of exactly this name. */
  private singerOf(form: string): number | undefined {
    let at: number | undefined;
    if (form) this.pages.singers.forms.find(`|${form}|`, (singer) => (at ??= singer));
    return at;
  }

  private songsOf(singer: number): number[] {
    return Array.from(this.pages.singers.songs.of(singer), (link) => link >> 1);
  }

  /** Today's popularity chart: its songs stand first, in its order, wherever songs are listed. `spellings`: a singer's other names. */
  async rank(chart: readonly ChartSong[], spellings: (name: string) => readonly string[] = () => [], pause: () => Promise<void> = async () => undefined): Promise<void> {
    const ranks = new Map<number, number>();
    for (const { rank, title, artist } of chart) {
      const names = [artist, ...artist.split(SEPARATE), ...spellings(artist)].flatMap((name) => [flatTitle(name), ...singerForms(name)]);
      const singers = new Set([...new Set(names)].flatMap((name) => this.singerOf(name) ?? []));
      const forms = songForms(title).filter(Boolean);
      for (const singer of singers)
        for (const at of this.songsOf(singer)) {
          const keys = this.pages.songs.keys.at(at);
          if (forms.some((form) => keys.includes(`|${form}|`))) ranks.set(at, Math.min(rank, ranks.get(at) ?? rank));
        }
      await pause();
    }
    this.ranks = ranks;
  }

  /** How many songs of the chart the book has. */
  get ranked(): number {
    return new Set(this.ranks.values()).size;
  }

  /** The videos of a song of the book, ordinary tracks first. */
  videosOf({ title, artist }: BookSong): string[] {
    const { songs, ids } = this.pages;
    let at: number | undefined;
    songs.title.find(`\n${title}\n`, (i) => {
      if (at === undefined && songs.artist.at(i) === artist) at = i;
    });
    return at === undefined ? [] : Array.from(songs.videos.of(at), (id) => ids.at(id));
  }

  search(text: string): BookAnswer | null {
    const words = text.normalize('NFKC').replace(WORDS_BESIDE, ' ').trim().split(/\s+/u).filter((word) => flatTitle(word));
    const query = words.join(' ');
    const answer = (part: Partial<BookAnswer>): BookAnswer => ({ query: text, singer: null, singers: [], songs: [], songCount: 0, exact: false, ...part });
    if (isChoseongQuery(query)) return this.byInitials(choseongOf(query), answer);
    const key = flatTitle(query);
    if (!key) return null;
    const typed = Number(NUMBER.exec(query)?.[1] ?? 0);

    const { songs, singers: names } = this.pages;
    const at = this.singerOf(key);
    // A few letters inside a longer Latin word say nothing ("god" in "Gimme that hotdog").
    const inside = /^[a-z0-9]+$/.test(key) ? key.length >= 5 : key.length >= 2;
    /** How well each that holds the words fits: 3 the very name, 2 begins with it, 1 holds it. */
    const fits = (texts: Texts): Map<number, number> => {
      const fit = new Map<number, number>();
      texts.find(inside ? key : `|${key}`, (i, before, behind) => {
        const begins = !inside || before === BAR;
        const good = begins ? (behind === BAR ? 3 : 2) : 1;
        if (good > (fit.get(i) ?? 0)) fit.set(i, good);
      });
      return fit;
    };
    const fit = fits(songs.keys);
    const [holds, begins, exact] = [1, 2, 3].map((good) => [...fit].flatMap(([i, is]) => (is === good ? [i] : []))) as [number[], number[], number[]];

    if (words.length > 1 && at === undefined && exact.length === 0) {
      const both = this.byBoth(words);
      if (both.length > 0) return answer({ ...this.list(both), exact: both.length === 1 });
    }
    const numbered = typed > 0 ? this.sorted([...this.pages.songs.numbers.keys()].filter((i) => this.pages.songs.numbers[i] === typed)) : [];
    const found = [...new Set([...numbered, ...this.sorted(exact), ...this.sorted(begins), ...this.sorted(holds)])];
    const singers = [...fits(names.forms).keys()]
      .filter((i) => i !== at && !names.several[i])
      .sort((a, b) => names.songs.count(b) - names.songs.count(a) || a - b)
      .slice(0, SINGERS_SHOWN)
      .map((i) => this.singer(i));
    if (at === undefined && found.length === 0 && singers.length === 0) return null;
    return answer({ singer: at === undefined ? null : this.ofSinger(at), singers, ...this.list(found) });
  }

  private singer(at: number): { name: string; count: number } {
    return { name: this.pages.singers.name.at(at), count: this.pages.singers.songs.count(at) };
  }

  private ofSinger(at: number): BookAnswer['singer'] {
    const links = [...this.pages.singers.songs.of(at)];
    // Songs of a member alone, or with a member as a guest, come after the singer's own.
    const [theirs, others] = [1, 0].map((own) => this.sorted(links.flatMap((link) => (link % 2 === own ? [link >> 1] : [])))) as [number[], number[]];
    return { ...this.singer(at), own: theirs.length || links.length, songs: this.list([...theirs, ...others]).songs };
  }

  /** "아이유 좋은날", "좋은 날 아이유": a singer's name at one end, the song's (or its beginning) at the other. */
  private byBoth(words: readonly string[]): number[] {
    for (const whole of [true, false]) {
      const found = new Set<number>();
      for (let cut = 1; cut < words.length; cut += 1) {
        const [front, back] = [flatTitle(words.slice(0, cut).join('')), flatTitle(words.slice(cut).join(''))];
        for (const [singer, song] of [[front, back], [back, front]] as const) {
          const at = this.singerOf(singer);
          if (at !== undefined) for (const i of this.songsOf(at)) if (this.pages.songs.keys.at(i).includes(whole ? `|${song}|` : `|${song}`)) found.add(i);
        }
      }
      if (found.size > 0) return this.sorted([...found]);
    }
    return [];
  }

  private byInitials(key: string, answer: (part: Partial<BookAnswer>) => BookAnswer): BookAnswer | null {
    if (key.length < 2) return null;
    const { songs, singers } = this.pages;
    const found: number[] = [];
    songs.initials.find(`\n${key}`, (i) => found.push(i));
    const named: Array<{ whole: boolean; at: number }> = [];
    singers.initials.find(`\n${key}`, (at, _before, behind) => named.push({ whole: behind === 10, at }));
    if (found.length === 0 && named.length === 0) return null;
    return answer({
      singers: named
        .sort((a, b) => Number(b.whole) - Number(a.whole) || singers.songs.count(b.at) - singers.songs.count(a.at) || a.at - b.at)
        .slice(0, SINGERS_SHOWN)
        .map(({ at }) => this.singer(at)),
      ...this.list(this.sorted(found)),
    });
  }

  /** The most popular first: today's chart, then what is watched most, then what most makers recorded. */
  private sorted(songs: readonly number[]): number[] {
    const rank = (at: number) => this.ranks.get(at) ?? Number.MAX_SAFE_INTEGER;
    const { title, views, makers } = this.pages.songs;
    // Titles are read only once, and only where there is more than one song.
    const titles = new Map(songs.length > 1 ? songs.map((at) => [at, title.at(at)]) : []);
    return [...songs].sort((a, b) => rank(a) - rank(b) || views[b]! - views[a]! || makers[b]! - makers[a]! || (titles.get(a)! < titles.get(b)! ? -1 : 1));
  }

  private list(songs: readonly number[]): { songs: BookSong[]; songCount: number } {
    const { title, artist, numbers } = this.pages.songs;
    return { songs: songs.slice(0, SONGS_SHOWN).map((i) => ({ title: title.at(i), artist: artist.at(i), ...(numbers[i] ? { ky: numbers[i] } : {}) })), songCount: songs.length };
  }
}
