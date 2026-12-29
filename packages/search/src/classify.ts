import { catalogNumber, versionOfRemark } from './versions';
import { normalizeText, type VideoKind } from '@gk/shared-types';
import { containsKeyword, tokenize } from './text';
import type { KeywordProfile, RawVideo, SearchRules, TrustedChannel } from './types';

/**
 * Words that mark a karaoke / backing-track video, across languages. Only unambiguous words are
 * listed here ("MR", "beat" or "pista" also occur in ordinary song titles); country profiles add
 * the local ones for their own users.
 */
export const KARAOKE_MARKERS: readonly string[] = [
  'karaoke', 'karaoké', 'karaokê', 'instrumental', 'inst', 'off vocal', 'backing track', 'minus one', 'sing along', 'singalong', 'videoke',
  '노래방', '반주', '엠알',
  'カラオケ', 'オフボーカル',
  '伴奏', 'ktv', '卡拉ok',
  'караоке', 'минусовка',
  'คาราโอเกะ', 'كاريوكي', 'tanpa vokal', 'altyapı', 'base musicale',
];

export const LYRICS_MARKERS: readonly string[] = [
  'lyrics', 'lyric', 'lyric video', 'with lyrics', '가사', '歌詞', '歌词', 'letra', 'letras', 'paroles', 'lirik', 'lời bài hát', 'текст', 'şarkı sözleri', 'testo', 'songtext', 'เนื้อเพลง', 'كلمات',
];

export const OFFICIAL_MARKERS: readonly string[] = [
  'official video', 'official music video', 'official mv', 'official audio', 'music video', 'mv', 'm v', '뮤직비디오', '뮤비', 'ミュージックビデオ', '官方', '官方mv', 'video oficial', 'vídeo oficial', 'videoclip', 'clip officiel', 'offizielles video',
];

/**
 * Words of videos that are about a song but are not the song: reactions, teasers, interviews,
 * dance practice. Used only to keep such videos out of the start screen's popular list (YouTube's
 * music chart includes them); search results keep them. Covers and live clips are songs and stay.
 */
export const NOT_SONG_MARKERS: readonly string[] = [
  'reaction', 'teaser', 'trailer', 'interview', 'vlog', 'behind the scenes', 'making film', 'dance practice', 'dance break', 'performance video', 'unboxing',
  '리액션', '반응', '비하인드', '티저', '예고편', '인터뷰', '브이로그', '안무 연습', '메이킹',
  'ティザー', 'インタビュー', 'メイキング', 'ダンス練習', '予告編',
];

/** Whether a title says the video is about a song rather than the song ("… 주변 반응", "Dance Break"). */
export function isNotASong(title: string): boolean {
  const tokens = tokenize(title);
  const squashed = tokens.join('');
  return NOT_SONG_MARKERS.some((marker) => containsKeyword(tokens, squashed, marker));
}

/**
 * Words of covers and live recordings: still the song, but not what a karaoke user looks for first.
 * "Cover" and "live" alone are also song names ("Cover Me", "Live Forever"), so they count only in
 * brackets or in these phrases.
 */
export const COVER_LIVE_MARKERS: readonly string[] = [
  'cover by', 'covered by', 'cover ver', 'cover version', 'live session', 'live performance', 'live at', 'live from', 'live ver', 'live version', 'live clip', 'live stage', 'fancam', 'concert',
  '커버', '라이브', '직캠', '콘서트', '歌ってみた', 'ライブ', '翻唱', '现场', '現場',
];
const BRACKETED_COVER_LIVE = /[[(（【［][^\])）】］]*\b(?:cover|live)\b[^\])）】］]*[\])）】］]/i;

/** Words that, typed in the search, mean the person wants such videos (no pushing back then). */
const COVER_LIVE_QUERY_WORDS = ['cover', 'live', ...COVER_LIVE_MARKERS];

/**
 * How well a video serves singing (work order: the app is for karaoke), for ordering only:
 *  0 — the song (karaoke, lyrics, official video, other uploads of the song)
 *  1 — a cover or a live recording
 *  2 — about the song, not the song (teaser, behind the scenes, interview, dance practice …)
 * Words the person typed themselves are not held against a video ("아이유 라이브" finds live clips first).
 */
