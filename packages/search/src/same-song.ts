import { normalizeText } from '@gk/shared-types';
import { readOnce, tokenize } from './text';

/**
 * D-233 — is this video of that song? The only place that says so: the popularity chart, karaoke
 * videos looked for, dances and music videos all ask here. A title is cut where names end (dashes,
 * bars, brackets, quotes, the singer's name, words such as "dance cover" or "노래방"), and one of the
 * pieces must be the song's whole name; the singer must be named beside it. So "Oh My" is not found
 * in "OH MY GIRL - Liar Liar", nor "비" in "비행기 - 거북이", and "COOL(쿨)" is the singer "쿨".
 */
export interface SongName {
  title: string;
  artist: string;
}
export interface TitledVideo {
  title: string;
  channelTitle?: string;
}
/** A name's known spellings in other scripts. */
export type Spellings = (name: string) => readonly string[];

const BRACKETED = /[([{（［【〈《<「『]([^()[\]{}（）［］【】〈〉《》<>「」『』]*)[)\]}）］】〉》>」』]/gu;
/** Said of the song, not its name: where it is from, who else is in it, which recording. */
const REMARK = /드라마|영화|웹툰|예능|뮤지컬|주제가|삽입곡|ドラマ|映画|主題歌|アニメ|(?<![a-z])(?:ost|feat|ft|prod|narr|with|ver|version|remix|remaster(?:ed)?|live|inst|mr|from)(?![a-z])|버전|버젼|\d{3,}/iu;
const FEATURED = /[\s(（[]*(?<![a-z])(?:feat|ft|prod|narr)(?![a-z])\.?.*$/iu;
/** Words that stand beside a name and are no part of it. A name made of them is still found whole. */
const BESIDE = new Set(
  ('color coded easy playlist teaser challenge fullcam cam onetake kpop intro performance stage visualizer 챌린지 풀캠 코인노래방 일반인노래방 일반인 가라오케 karaoke karaoké instrumental inst mr lyrics lyric pop ver version by covered cover covers dance dancer dancing practice choreography choreo mirror mirrored mode tutorial fancam official mv m v video audio full hd 4k 60fps fps ' +
    '노래방 반주 반주기 가사 악보 원키 고음질 고퀄리티 커버 댄스 댄스커버 커버댄스 안무 안무영상 안무커버 안무가 거울 거울모드 모드 연습 완곡 풀버전 버전 인 인안무 솔로댄스 직캠 カラオケ 歌詞 伴奏 ダンス 反転 踊ってみた ニンニン ダンスカバー 커버안무 배우기 영상 음원').split(' '),
);

/** "정승환 - 입춘 (원곡 한로로)": sung by another, who is named here is not the singer of this recording. */
const SUNG_BEFORE_BY = /[([|]\s*원곡\s*(?:가수|자)?(?:\s*[:-]\s*|\s+)(?!\s|mr|ar|반주|노래방|가사|\+)[^)\]|]*/giu;

/** A title with nothing but its letters and digits: a list of many is first looked through by it. */
export const flatTitle = (text: string): string => squash(text);
const squash = (text: string): string => normalizeText(text).replace(/[^\p{L}\p{N}]+/gu, '');
const joined = (words: readonly string[]): string => words.join('').replace(/[^\p{L}\p{N}]+/gu, '');
const lettersIn = (form: string): number => Array.from(form).length;

/** Without its brackets, also those inside others: "그대만 있다면(여름날우리 X 너드커넥션(Nerd Connection))". */
function withoutBrackets(text: string): string {
  const next = text.replace(BRACKETED, ' ');
  return next === text ? text : withoutBrackets(next);
}

/** The ways one name may be written: "빌려 온 고양이 (Do the Dance)" → both; remarks left out. */
function forms(name: string, shortest: number, split?: RegExp): string[] {
  const text = name.normalize('NFKC').replace(FEATURED, '');
  const outer = withoutBrackets(text);
  const out = new Set<string>();
  const add = (part: string, least: number) => {
    const form = squash(part);
    if (lettersIn(form) >= (/^[a-z0-9]+$/.test(form) ? least : Math.min(least, 2))) out.add(form);
  };
  add(outer, 1);
  for (const part of split ? outer.split(split) : []) add(part, 2);
  // A bracket in front is a part of the name ("(여자)아이들"), one behind it another way to write it.
  if (/^\s*[([]/u.test(text)) add(text, 1);
  else for (const [, inside = ''] of text.matchAll(BRACKETED)) if (!REMARK.test(inside)) for (const part of split ? inside.split(split) : [inside]) add(part, shortest);
  if (out.size === 0) add(name, 1);
  return [...out];
}

/** A short Latin word in brackets behind a song's name is most often a remark ("My Love(And)"). */
export const songForms = (title: string): string[] => forms(title, 4);
const SINGERS = /[,&/·ㆍ・+×]|\s(?:x|and)\s/iu;
export const singerForms = (artist: string): string[] => forms(artist, 1, SINGERS);

/** The pieces of a title between its marks, each as its words. */
function pieces(title: string): string[][] {
  const text = title
    .normalize('NFKC')
    .replace(/[\uFE00-\uFE0F\u200B-\u200D]/gu, '')
    .replace(/(?<![a-z])k[-\s]pop(?![a-z])/giu, 'kpop')
    .replace(/(?<![a-z])one[-\s]take(?![a-z])/giu, 'onetake')
    // A lone "l" or "I" drawn as a bar between two names.
    .replace(/\sl\s|\sI\s(?=\p{Script=Hangul})/gu, ' | ');
  const out: string[][] = [];
  const cut = (part: string) => {
    // Halves around spaced marks first; "A/B" and "A: B" without spaces may be one name or two.
    for (const half of part.split(/\s[-–—~]+\s?|[|｜‖ㅣㆍ│┃@#♬♪\p{Extended_Pictographic}_()[\]{}（）［］【】〈〉《》<>「」『』]|\s[/／]\s?|["“”'‘’`]{2}/u)) {
      const plain = half.replace(FEATURED, '');
      out.push(tokenize(plain));
      const finer = plain.split(/[/／:：]|[-–—](?=\s)/u);
      if (finer.length > 1) out.push(...finer.map((one) => tokenize(one)));
    }
  };
  let outer = text;
  for (const [whole, inside = ''] of text.matchAll(BRACKETED)) {
    outer = outer.replace(whole, REMARK.test(inside) ? ' ' : ' | ');
    if (!REMARK.test(inside) || /^\s*[^\s]+\s*$/u.test(inside)) cut(inside);
  }
  // "모든 날, 모든 순간 (Every Day)": also what stands before the bracket and after it together.
  cut(outer);
  cut(withoutBrackets(text));
  // Quoted names; an apostrophe inside a word opens none ("I CAN'T").
  for (const [, , inside = ''] of text.matchAll(/(["“”‘’'`])(?<![\p{L}\p{N}]['‘’`])([^"“”]+?)["“”‘’'`](?![\p{L}\p{N}])/gu)) cut(inside);
  return out.filter((words) => words.length > 0);
}

/** Where the words of a name stand in `words` one after another, as [from, to) pairs; also written together or apart. */
function runs(words: readonly string[], name: string): Array<[number, number]> {
  const found: Array<[number, number]> = [];
  for (let from = 0; from < words.length; from += 1) {
    let text = '';
    for (let to = from; to < words.length && text.length < name.length; to += 1) {
      text += joined([words[to]!]);
      if (text === name) found.push([from, to + 1]);
    }
  }
  return found;
}

const HANGUL = /\p{Script=Hangul}/u;
/** "3인안무", "1절", "5members", "2020": counts and years beside a name. */
const COUNT = /^\d+(?:인|인조|명|명안무|인안무|인버전|절|members?)?$/u;

/**
 * The piece as it is; without the singer's names; without the words that stand beside names; and
 * cut where Hangul meets another script, as both spellings are often written in a row
 * ("Lucky Girl Syndrome 럭키걸신드롬", "LIAR LIAR라이어 라이어"). A word of the song's own name (`own`:
 * "POP!") is never one that stands beside it. Within one script nothing is cut, so a part of a longer name is never taken for a name.
 */
function parts(words: readonly string[], singers: readonly string[], own: ReadonlySet<string> = new Set(), channel = '', names: readonly string[] = []): string[] {
  const out = new Set<string>([joined(words)]);
  const cutAt = (list: readonly string[], cut: (word: string, at: number) => boolean): string[][] => {
    const groups: string[][] = [[]];
    list.forEach((word, i) => (cut(word, i) ? groups.push([]) : groups[groups.length - 1]!.push(word)));
    return groups.filter((group) => group.length > 0);
  };
  // Where the song's own name carries the singer's ("like JENNIE"), that is no singer beside it.
  const named = new Set(names.flatMap((name) => (singers.some((singer) => name !== singer && name.includes(singer)) ? runs(words, name) : [])).flatMap(([from, to]) => Array.from({ length: to - from }, (_, i) => from + i)));
  const singing = new Set<number>();
  for (const singer of singers) for (const [from, to] of runs(words, singer)) for (let i = from; i < to; i += 1) if (!named.has(i)) singing.add(i);
  for (const group of cutAt(words, (_, i) => singing.has(i))) {
    out.add(joined(group));
    for (const name of cutAt(group, (word) => !own.has(word) && (BESIDE.has(word) || COUNT.test(word)))) {
      out.add(joined(name));
      // "ELEVEN Lisa Rhee Dance Cover" by the channel "imlisarhee".
      for (let at = 1; at < name.length; at += 1) {
        const last = joined(name.slice(at));
        if (lettersIn(last) >= 4 && channel.includes(last)) out.add(joined(name.slice(0, at)));
      }
      const scripts: string[][] = [];
      let hangul: boolean | null = null;
      for (const word of name.flatMap((one) => one.match(/\p{Script=Hangul}+|[^\p{Script=Hangul}]+/gu) ?? [])) {
        if (/^\d+$/.test(word) && scripts.length > 0) scripts[scripts.length - 1]!.push(word);
        else {
          if (HANGUL.test(word) !== hangul) scripts.push([]);
          hangul = HANGUL.test(word);
          scripts[scripts.length - 1]!.push(word);
        }
      }
      if (scripts.length > 1) for (const one of scripts) if (lettersIn(joined(one)) > 1) out.add(joined(one));
    }
  }
  return [...out];
}

const withSpellings = (names: readonly string[], raw: string, other: Spellings): string[] => {
  const outer = withoutBrackets(raw).trim();
  return [...new Set([...names, ...[raw, outer, ...outer.split(SINGERS)].flatMap((name) => (name.trim() ? other(name.trim()) : [])).map(squash)])].filter((form) => form !== '');
};

export interface SongReading {
  /** The song's whole name is a piece of the title. */
  title: boolean;
  /** Its singer is named, in the title or by the channel. */
  singer: boolean;
  /** Letters of the longest way its name is written there. */
  letters: number;
}

/** How a song and its singer may be written, as `flatTitle` writes titles. */
export function songNames(song: SongName, other: Spellings = () => []): { titles: string[]; singers: string[] } {
  return { titles: withSpellings(songForms(song.title), song.title, other), singers: withSpellings(singerForms(song.artist), song.artist, other) };
}

/** One title is held against thousands of songs, one after another. */
const piecesOnce = readOnce(pieces, 200);

/** What the title (and the channel's name) say of the song. */
export function readsSong(video: TitledVideo, song: SongName, other: Spellings = () => []): SongReading {
  const told = video.title.normalize('NFKC').replace(SUNG_BEFORE_BY, ' | ');
  const { titles: names, singers } = songNames(song, other);
  const all = piecesOnce(told);
  const own = new Set(tokenize(song.title));
  const wholes = all.map((words) => parts(words, singers, own, squash(video.channelTitle ?? ''), names));
  const inTitle = singers.some((singer) => (lettersIn(singer) > 1 ? all.some((words) => runs(words, singer).length > 0) : wholes.some((set) => set.includes(singer))));
  const channel = tokenize(video.channelTitle ?? '');
  const singer = inTitle || singers.some((one) => lettersIn(one) > 1 && runs(channel, one).length > 0);
  const read = names.filter((name) => {
    if (!singers.includes(name)) return wholes.some((set) => set.includes(name));
    // Named as its singer is ("IZNA" by izna): the title must say the name twice.
    return runs(tokenize(told), name).length > 1;
  });
  return { title: read.length > 0, singer, letters: Math.max(0, ...read.map(lettersIn)) };
}

/** The video is of this very song: its whole name and its singer are both told. */
export function sameSong(video: TitledVideo, song: SongName, other?: Spellings): boolean {
  const reading = readsSong(video, song, other);
  return reading.title && reading.singer;
}

/**
 * The names a title may be giving a song, for looking the song up in a list of many; `sameSong`
 * decides among what comes back.
 */
export function titleNames(title: string): string[] {
  const names = new Set(pieces(title).flatMap((words) => parts(words, [])));
  return [...names].filter((name) => lettersIn(name) >= 2 && name.length <= 60 && !BESIDE.has(name) && !/^\d+$/.test(name));
}
