import { chartMatches, chartTitleKey, parseSongInfo, songVersion, versionRank, type ChartSong } from '@gk/search';
import type { Db } from '../db';
import type { ErrorLogService } from './error-log';
import type { ReviewService } from './review';
import type { SearchService } from './search';

/**
 * D-180 — the names of everything the registered channels ever uploaded, to find the older songs of
 * a popularity chart. The review lists a long channel 5,000 videos at a time, newest first, so old
 * songs people still sing are missing from it for months. Reading 50 names costs one unit (a search
 * costs 101), so the names of the whole channel are read once and looked through here; only the
 * videos of chart songs join the review.
 */
const PAGES_PER_CALL = 20;
/** At most this many calls per channel and run: 10,000 names every ten minutes. */
const CALLS_PER_RUN = 10;
/** Provider data is not kept longer than 30 days unrefreshed: read again before that. */
const READ_AGAIN_MS = 25 * 86_400_000;
const KEEP_MS = 30 * 86_400_000;
/** After an error: from the first page again, but not at once. */
const AFTER_ERROR_MS = 6 * 3_600_000;
/** Versions of one song that join the review at a time. */
const VERSIONS_PER_SONG = 6;
const LOOKUP = 50;

interface Scan {
  nextPage: string;
  startedAt: number;
  doneAt: number | null;
  failedAt: number | null;
}

const time = (value: unknown): number | null => (value === null || value === undefined ? null : value instanceof Date ? value.getTime() : Date.parse(String(value)) || 0);

export class ChartCatalog {
  constructor(
    private readonly deps: {
      db: Db;
      now: () => number;
      search: Pick<SearchService, 'direct' | 'spare' | 'providerInfo'>;
      review: Pick<ReviewService, 'channelsOf' | 'chartVideos' | 'has' | 'adopt'>;
      errorLog: Pick<ErrorLogService, 'record'>;
      spellings?: (name: string) => readonly string[];
      /** Of the day's search budget this may use at most this share. */
      share: number;
    },
  ) {}

  /**
   * Reads on where the last run stopped, then lists the chart songs found by name. True once the
   * names of every channel were read, or cannot be read now: what is missing is worth a search then.
   */
  async run(country: string, songs: readonly ChartSong[]): Promise<boolean> {
    const channels = this.deps.review.channelsOf(country);
    if (channels.length === 0) return true;
    let read = true;
    for (const channel of channels) read = (await this.read(channel.channelId)) && read;
    await this.deps.db.query('DELETE FROM channel_titles WHERE read_at < $1', [new Date(this.deps.now() - KEEP_MS)]);
    await this.list(country, songs);
    return read;
  }

  private async read(channelId: string): Promise<boolean> {
    const { db, now, search, errorLog, share } = this.deps;
    const [row] = await db.query('SELECT next_page, started_at, done_at, failed_at FROM channel_title_scans WHERE channel_id = $1', [channelId]);
    let scan: Scan = row ? { nextPage: String(row.next_page), startedAt: time(row.started_at)!, doneAt: time(row.done_at), failedAt: time(row.failed_at) } : { nextPage: '', startedAt: now(), doneAt: null, failedAt: null };
    const finished = () => scan.doneAt !== null && scan.doneAt >= scan.startedAt;
    if (finished()) {
      if (now() - scan.startedAt < READ_AGAIN_MS) return true;
      scan = { ...scan, nextPage: '', startedAt: now() };
    }
    if (scan.failedAt !== null && now() - scan.failedAt < AFTER_ERROR_MS) return true;
    const cost = search.providerInfo.videosCost * (PAGES_PER_CALL + 1);
    for (let i = 0; i < CALLS_PER_RUN && !finished(); i += 1) {
      if (!(await search.spare(cost, share))) break;
      try {
        const answer = await search.direct(cost, (provider) => provider.channelTitles(channelId, PAGES_PER_CALL, scan.nextPage));
        if (!answer.ok) break;
        await this.keep(channelId, answer.value.titles);
        scan = { ...scan, nextPage: answer.value.next, doneAt: answer.value.next ? scan.doneAt : now(), failedAt: null };
        // What was not seen again is gone from the channel.
        if (finished()) await db.query('DELETE FROM channel_titles WHERE channel_id = $1 AND read_at < $2', [channelId, new Date(scan.startedAt)]);
      } catch (error) {
        // The mark of a page may no longer hold: from the start, later.
        scan = { ...scan, nextPage: '', failedAt: now() };
        void errorLog.record({ source: 'server', level: 'warn', module: 'M02', code: 'CHANNEL_TITLES_UNAVAILABLE', message: 'The older video names of a registered channel could not be read; tried again in six hours', context: { channelId, detail: error instanceof Error ? error.message : String(error) } });
      }
      await this.save(channelId, scan);
      if (scan.failedAt !== null) return true;
    }
    return scan.doneAt !== null;
  }