export function songFit(title: string, query = ''): 0 | 1 | 2 {
  // "드라이브" holds the letters of "라이브" ("ALPHA DRIVE ONE(알파드라이브원)") and is no live recording.
  const tokens = tokenize(title.replace(/드라이브/gu, 'drive'));
  const squashed = tokens.join('');
  const queryTokens = tokenize(query);
  const querySquashed = queryTokens.join('');
  const asked = (markers: readonly string[]) => queryTokens.length > 0 && markers.some((marker) => containsKeyword(queryTokens, querySquashed, marker));
  if (!asked(NOT_SONG_MARKERS) && NOT_SONG_MARKERS.some((marker) => containsKeyword(tokens, squashed, marker))) return 2;
  if (!asked(COVER_LIVE_QUERY_WORDS) && (BRACKETED_COVER_LIVE.test(title.normalize('NFKC')) || COVER_LIVE_MARKERS.some((marker) => containsKeyword(tokens, squashed, marker)))) return 1;
  return 0;
}

/** Somebody singing the song, in a noraebang or at home: "일반인" beside the words of covers. */
const SOMEBODY_SINGING: readonly string[] = ['일반인', '커버', '직캠', 'cover by', 'covered by', 'cover ver', 'cover version', 'fancam', '歌ってみた', '翻唱'];
const BRACKETED_COVER = /[[(（【［][^\])）】］]*\bcover\b[^\])）】］]*[\])）】］]/i;

/**
 * Whether a video that names the "노래방" is of a person singing there, not the backing track. A
 * title with a catalogue number is always the track; what the search asked for is not held against it.
 */
export function isSomebodySinging(title: string, query = ''): boolean {
  if (catalogNumber(title)) return false;
  const queryTokens = tokenize(query);
  if ([...SOMEBODY_SINGING, 'cover'].some((marker) => queryTokens.length > 0 && containsKeyword(queryTokens, queryTokens.join(''), marker))) return false;
  const tokens = tokenize(title);
  return BRACKETED_COVER.test(title.normalize('NFKC')) || SOMEBODY_SINGING.some((marker) => containsKeyword(tokens, tokens.join(''), marker));
}

/**
 * D-204 — YouTube's music chart of a country also holds concerts, television stages, medleys,
 * remixes and videos about somebody singing. They are no songs to pick on the start screen. The words are looked for
 * anywhere in the title ("Live Forever" is left out too): too wide for the search, right for a list with others to show.
 */
const POPULAR_STAGE = [
  'live', 'ao vivo', 'en vivo', 'en directo', 'dal vivo', 'en concert', 'concert', 'concierto', 'konser', 'canlı', 'akustik', 'acoustic version', 'orchestra', 'orkes', 'tour', 'masked singer', 'cover', 'giọng ca', 'giọng hát', 'đám cưới', 'xúc động khi',
  '라이브', '콘서트', '직캠', '커버', 'ライブ', '歌ってみた', '翻唱', '现场', '現場', '演唱會', '演唱会', 'концерт', 'вживую', 'คอนเสิร์ต', 'แสดงสด', 'حفل',
];
const POPULAR_MIX = [
  'medley', 'mashup', 'megamix', 'remix', 'rmx', 'jhankar', 'nonstop', 'non stop', 'non-stop', 'slowed', 'sped up', 'jukebox', 'playlist', 'full album', 'greatest hits', 'best songs', 'compilation', 'liên khúc', 'tuyển tập',
  '메들리', '노래모음', '노래 모음', '연속듣기', 'メドレー', '作業用bgm', '串燒', '串烧', '合集', 'сборник', 'попурри', 'รวมเพลง', 'potpourri', 'kumpulan',
];
/** Scripts that write without spaces: the word counts anywhere. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
const wordsOf = (words: readonly string[]) => new RegExp(words.map((word) => (NO_SPACES.test(word) ? word : `(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`)).join('|'), 'iu');
const NOT_POPULAR = wordsOf([...POPULAR_STAGE, ...POPULAR_MIX]);
/** "Song / Song / Song": several songs in one video. */
const SEVERAL_SONGS = /\S \/ [^/]+ \/ \S/;
/** Longer than this it is a show or a mix, far more often than a song; shorter, a piece of one. */
const POPULAR_MAX_SEC = 7 * 60;
const POPULAR_MIN_SEC = 60;
/** With fewer songs than the phone's home shows, stages and mixes fill the list up. */
const POPULAR_ENOUGH = 5;

