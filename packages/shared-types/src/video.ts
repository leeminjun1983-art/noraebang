import { z } from 'zod';

/**
 * Video classification used for search ranking (work order §4.3).
 *  - karaoke: backing-track / karaoke video
 *  - lyrics: video that shows the lyrics
 *  - official_mv: official music video
 *  - other: anything else related
 */
export const VIDEO_KINDS = ['karaoke', 'lyrics', 'official_mv', 'other'] as const;
export type VideoKind = (typeof VIDEO_KINDS)[number];

/** YouTube video ids are 11 chars of [A-Za-z0-9_-]. A wider range is accepted for test fixtures. */
export const VideoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{6,32}$/, 'invalid video id');

export const VideoSchema = z.object({
  videoId: VideoIdSchema,
  /** Raw video title as published. */
  title: z.string().trim().min(1).max(300),
  channelId: z.string().max(128).default(''),
  channelTitle: z.string().max(200).default(''),
  /** Length in seconds; null when the provider did not report it. */
  durationSec: z.number().int().min(0).max(86_400).nullable().default(null),
  kind: z.enum(VIDEO_KINDS).default('other'),
  /** True when the channel is on the operator-managed trusted karaoke source list. */
  trusted: z.boolean().default(false),
  /** Best-effort song title / artist parsed from the video title (may be empty). */
  songTitle: z.string().max(200).default(''),
  artist: z.string().max(200).default(''),
});
export type Video = z.infer<typeof VideoSchema>;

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