  private async save(channelId: string, scan: Scan): Promise<void> {
    const at = (value: number | null) => (value === null ? null : new Date(value));
    await this.deps.db.query(
      `INSERT INTO channel_title_scans (channel_id, next_page, started_at, done_at, failed_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (channel_id) DO UPDATE SET next_page = EXCLUDED.next_page, started_at = EXCLUDED.started_at, done_at = EXCLUDED.done_at, failed_at = EXCLUDED.failed_at`,
      [channelId, scan.nextPage, at(scan.startedAt), at(scan.doneAt), at(scan.failedAt)],
    );
  }

  private async keep(channelId: string, titles: ReadonlyArray<{ videoId: string; title: string }>): Promise<void> {
    // One statement must not name a video twice.
    const rows = [...new Map(titles.map((entry) => [entry.videoId, entry])).values()].map((entry) => ({ ...entry, key: chartTitleKey(parseSongInfo(entry.title, '').songTitle) })).filter((entry) => entry.key !== '');
    if (rows.length === 0) return;
    await this.deps.db.query(
      `INSERT INTO channel_titles (video_id, channel_id, title, title_key, read_at)
       SELECT video_id, $1, title, title_key, $5 FROM unnest($2::text[], $3::text[], $4::text[]) AS seen (video_id, title, title_key)
       ON CONFLICT (video_id) DO UPDATE SET channel_id = EXCLUDED.channel_id, title = EXCLUDED.title, title_key = EXCLUDED.title_key, read_at = EXCLUDED.read_at`,
      [channelId, rows.map((row) => row.videoId), rows.map((row) => row.title), rows.map((row) => row.key), new Date(this.deps.now())],
    );
  }

  /** Chart songs without an ordinary version in the review: what the names have of them joins it. */
  private async list(country: string, songs: readonly ChartSong[]): Promise<void> {
    const { db, search, review, spellings } = this.deps;
    const listed = review.chartVideos(country, songs);
    const wanted = songs.filter((song) => !(listed.get(song.rank) ?? []).some((entry) => songVersion(entry.video.title) === 'standard'));
    if (wanted.length === 0) return;
    const channels = new Map(review.channelsOf(country).map((channel) => [channel.channelId, channel.title]));
    const rows = await db.query('SELECT video_id, channel_id, title, title_key FROM channel_titles WHERE channel_id = ANY($1::text[]) AND title_key = ANY($2::text[])', [[...channels.keys()], [...new Set(wanted.map((song) => chartTitleKey(song.title)))]]);
    const byKey = new Map<string, Array<{ videoId: string; title: string; artist: string }>>();
    for (const row of rows) {
      const entry = { videoId: String(row.video_id), title: String(row.title), artist: parseSongInfo(String(row.title), channels.get(String(row.channel_id)) ?? '').artist };
      byKey.set(String(row.title_key), [...(byKey.get(String(row.title_key)) ?? []), entry]);
    }
    const ids = wanted.flatMap((song) =>
      chartMatches(song, byKey.get(chartTitleKey(song.title)) ?? [], spellings)
        .filter((entry) => !review.has(entry.videoId))
        .sort((a, b) => versionRank(songVersion(a.title)) - versionRank(songVersion(b.title)))
        .slice(0, VERSIONS_PER_SONG)
        .map((entry) => entry.videoId),
    );
    for (let i = 0; i < ids.length; i += LOOKUP) {
      const batch = ids.slice(i, i + LOOKUP);
      const answer = await search.direct(search.providerInfo.videosCost, (provider) => provider.videos(batch));
      if (!answer.ok) return;
      await review.adopt(answer.value.videos);
      const there = new Set(answer.value.videos.map((video) => video.videoId));
      const gone = batch.filter((id) => !there.has(id));
      if (gone.length > 0) await db.query('DELETE FROM channel_titles WHERE video_id = ANY($1::text[])', [gone]);
    }
  }
}