/** The songs of a country's music chart, in its order. */
export function popularSongs<T extends Pick<RawVideo, 'title' | 'durationSec'>>(videos: readonly T[]): T[] {
  const about = videos.filter((video) => !isNotASong(video.title));
  const isSong = ({ title, durationSec }: T): boolean => {
    const name = title.normalize('NFKC');
    return songFit(title) === 0 && !NOT_POPULAR.test(name) && !SEVERAL_SONGS.test(name) && (durationSec === null || (durationSec >= POPULAR_MIN_SEC && durationSec <= POPULAR_MAX_SEC));
  };
  const songs = about.filter(isSong);
  if (songs.length >= POPULAR_ENOUGH) return songs;
  return [...songs, ...about.filter((video) => !isSong(video)).slice(0, POPULAR_ENOUGH - songs.length)];
}

/**
 * D-185 — what karaoke companies post beside their songs: contests, prize draws, announcements,
 * how-tos. Such titles name the "노래방" too, so the word alone does not make a karaoke video.
 * Only phrases written together count: "이벤트", "챌린지" or "공지사항" alone may be a song's name
 * ("[TJ노래방] 이벤트 - 가수"), and what is asked for in "노래방 갈 사람" is a song too ("[TJ노래방] 갈사람 - 진성").
 */
const NOTICE_PHRASES: readonly RegExp[] = [
  /노래방\s*(?:sns\s*)?(?:챌린지|이벤트|신기능|서포터즈)/i,
  /챌린지\s*맛보기/,
  /참여\s*방법|참여하는\s*방법/,
  /(?:댓글(?:\s*달기)?|공유|기념|sns)\s*이벤트/i,
  /이벤트\s*당첨|당첨자(?:를)?\s*발표|당첨\s*결과/,
  /[[(【]\s*(?:공지|공지사항|안내)\s*[\])】]/,
  /서비스\s*종료\s*안내/,
  /노래방\s*(?:에\s*)?(?:같이\s*)?갈\s*사람(?!\s*[-–—/])/,
];

