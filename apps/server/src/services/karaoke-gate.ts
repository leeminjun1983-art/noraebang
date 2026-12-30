import { isKaraokeChannel, judgeKaraoke, type KaraokeGate } from '@gk/search';
import type { Db } from '../db';
import { NOT_KARAOKE } from './playback';

export interface KaraokeVideo {
  videoId: string;
  title: string;
  channelId?: string | undefined;
  channelTitle: string;
}
export type KaraokeJudge = (video: KaraokeVideo) => KaraokeGate;

/**
 * D-231 — the gate every karaoke video passes before the program uses it (`judgeKaraoke` decides;
 * here are the facts). A person's "no" is the NOT_KARAOKE report of the video (D-225), their "yes"
 * a row of karaoke_said: of the two, the last one stands.
 */
export class KaraokeGateService {
  constructor(
    private readonly db: Db,
    /** Sample channels of development and tests: the karaoke channel there. */
    private readonly sample: (channelTitle: string) => boolean = () => false,
  ) {}

  /** The facts read once, for any number of videos. */
  async judge(): Promise<KaraokeJudge> {
    const [no, yes] = await Promise.all([
      this.db.query<{ id: string }>('SELECT DISTINCT video_id AS id FROM playback_reports WHERE last_code = $1', [NOT_KARAOKE]),
      this.db.query<{ id: string }>('SELECT video_id AS id FROM karaoke_said'),
    ]);
    const [refused, said] = [new Set(no.map((row) => row.id)), new Set(yes.map((row) => row.id))];
    return ({ videoId, title, channelId, channelTitle }) =>
      judgeKaraoke({
        title,
        channelTitle,
        official: isKaraokeChannel({ channelId, channelTitle }) || this.sample(channelTitle),
        said: refused.has(videoId) ? false : said.has(videoId) ? true : null,
      });
  }

  /** Those of the videos that may be used. */
  async fit<T extends KaraokeVideo>(videos: readonly T[]): Promise<T[]> {
    if (videos.length === 0) return [];
    const judge = await this.judge();
    return videos.filter((video) => judge(video).state === 'pass');
  }

  /** The operator knows the video: it is a karaoke video, whoever made it. */
  async approve(videoId: string): Promise<void> {
    await this.db.query('INSERT INTO karaoke_said (video_id) VALUES ($1) ON CONFLICT (video_id) DO UPDATE SET said_at = now()', [videoId]);
  }

  /** It is none after all. */
  async withdraw(videoId: string): Promise<void> {
    await this.db.query('DELETE FROM karaoke_said WHERE video_id = $1', [videoId]);
  }
}
