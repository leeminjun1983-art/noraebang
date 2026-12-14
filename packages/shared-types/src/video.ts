/**
 * Video classification used for search ranking (work order §4.3).
 *  - karaoke: backing-track / karaoke video
 *  - lyrics: video that shows the lyrics
 *  - official_mv: official music video
 *  - other: anything else related
 */
export const VIDEO_KINDS = ['karaoke', 'lyrics', 'official_mv', 'other'] as const;
export type VideoKind = (typeof VIDEO_KINDS)[number];

/** What a player reports after trying a video: it played, or the official player refused it. */
export const PLAYBACK_OUTCOMES = ['ok', 'blocked'] as const;
export type PlaybackOutcome = (typeof PLAYBACK_OUTCOMES)[number];

/**
 * What is known about playing a video inside this site:
 *  - ok: it (or mostly its channel) played;
 *  - blocked: this very video was refused by the official player;
 *  - suspect: not tried itself, but its channel is known to refuse playback on other websites.
 *    Embedding is allowed per video, so this is a guess: the video may still be tried.
 */
export const PLAYBACK_STATUSES = ['ok', 'suspect', 'blocked'] as const;
export type PlaybackStatus = (typeof PLAYBACK_STATUSES)[number];

/** YouTube video ids are 11 chars of [A-Za-z0-9_-]. A wider range is accepted for test fixtures. */
export const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{6,32}$/;

/**
 * Versions of one backing track that karaoke channels publish side by side: the ordinary one,
 * without the guide melody, with chorus, in a lower (male) or higher (female) key.
 */
export const SONG_VERSIONS = ['standard', 'no_melody', 'chorus', 'male_key', 'female_key'] as const;
export type SongVersion = (typeof SONG_VERSIONS)[number];

/** Another version of the same song from the same channel (search results list them on one card). */
export interface VideoVersion {
  videoId: string;
  version: SongVersion;
  title: string;
  durationSec: number | null;
  playback?: PlaybackStatus | undefined;
}

export function isVideoId(value: unknown): value is string {
  return typeof value === 'string' && VIDEO_ID_PATTERN.test(value);
}

/**
 * A playable video as every module sees it. This file has no runtime dependencies so that it can
 * be used in the browser; the validating schema lives in `@gk/shared-types/schemas` (server side).
 */
export interface Video {
  videoId: string;
  /** Raw video title as published. */
  title: string;
  channelId: string;
  channelTitle: string;
  /** Length in seconds; null when the provider did not report it. */
  durationSec: number | null;
  kind: VideoKind;
  /** True when the channel is on the operator-managed trusted karaoke source list. */
  trusted: boolean;
  /**
   * What real playback inside this site has shown for the video (or its channel) in the user's
   * country: 'ok' = it played, 'blocked' = the official player refused to play this video here
   * (the rights holder does not allow playback outside YouTube), 'suspect' = only its channel is
   * known for that. Absent = not known yet. The search
   * provider cannot tell this in advance — it is learned from the players of real visitors.
   */
  playback?: PlaybackStatus | undefined;
  /** Best-effort song title / artist parsed from the video title (may be empty). */
  songTitle: string;
  artist: string;
  /** Which version of the song this is (absent: an ordinary video, or not known). */
  version?: SongVersion | undefined;
  /** All versions of this song from this channel found by the search, this one included. */
  versions?: VideoVersion[] | undefined;
}

/**
 * Thumbnails are always derived from the video id — URLs supplied by clients are never trusted
 * (prevents a room guest from injecting arbitrary image URLs onto the TV screen).
 */
export function videoThumbnailUrl(videoId: string, size: 'default' | 'mq' | 'hq' = 'mq'): string {
  const file = size === 'default' ? 'default' : size === 'hq' ? 'hqdefault' : 'mqdefault';
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/${file}.jpg`;
}

export function youtubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

/**
 * Extract a video id from a pasted YouTube link or a bare id.
 * Supports watch?v=, youtu.be/, /embed/, /shorts/, /live/ and music.youtube.com links.
 */
export function parseYouTubeVideoId(input: string): string | null {
  const text = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, '');
  const isId = (s: string | null | undefined): s is string => !!s && /^[A-Za-z0-9_-]{11}$/.test(s);
  if (host === 'youtu.be') {
    const id = url.pathname.split('/')[1];
    return isId(id) ? id : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = url.searchParams.get('v');
    if (isId(v)) return v;
    const m = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})(?:[/?]|$)/);
    if (m && isId(m[1])) return m[1];
  }
  return null;
}

/** Format seconds as m:ss or h:mm:ss. Returns an empty string for unknown durations. */
export function formatDuration(totalSec: number | null | undefined): string {
  if (totalSec == null || !Number.isFinite(totalSec) || totalSec < 0) return '';
  const s = Math.floor(totalSec % 60);
  const m = Math.floor((totalSec / 60) % 60);
  const h = Math.floor(totalSec / 3600);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
