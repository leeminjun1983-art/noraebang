import { isVideoId } from '@gk/shared-types';

export const YOUTUBE_OEMBED_URL = 'https://www.youtube.com/oembed';

export interface OEmbedInfo {
  title: string;
  channelTitle: string;
}

/**
 * Title and channel of a video from YouTube's public oEmbed endpoint (no API key needed).
 * Used only to label a song that was added by link while no search provider is configured.
 * Any failure (unknown video, network, timeout) gives null — the player fills the title in later.
 */
export async function fetchOEmbed(videoId: string, options: { fetch?: typeof fetch; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<OEmbedInfo | null> {
  if (!isVideoId(videoId)) return null;
  const url = new URL(YOUTUBE_OEMBED_URL);
  url.searchParams.set('url', `https://www.youtube.com/watch?v=${videoId}`);
  url.searchParams.set('format', 'json');
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 4000);
  try {
    const response = await (options.fetch ?? globalThis.fetch)(url, {
      headers: { Accept: 'application/json' },
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { title?: unknown; author_name?: unknown } | null;
    if (!body || typeof body.title !== 'string' || !body.title.trim()) return null;
    return { title: body.title.slice(0, 300), channelTitle: typeof body.author_name === 'string' ? body.author_name.slice(0, 200) : '' };
  } catch {
    return null;
  }
}
