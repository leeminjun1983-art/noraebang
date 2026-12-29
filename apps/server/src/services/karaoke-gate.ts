import { judgeKaraoke, matchTrustedChannel, type KaraokeGate, type SearchRules } from '@gk/search';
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
    /** The sources the operator's search rules trust. */
    private readonly rules: () => Promise<Pick<SearchRules, 'trustedChannels'>>,
    /** Sample channels of development and tests: karaoke makers there. */
    private readonly sample: (channelTitle: string) => boolean = () => false,
  ) {}

  /** The facts read once, for any number of videos. */
  async judge(): Promise<KaraokeJudge> {
    const [no, yes, channels, spoiled] = await Promise.all([
      this.db.query<{ id: string }>('SELECT DISTINCT video_id AS id FROM playback_reports WHERE last_code = $1', [NOT_KARAOKE]),
      this.db.query<{ id: string }>('SELECT video_id AS id FROM karaoke_said'),
      this.db.query<{ id: string }>('SELECT channel_id AS id FROM review_channels'),
      this.db.query<{ id: string }>(
        `SELECT DISTINCT COALESCE(NULLIF(p.channel_id, ''), NULLIF(s.channel_id, ''), r.channel_id) AS id FROM playback_reports p
           LEFT JOIN dance_find_songs s ON s.song_video_id = p.video_id LEFT JOIN review_videos r ON r.video_id = p.video_id WHERE p.last_code = $1`,
        [NOT_KARAOKE],
      ),
    ]);
    const { trustedChannels } = await this.rules();
    const set = (rows: ReadonlyArray<{ id: string }>) => new Set(rows.map((row) => row.id));
    const [refused, said, registered, bad] = [set(no), set(yes), set(channels), set(spoiled)];
    return ({ videoId, title, channelId = '', channelTitle }) =>
      judgeKaraoke({
        title,
        channelTitle,
        registered: (channelId !== '' && registered.has(channelId)) || matchTrustedChannel({ channelId, channelTitle }, trustedChannels) !== null || this.sample(channelTitle),
        spoiled: channelId !== '' && bad.has(channelId),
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
