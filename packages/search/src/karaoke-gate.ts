import { isKaraokeNotice } from './classify';

/**
 * D-241 — the one channel karaoke videos come from, as the operator decided: KY's own. No other
 * channel is looked through, searched or taken from; a song it has no video of that plays here is
 * left out.
 */
export const KARAOKE_CHANNEL = { channelId: 'UCDqaUIUSJP5EVMEI178Zfag', title: '금영 노래방 공식 유튜브 채널' } as const;

/** By its id; by its whole name only where the id was never read. */
export const isKaraokeChannel = (video: { channelId?: string | undefined; channelTitle: string }): boolean =>
  video.channelId ? video.channelId === KARAOKE_CHANNEL.channelId : video.channelTitle.normalize('NFKC').trim() === KARAOKE_CHANNEL.title;

/**
 * D-231 — may this video be used as the karaoke video of a song? The only place that says so. Every
 * way in (songs chosen, channels' songs, links, the chart, putting stuck songs right) asks here, and
 * what is not known does not pass. The title is no proof: all fourteen wrong ones of 29 December
 * 2026 called themselves "[KARAOKE]", "Inst." or "노래방" and played very well. Who made it is.
 */
export interface KaraokeFacts {
  title: string;
  channelTitle: string;
  /** It is a video of the karaoke channel (`isKaraokeChannel`). */
  official: boolean;
  /** What a person said of this very video: a karaoke video (true), or none (false). */
  said: boolean | null;
}
export type KaraokeWhy = 'said_yes' | 'channel' | 'said_no' | 'notice' | 'not_read' | 'other_channel';
export interface KaraokeGate {
  /** unseen: it is not known yet whose it is. It does not pass. */
  state: 'pass' | 'refused' | 'unseen';
  why: KaraokeWhy;
}

export function judgeKaraoke(video: KaraokeFacts): KaraokeGate {
  if (video.said === false) return { state: 'refused', why: 'said_no' };
  if (video.said === true) return { state: 'pass', why: 'said_yes' };
  if (isKaraokeNotice(video.title)) return { state: 'refused', why: 'notice' };
  if (video.official) return { state: 'pass', why: 'channel' };
  return video.channelTitle.trim() ? { state: 'refused', why: 'other_channel' } : { state: 'unseen', why: 'not_read' };
}
