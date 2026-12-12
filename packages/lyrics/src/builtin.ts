import type { LyricsDocument } from './types';

/**
 * Lyrics shipped with the app. Only songs whose words are in the public domain: traditional
 * songs without a known author, and authors who died long enough ago for copyright to have
 * expired everywhere the service is meant to run. Nothing else may be added here — songs under
 * copyright need a licence and are registered by the operator (dashboard) or come from a
 * licensed provider.
 *
 * The texts were typed in by hand; see docs/KNOWN_ISSUES.md (proofreading by native speakers).
 */
export interface BuiltinSong {
  id: string;
  title: string;
  /** Other names of the song (romanised, translated); used to recognise it by its title. */
  names: readonly string[];
  artist: string;
  language: string;
  /** Who wrote the words and why they are free to show. */
  attribution: string;
  /** Verses separated by an empty line. Japanese lines carry readings (故郷《ふるさと》). */
  text: string;
}

export const BUILTIN_SONGS: readonly BuiltinSong[] = [
  {
    id: 'builtin:arirang',
    title: '아리랑',
    names: ['arirang', '본조 아리랑', 'アリラン', '阿里郎'],
    artist: '한국 민요',
    language: 'ko',
    attribution: '한국 전통 민요 (본조 아리랑) · 저작권 소멸 / Korean traditional folk song · public domain',
    text: `아리랑 아리랑 아라리요
아리랑 고개로 넘어간다
나를 버리고 가시는 님은
십리도 못가서 발병난다

아리랑 아리랑 아라리요
아리랑 고개로 넘어간다
청천하늘엔 잔별도 많고
우리네 가슴엔 희망도 많다`,
  },
  {
    id: 'builtin:amazing-grace',
    title: 'Amazing Grace',
    names: ['어메이징 그레이스', 'アメイジング・グレイス', '奇异恩典'],
    artist: 'Traditional hymn',
    language: 'en',
    attribution: 'Words: John Newton (1725–1807), published 1779 · public domain',
    text: `Amazing grace! How sweet the sound
That saved a wretch like me!
I once was lost, but now am found;
Was blind, but now I see.

'Twas grace that taught my heart to fear,
And grace my fears relieved;
How precious did that grace appear
The hour I first believed.

Through many dangers, toils and snares,
I have already come;
'Tis grace hath brought me safe thus far,
And grace will lead me home.`,
  },
  {
    id: 'builtin:auld-lang-syne',
    title: 'Auld Lang Syne',
    names: ['올드 랭 사인'],
    artist: 'Traditional (Scotland)',
    language: 'en',
    attribution: 'Words: Robert Burns (1759–1796), 1788 · public domain',
    text: `Should auld acquaintance be forgot,
And never brought to mind?
Should auld acquaintance be forgot,
And auld lang syne?

For auld lang syne, my dear,
For auld lang syne,
We'll tak a cup o' kindness yet,
For auld lang syne.`,
  },
  {
    id: 'builtin:twinkle-twinkle',
    title: 'Twinkle Twinkle Little Star',
    names: ['twinkle twinkle', 'the star'],
    artist: 'Nursery rhyme',
    language: 'en',
    attribution: 'Words: Jane Taylor (1783–1824), "The Star", 1806 · public domain',
    text: `Twinkle, twinkle, little star,
How I wonder what you are!
Up above the world so high,
Like a diamond in the sky.
Twinkle, twinkle, little star,
How I wonder what you are!`,
  },
  {
    id: 'builtin:sakura-sakura',
    title: 'さくらさくら',
    names: ['さくら さくら', 'sakura sakura', '사쿠라 사쿠라'],
    artist: '日本古謡',
    language: 'ja',
    attribution: '日本古謡（歌詞は1888年『箏曲集』版）· 著作権消滅 / Japanese traditional song, words as published in 1888 · public domain',
    text: `さくら さくら
弥生《やよい》の空《そら》は
見渡《みわた》す限《かぎ》り
霞《かすみ》か雲《くも》か
匂《にお》いぞ｜出ずる《いずる》
｜いざや《いざや》 ｜いざや《いざや》
見《み》にゆかん`,
  },
  {
    id: 'builtin:furusato',
    title: 'ふるさと',
    names: ['故郷', 'furusato', '후루사토'],
    artist: '文部省唱歌',
    language: 'ja',
    attribution: '作詞: 高野辰之 (1876–1947)、1914年 · 著作権消滅 / Words: Takano Tatsuyuki, 1914 · public domain',
    text: `兎《うさぎ》｜追いし《おいし》 かの山《やま》
小鮒《こぶな》｜釣りし《つりし》 かの川《かわ》
夢《ゆめ》は今《いま》も めぐりて
忘《わす》れがたき 故郷《ふるさと》

如何《いか》にいます 父母《ちちはは》
｜恙なしや《つつがなしや》 ｜友がき《ともがき》
雨《あめ》に風《かぜ》に つけても
｜思いいずる《おもいいずる》 故郷《ふるさと》

志《こころざし》を はたして
いつの日《ひ》にか ｜帰らん《かえらん》
山《やま》はあおき 故郷《ふるさと》
水《みず》は清《きよ》き 故郷《ふるさと》`,
  },
  {
    id: 'builtin:molihua',
    title: '茉莉花',
    names: ['mo li hua', 'molihua', 'jasmine flower', '모리화'],
    artist: '中国民歌',
    language: 'zh',
    attribution: '中国传统民歌（清代流传的歌词）· 公有领域 / Chinese traditional folk song, words handed down from the Qing era · public domain',
    text: `好一朵茉莉花
好一朵茉莉花
满园花草香也香不过它
我有心采一朵戴
又怕看花的人儿骂`,
  },
];

