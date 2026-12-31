import { isKaraokeNotice } from './classify';

/**
 * D-231 — may this video be used as the karaoke video of a song? The only place that says so. Every
 * way in (songs chosen, channels' songs, links, the chart, putting stuck songs right) asks here, and
 * what is not known does not pass. The title is no proof: all fourteen wrong ones of 29 December
 * 2026 called themselves "[KARAOKE]", "Inst." or "노래방" and played very well. Who made it is.
 */
export interface KaraokeFacts {
  title: string;
  channelTitle: string;
  /** Its channel was registered by the operator (the review's channels, or a trusted source of the search rules). */
  registered: boolean;
  /** Another video of its channel was found to be no karaoke video: being registered says nothing any more. */
  spoiled: boolean;
  /** What a person said of this very video: a karaoke video (true), or none (false). */
  said: boolean | null;
}
export type KaraokeWhy = 'said_yes' | 'maker' | 'registered' | 'said_no' | 'notice' | 'not_read' | 'unknown_channel';
export interface KaraokeGate {
  /** unseen: nobody and nothing vouches for it. It does not pass. */
  state: 'pass' | 'refused' | 'unseen';
  why: KaraokeWhy;
}

/** Companies that make karaoke videos, by the beginning of their channels' names ("fans of TJ노래방" is none). */
const MAKERS =
  /^(?:금영|ky\s*(?:karaoke|노래방|entertainment)|tj\s*(?:노래방|karaoke|media|미디어)|jw\s*(?:play|노래방|karaoke)|싱잇|zzang\s*karaoke|여기\s*mr|(?:assa\s*)?karaoke\s*magicsing|매직씽|아싸노래방|원곡\s*노래방|라라\s*노래방|은성\s*반주기|joysound|dam\s*channel|カラオケ歌っちゃ王|歌っちゃ王|sing\s*king|karafun|stingray\s*karaoke|party\s*tyme|zoom\s*karaoke)/i;

export const isKaraokeMaker = (channelTitle: string): boolean => MAKERS.test(channelTitle.normalize('NFKC').trim());

export function judgeKaraoke(video: KaraokeFacts): KaraokeGate {
  if (video.said === false) return { state: 'refused', why: 'said_no' };
  if (video.said === true) return { state: 'pass', why: 'said_yes' };
  if (isKaraokeNotice(video.title)) return { state: 'refused', why: 'notice' };
  if (isKaraokeMaker(video.channelTitle)) return { state: 'pass', why: 'maker' };
  if (video.registered && !video.spoiled) return { state: 'pass', why: 'registered' };
  return { state: 'unseen', why: video.channelTitle.trim() ? 'unknown_channel' : 'not_read' };
}