/** An announcement, contest or prize draw rather than a song to sing. A title with a catalogue number is always a song. */
export function isKaraokeNotice(title: string): boolean {
  if (catalogNumber(title)) return false;
  // What is only tagged is not said: a backing track may carry "#금영노래방챌린지".
  const text = title.normalize('NFKC').replace(/#\S+/g, ' ');
  return NOTICE_PHRASES.some((phrase) => phrase.test(text));
}

/** A piece of a song made for the shorts feed ("… #shorts"), by its title and length; a song of its own is longer. */
export const SHORTS_MAX_SEC = 90;
export function isShortsPiece(video: Pick<RawVideo, 'title' | 'durationSec'>): boolean {
  return video.durationSec !== null && video.durationSec <= SHORTS_MAX_SEC && !catalogNumber(video.title) && /#\s*(?:shorts?|쇼츠|숏츠|숏폼|릴스|reels)(?![\p{L}\p{N}])/iu.test(video.title.normalize('NFKC'));
}

const hasAny = (tokens: readonly string[], squashed: string, markers: readonly string[]) => markers.some((marker) => containsKeyword(tokens, squashed, marker));

/**
 * Decide what kind of video this is from its title and channel (work order §4.3):
 * karaoke backing video, lyrics video, official music video or something else.
 * A karaoke video that also shows lyrics counts as karaoke. `profile` is the keyword profile of
 * the user's search country; its words count in addition to the built-in ones.
 */
export function classifyVideo(video: Pick<RawVideo, 'title' | 'channelTitle'>, profile?: KeywordProfile): VideoKind {
  const tokens = tokenize(video.title);
  const squashed = tokens.join('');
  const profileKaraoke = profile?.karaoke ?? [];
  const profileLyrics = profile?.lyrics ?? [];
  if (hasAny(tokens, squashed, KARAOKE_MARKERS) || hasAny(tokens, squashed, profileKaraoke)) return 'karaoke';
  if (hasAny(tokens, squashed, LYRICS_MARKERS) || hasAny(tokens, squashed, profileLyrics)) return 'lyrics';
  if (hasAny(tokens, squashed, OFFICIAL_MARKERS)) return 'official_mv';
  const channel = normalizeText(video.channelTitle);
  // Label-run channels: "ArtistVEVO", and auto-generated "Artist - Topic" channels.
  if (/vevo$/.test(channel) || / topic$/.test(channel) || /\bofficial\b/.test(channel) || channel.includes('공식')) return 'official_mv';
  return 'other';
}

export function matchTrustedChannel(video: Pick<RawVideo, 'channelId' | 'channelTitle'>, trusted: readonly TrustedChannel[]): TrustedChannel | null {
  const name = normalizeText(video.channelTitle).replace(/ /g, '');
  for (const entry of trusted) {
    if (!entry.value.trim()) continue;
    if (entry.match === 'id' ? video.channelId === entry.value.trim() : name.includes(normalizeText(entry.value).replace(/ /g, ''))) return entry;
  }
  return null;
}

export function isTrusted(video: Pick<RawVideo, 'channelId' | 'channelTitle'>, rules: Pick<SearchRules, 'trustedChannels'>): boolean {
  return matchTrustedChannel(video, rules.trustedChannels) !== null;
}

const BRACKETS: Array<[string, string]> = [['(', ')'], ['[', ']'], ['【', '】'], ['［', '］'], ['（', '）'], ['〈', '〉'], ['《', '》'], ['<', '>'], ['{', '}']];
const NOISE_WORDS = ['ver', 'version', 'hd', 'hq', '4k', 'full', 'audio', 'video', 'remastered', 'remaster', 'live', 'cover', 'key', 'tone', 'feat', 'ft', 'tj', 'ky', 'melody', 'no vocal', 'with guide', 'official', 'channel'];
const ALL_MARKERS = [...KARAOKE_MARKERS, ...LYRICS_MARKERS, ...OFFICIAL_MARKERS, ...NOISE_WORDS];
const NOISE_TOKENS = new Set(ALL_MARKERS.flatMap((marker) => tokenize(marker)));

function stripBrackets(text: string, isNoise: (inner: string) => boolean): string {
  let out = text;
  for (const [open, close] of BRACKETS) {
    let start = out.indexOf(open);
    while (start >= 0) {
      const end = out.indexOf(close, start + 1);
      if (end < 0) break;
      const inner = out.slice(start + 1, end);
      if (isNoise(inner)) {
        out = `${out.slice(0, start)} ${out.slice(end + 1)}`;
        start = out.indexOf(open, start);
      } else {
        start = out.indexOf(open, end + 1);
      }
    }
  }
  return out;
}

/** Split at " - ", " | ", " / " — but not inside a bracketed remark ("아이유(Through the Night - IU)"). */
const SEPARATORS = ['-', '–', '—', '|', '/', '／', '｜'];
const HIDDEN = SEPARATORS.map((_, index) => String.fromCharCode(0xe001 + index));
function splitOutsideBrackets(text: string): string[] {
  const opens = new Set(BRACKETS.map(([open]) => open));
  const closes = new Set(BRACKETS.map(([, close]) => close));
  let masked = '';
  let depth = 0;
  for (const char of text) {
    if (opens.has(char)) depth += 1;
    else if (closes.has(char) && depth > 0) depth -= 1;
    const separator = SEPARATORS.indexOf(char);
    masked += depth > 0 && separator >= 0 ? HIDDEN[separator] : char;
  }
  return masked.split(/\s+[-–—|/／]\s+|\s*[|｜／]\s*/).map((part) => part.replace(/[\ue001-\ue007]/g, (char) => SEPARATORS[HIDDEN.indexOf(char)] ?? char));
}

/**
 * Best-effort song title and artist from a video title. Video titles follow no standard, so the
 * result may be empty or wrong; it is shown as a convenience and never used to hide anything.
 */
export function parseSongInfo(title: string, channelTitle = ''): { songTitle: string; artist: string } {
  // A bracketed remark is dropped when it mentions any marker: "(Karaoke Version)", "[TJ노래방]".
  const isNoise = (inner: string) => {
    const tokens = tokenize(inner);
    const squashed = tokens.join('');
    if (tokens.length === 0) return true;
    // Catalogue numbers such as "KY.12345" or "No.98765".
    if (/^[a-z]{0,4}\d{3,}$/.test(squashed)) return true;
    // Which version it is ("[멜로디제거]", "[남자키]"): told apart by `songVersion`, not part of the name.
    if (versionOfRemark(inner)) return true;
    // A translation of the whole title: "밤 편지 - 아이유(Through the Night - IU)".
    if (/\s[-–—]\s/.test(inner)) return true;
    // Japanese key and guide remarks: "【原曲キー±8】", "【女性キー+4】", "【ガイドメロディ付】", "【音程バー付】".
    if (/キー|ガイド|音程バー|ふりがな/.test(inner)) return true;
    // "[고음질 MR]", "(원키Gm)": what kind of backing track it is, not a name.
    if (/^\s*(?:고음질|고퀄리티)|^\s*원\s*키/.test(inner)) return true;
    return ALL_MARKERS.some((marker) => containsKeyword(tokens, squashed, marker));
  };
  // A title segment is dropped only when it consists of nothing but such words ("TJ Karaoke"),
  // so that "Video Games" or "Live Forever" stay song titles.
  const isNoisePart = (part: string) => tokenize(part).every((token) => NOISE_TOKENS.has(token) || /^\d+$/.test(token));
  const karaokeStyle = (() => {
    const tokens = tokenize(`${title} ${channelTitle}`);
    const squashed = tokens.join('');
    // Korean karaoke catalogue numbers ("(KY.49492)", "(TJ 31873)") come with "song - singer" titles.
    if (/[[(（]\s*(KY|TJ)[.\s-]?\d{3,6}\s*[\])）]/i.test(title)) return true;
    return ['노래방', '반주', 'カラオケ', '伴奏', 'ktv'].some((marker) => containsKeyword(tokens, squashed, marker));
  })();

  // An auto-generated "Artist - Topic" channel: the whole title is the song, the channel is the singer
  // ("春が灯り - When Spring Glows" is one song name with its translation, not "singer - song").
  const topic = /^(.+?)\s+-\s+topic$/i.exec(channelTitle.normalize('NFKC').trim());
  if (topic && topic[1]) {
    const song = trimRemark(stripBrackets(title.normalize('NFKC'), isNoise)).replace(/\s+/g, ' ').trim();
    return { songTitle: song.slice(0, 200), artist: topic[1].trim().slice(0, 200) };
  }

  let text = trimRemark(stripBrackets(title.normalize('NFKC'), isNoise));
  if (karaokeStyle) {
    text = text
      // Hashtags name no song or singer ("#shorts", "#カラオケ").
      .replace(/(^|\s)#\S+/g, ' ')
      // "カラオケ♬ 曲名 - 歌手": the marker in front of the song.
      .replace(/^\s*(?:カラオケ|karaoke)\s*[♬♪:：]+\s*/i, '')
      // A trailing list of search words: "… - 歌手 インスト, BGM, 歌詞 ふりがな …".
      .replace(/\s+(?:インスト|BGM|歌詞|ふりがな|instrumental|off\s?vocal)\s*[,、][^]*$/i, '');
  }
  // Japanese titles often quote the song name: 歌手「曲名」. Only at the start: a quote after a
  // separator names a show or a tour ("BE:FIRST / Missing -from 読売テレビ「…歌謡祭」-").
  const quoted = /^(.*?)[「『]([^」』]+)[」』]/.exec(text);
  if (quoted && quoted[2] && !/\s[-–—|/／]\s|[|｜／]/.test(quoted[1]!) && !/^from\b/i.test(quoted[1]!.trim())) {
    return { songTitle: quoted[2].trim().slice(0, 200), artist: quoted[1]!.replace(/[\s\-–—/|:]+$/g, '').trim().slice(0, 200) };
  }
  const parts = splitOutsideBrackets(text)
    .map((part) => trimRemark(part).replace(/\s+/g, ' ').trim())
    .map((part) => (karaokeStyle || KARAOKE_WORD.test(title) ? trimMaker(part, channelTitle) : part))
    // "from『… Tour …』", "from 読売テレビ": where it was recorded, not the song or the singer.
    .filter((part) => part && !isNoisePart(part) && !/^from\b/i.test(part));
  if (parts.length === 0) {
    text = text.replace(/\s+/g, ' ').trim();
    return { songTitle: text.slice(0, 200), artist: '' };
  }
  if (parts.length === 1) {
    // Karaoke channels in Japan also write "曲名/歌手" without spaces ("【カラオケ】雨/三善英史").
    // Only one slash and only for karaoke titles: "Fate/stay night/…" or "Song/AC/DC" stay whole.
    const halves = parts[0]!.split('/');
    if (karaokeStyle && halves.length === 2 && halves.every((half) => /\p{L}/u.test(half))) {
      return { songTitle: halves[0]!.trim().slice(0, 200), artist: halves[1]!.trim().slice(0, 200) };
    }
    return { songTitle: parts[0]!.slice(0, 200), artist: '' };
  }
  // Karaoke channels in Korea, Japan and China list "song - singer"; elsewhere "artist - song".
  const [first, second] = parts as [string, string];
  if (!karaokeStyle) {
    // The part that names the channel's own artist is the singer, whichever side it is on
    // ("Sazón - Dany Ome y Kevincito El 13" on the channel "Dany Ome & Kevincito El 13").
    const firstIsChannel = namesChannel(first, channelTitle);
    const secondIsChannel = namesChannel(second, channelTitle);
    if (secondIsChannel && !firstIsChannel) return { songTitle: first.slice(0, 200), artist: cleanArtist(second).slice(0, 200) };
    if (firstIsChannel && !secondIsChannel) return { songTitle: second.slice(0, 200), artist: cleanArtist(first).slice(0, 200) };
  }
  return karaokeStyle ? { songTitle: first.slice(0, 200), artist: second.slice(0, 200) } : { songTitle: second.slice(0, 200), artist: first.slice(0, 200) };
}

/** Says "karaoke track" when it stands outside a name ("Mr. Taxi" is a song: only capitals, without a dot). */
const KARAOKE_WORD = /노래방|karaoke|カラオケ|instrumental/i;
const TRACK_WORD = /^(?:\S*노래방\S*|karaoke\S*|カラオケ\S*|instrumental\S*)$/i;
const MR_WORD = /^[가-힣]*MR$/;

/**
 * D-206 — what the maker of a karaoke video writes behind the name, without brackets: "TWICE 싱잇
 * 노래방, Singit Karaoke", "TWICE 여기MR", "보라빛밤 노래방", "Red Velvet By Music" (on the channel
 * "By Music"). Taken for a part of the singer's name, it made every search and comparison fail.
 */
function trimMaker(part: string, channelTitle: string): string {
  // A bracket left over from one inside another: "긴밤(The Long Night) )".
  let depth = 0;
  const closed = [...part].filter((char) => {
    if (char === '(') depth += 1;
    if (char !== ')') return true;
    depth -= 1;
    if (depth >= 0) return true;
    depth = 0;
    return false;
  }).join('');
  const words = closed.replace(/^["“](.+)["”]$/, '$1').trim().split(/\s+/);
  const channel = tokenize(channelTitle);
  const ofChannel = (word: string) => tokenize(word).length > 0 && tokenize(word).every((token) => channel.includes(token));
  // From the first such word on, but the name itself is never taken away ("노래방에서" may be a song).
  let end = words.findIndex((word, i) => i > 0 && (TRACK_WORD.test(word) || (MR_WORD.test(word) && i === words.length - 1)));
  if (end > 0) {
    if (end > 1 && ofChannel(words[end - 1]!)) end -= 1;
  } else {
    // The whole name of the channel at the end.
    const count = channelTitle.trim().split(/\s+/).length;
    end = count > 1 && words.length > count && words.slice(-count).join(' ').toLowerCase() === channelTitle.trim().replace(/\s+/g, ' ').toLowerCase() ? words.length - count : words.length;
  }
  return words.slice(0, end).join(' ');
}

/** Words of a channel name that do not name the artist. */
const CHANNEL_WORDS = new Set(['official', 'vevo', 'topic', 'channel', 'ch', 'music', 'tv', '공식', '公式', 'オフィシャル']);

/** Whether a title part names the artist of the channel ("BE:FIRST" on "BE:FIRST Official"). */
function namesChannel(part: string, channelTitle: string): boolean {
  const channel = tokenize(channelTitle.normalize('NFKC').replace(/vevo$/i, '')).filter((token) => !CHANNEL_WORDS.has(token));
  const words = tokenize(part.replace(/^#/, ''));
  if (channel.length === 0 || words.length === 0) return false;
  const partSquashed = words.join('');
  const channelSquashed = channel.join('');
  if (channelSquashed.length < 2 || partSquashed.length < 2) return false;
  // Every word of the channel's name is in the part, or the part is the channel's name.
  return channel.every((token) => partSquashed.includes(token)) || (partSquashed.length >= 3 && channelSquashed.includes(partSquashed));
}

/** "#原因は自分にある。" → "原因は自分にある。" */
const cleanArtist = (artist: string) => artist.replace(/^#/, '').trim();

/** A remark between dashes at the end: "Dance on Christmas -Music Video-", "Missing -from 読売テレビ-". */
function trimRemark(text: string): string {
  return text.replace(/\s+[-–—]\s*(?:from\b[^]*|(?:official\s+)?(?:music\s+video|mv|video|audio|lyric\s+video))\s*[-–—]\s*$/i, '');
}