function toDocument(song: BuiltinSong): LyricsDocument {
  return {
    id: song.id,
    title: song.title,
    artist: song.artist,
    language: song.language,
    synced: false,
    lines: song.text.split('\n').map((text) => ({ timeMs: null, text: text.trim() })),
    source: { kind: 'builtin', rights: 'public-domain', attribution: song.attribution },
  };
}

const DOCUMENTS = new Map(BUILTIN_SONGS.map((song) => [song.id, toDocument(song)]));

export function builtinLyrics(id: string): LyricsDocument | null {
  return DOCUMENTS.get(id) ?? null;
}

export function listBuiltinLyrics(): LyricsDocument[] {
  return [...DOCUMENTS.values()];
}

/** Words that describe a recording rather than name a song or a performer. */
const GENERIC = new Set([
  'karaoke', '노래방', 'カラオケ', '卡拉ok', 'ktv', 'mr', 'inst', 'instrumental', '반주', '伴奏', 'lyrics', 'lyric', '가사', '歌詞', '歌词',
  'official', 'video', 'mv', 'audio', 'ver', 'version', 'hd', '4k', 'tj', 'ky', '금영', '태진',
  'traditional', 'trad', 'folk', 'song', 'songs', 'hymn', 'nursery', 'rhyme', 'kids', 'children', 'scotland', 'scottish', 'english',
  '민요', '전통', '한국', '동요', '찬송가', 'korean', 'korea', 'japanese', 'japan', 'chinese', 'china',
  '童謡', '唱歌', '文部省唱歌', '民謡', '日本', '古謡', '日本古謡', '民歌', '中国', '中国民歌', '中國',
]);

/** Lower case, no brackets with their content, no generic words, no spaces or punctuation. */
function essence(value: string): string {
  const withoutBrackets = value.normalize('NFKC').toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]|【[^】]*】|「[^」]*」|〔[^〕]*〕/g, ' ');
  return withoutBrackets
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '' && !GENERIC.has(word))
    .join('');
}

const BY_NAME = new Map<string, BuiltinSong>();
for (const song of BUILTIN_SONGS) for (const name of [song.title, ...song.names]) BY_NAME.set(essence(name), song);

/**
 * Recognise a built-in song from the title (and performer) of a video. Deliberately strict:
 * the title must be the song's name and nothing else, and a named performer rules the match out
 * — a pop song that happens to be called "Sakura" must never get the folk song's words.
 *
 * Video titles are written both ways round ("Performer - Song" and "Song - Performer"), so the
 * two parts can arrive swapped. Either way one part must be exactly the song's name and the
 * other must say nothing beyond generic words ("Traditional", "民歌", "Karaoke").
 */
export function findBuiltinLyrics(query: { title: string; artist?: string }): LyricsDocument | null {
  const title = essence(query.title);
  const artist = query.artist ? essence(query.artist) : '';
  if (title !== '' && artist !== '') return null;
  const song = BY_NAME.get(title !== '' ? title : artist);
  return song ? (DOCUMENTS.get(song.id) ?? null) : null;
}
