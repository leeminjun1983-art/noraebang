import { versionOfRemark } from './versions';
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

  let text = stripBrackets(title.normalize('NFKC'), isNoise);
  // Japanese titles often quote the song name: 歌手「曲名」.
  const quoted = /^(.*?)[「『]([^」』]+)[」』]/.exec(text);
  if (quoted && quoted[2]) {
    return { songTitle: quoted[2].trim().slice(0, 200), artist: quoted[1]!.replace(/[\s\-–—/|:]+$/g, '').trim().slice(0, 200) };
  }
  const parts = splitOutsideBrackets(text)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter((part) => part && !isNoisePart(part));
  if (parts.length === 0) {
    text = text.replace(/\s+/g, ' ').trim();
    return { songTitle: text.slice(0, 200), artist: '' };
  }
  if (parts.length === 1) return { songTitle: parts[0]!.slice(0, 200), artist: '' };
  // Karaoke channels in Korea, Japan and China list "song - singer"; elsewhere "artist - song".
  const [first, second] = parts as [string, string];
  return karaokeStyle ? { songTitle: first.slice(0, 200), artist: second.slice(0, 200) } : { songTitle: second.slice(0, 200), artist: first.slice(0, 200) };
}
