import type { PlaybackStatus } from '@gk/shared-types';
import { tokenize } from './text';
import type { RawVideo } from './types';

/**
 * Choreography videos for the dance coach (M12, D-095): the song's dance practice video shown
 * beside the karaoke video. Pure helpers; the server makes the one provider search.
 */

/** Most candidates kept for one song (the next one is tried when the player refuses one). */
export const DANCE_VIDEO_CANDIDATES = 3;

/** Words that mark a dance video in a title, in the languages the app serves. */
const DANCE_MARKERS = /안무|댄스|dance|choreo|ダンス|振り付け|振付|舞蹈|编舞|編舞|跳舞/i;

/** Videos that show the dance poorly for practice or follow another arrangement of the song. */
const UNSUITED =
  /tutorial|강좌|배우기|튜토리얼|reaction|리액션|medley|메들리|mashup|remix|리믹스|kpop\s*in\s*public|random\s*play|랜덤\s*플레이|shorts|#short|slow|느리게|0\.\d+x|teaser|티저/i;
/** Covers: kept out of the official practice videos, wanted in the search for one dancer (D-107). */
const COVER = /cover\s*dance|dance\s*cover|커버\s*댄스|댄스\s*커버|안무\s*커버|커버/i;
/** Mirrored: left and right swapped, so not learned from (D-107). */
const MIRRORED = /mirror|거울|左右反転|镜面|鏡面/i;

export interface DanceSong {
  songTitle: string;
  artist: string;
  /** Length of the karaoke video in seconds, when known. */
  durationSec: number | null;
}

/** The provider query for a song's dance practice video, or null when the song has no usable name. */
export function danceVideoQuery(song: Pick<DanceSong, 'songTitle' | 'artist'>): string | null {
  const title = song.songTitle.trim();
  if (tokenize(title).join('').length < 2) return null;
  return [song.artist.trim(), title, 'dance practice 안무'].filter(Boolean).join(' ').slice(0, 200);
}

/**
 * D-107 — the provider query for one person dancing the song (covers, fancams), searched in
 * addition to the practice video: one dancer is learned more surely than a group.
 */
export function danceSoloQuery(song: Pick<DanceSong, 'songTitle' | 'artist'>): string | null {
  const title = song.songTitle.trim();
  if (tokenize(title).join('').length < 2) return null;
  return [song.artist.trim(), title, 'dance cover 안무 커버'].filter(Boolean).join(' ').slice(0, 200);
}

/**
 * The provider's answers that are a dance video of this song and can be played here, in the
 * provider's order. `excluded` tells a video this app may not show (region, embedding, live);
 * `playback` is what visitors' players reported about a video.
 */
export function pickDanceVideos(
  videos: readonly RawVideo[],
  song: DanceSong,
  context: {
    karaokeVideoId: string;
    excluded: (video: RawVideo) => boolean;
    playback?: (video: RawVideo) => PlaybackStatus | null;
    /** How many to keep (more than are shown, when some may be blocked where a visitor is). */
    max?: number;
    /** D-107: one dancer wanted: covers are kept and mirrored videos left out. */
    solo?: boolean;
  },
): RawVideo[] {
  const max = context.max ?? DANCE_VIDEO_CANDIDATES;
  const songName = tokenize(song.songTitle).join('');
  const songWords = ` ${tokenize(song.songTitle).join(' ')} `;
  const artistWords = ` ${tokenize(song.artist).join(' ')} `;
  // A short name ("ON", "Go") is found in too many titles: the artist must be named too.
  const needsArtist = songName.length < 4;
  // Without a singer a short name cannot be told apart from other songs.
  if (needsArtist && artistWords.trim().length === 0) return [];
  const picked: RawVideo[] = [];
  const seen = new Set<string>();
  for (const video of videos) {
    if (picked.length >= max) break;
    if (video.videoId === context.karaokeVideoId || seen.has(video.videoId)) continue;
    const title = video.title.normalize('NFKC');
    if (!DANCE_MARKERS.test(title) || UNSUITED.test(title)) continue;
    if (context.solo ? MIRRORED.test(title) : COVER.test(title)) continue;
    // The song's name must be in the title: a dance video of another song does not help.
    // Whole words in order, so that "On" is not found inside "Another Song".
    const words = ` ${tokenize(title).join(' ')} `;
    if (!songName || !words.includes(songWords)) continue;
    const channelWords = ` ${tokenize(video.channelTitle).join(' ')} `;
    if (needsArtist && !words.includes(artistWords) && !channelWords.includes(artistWords)) continue;
    if (video.live || video.embeddable === false || context.excluded(video)) continue;
    if (context.playback?.(video) === 'blocked') continue;
    if (!lengthFits(video.durationSec, song.durationSec)) continue;
    seen.add(video.videoId);
    picked.push(video);
  }
  return picked;
}

/** Shorts and medleys do not follow the song; a long intro or ending still does. */
function lengthFits(dance: number | null, karaoke: number | null): boolean {
  if (dance === null) return true;
  if (dance < 60) return false;
  if (karaoke === null || karaoke <= 0) return dance <= 15 * 60;
  return dance >= karaoke * 0.6 && dance <= karaoke * 1.6 + 60;
}
