import { groupVersions, isOrdinaryTrack, SongBook, type BookAnswer, type BookEntry, type BookSong, type ChartSong, type RawVideo } from '@gk/search';
import type { Video } from '@gk/shared-types';
import type { Db } from '../db';
import type { SearchService } from './search';
import type { VideoListService } from './video-list';

/** New names are looked for this often; the book is only made again when there are some. */
const CHECK_MS = 10 * 60_000;
/** After a start the server first answers what waited for it. */
const FIRST_MS = 30_000;
/** Entries in memory at once. */
const PAGE = 1_000;
/** What one look-up (1 unit) can ask for. */
const VIDEOS_OF_SONG = 50;
/** How often the videos were watched is asked again after this long (provider data is kept 30 days at most). */
const VIEWS_AGAIN_MS = 25 * 86_400_000;
/** Calls for that in one round, 50 videos each: all of the makers' videos within a few hours. */
const VIEW_CALLS = 200;
/** And never more than this share of the day's look-ups. */
const VIEW_SHARE = 0.85;
/** Views order the book once they are known of nearly all videos: half known, they would tell nothing. */
const VIEWS_KNOWN = 0.95;
const DAY_MS = 86_400_000;
const KEEP_MS = 60 * 60_000;
const KEPT_MAX = 500;

const pause = (): Promise<void> => new Promise((next) => setImmediate(next));

/**
 * D-251 — the noraebang book on the server: singers and songs out of the names of the karaoke
 * makers' videos (`channel_titles`, read by VideoListService). It is kept in memory and made again
 * when the makers uploaded something. Looking up in it costs no search.
 */
export class SongbookService {
  private book: SongBook | null = null;
  private madeOf = '';
  private madeAt: number | null = null;
  private viewsKnown = { videos: 0, of: 0 };
  private making: Promise<void> | null = null;
  private readonly kept = new Map<string, { at: number; videos: RawVideo[] }>();

  constructor(
    private readonly deps: {
      db: Db;
      now: () => number;
      lists: Pick<VideoListService, 'bookChannels' | 'preference'>;
      search: Pick<SearchService, 'direct' | 'spare' | 'providerInfo' | 'present' | 'karaokeFit'>;
      /** Today's popularity chart of Korea. */
      chart?: () => readonly ChartSong[];
      spellings?: (name: string) => readonly string[];
    },
  ) {}

  /** For the read-only report and the note under the list. */
  get state(): { songs: number; singers: number; madeAt: string | null; viewsKnown: number; videos: number; byViews: boolean; inChart: number } {
    return { ...(this.book?.size ?? { songs: 0, singers: 0 }), madeAt: this.madeAt === null ? null : new Date(this.madeAt).toISOString(), viewsKnown: this.viewsKnown.videos, videos: this.viewsKnown.of, byViews: this.byViews, inChart: this.book?.ranked ?? 0 };
  }

  private get byViews(): boolean {
    return this.viewsKnown.of > 0 && this.viewsKnown.videos >= this.viewsKnown.of * VIEWS_KNOWN;
  }

  /** Makes the book again when the makers' names changed, and once a day for the newly read views. The chart is put in every time. */
  refresh(): Promise<void> {
    this.making ??= this.make().then(() => this.book?.rank(this.deps.chart?.() ?? [], this.deps.spellings, pause)).finally(() => (this.making = null));
    return this.making;
  }

  private async make(): Promise<void> {
    const { db, lists, now } = this.deps;
    const channels = (await lists.bookChannels()).map((channel) => channel.channelId);
    const [seen] = await db.query<{ made: string; videos: number; known: number }>("SELECT count(*)::int AS videos, count(views_at)::int AS known, count(*) || ':' || coalesce(sum(hashtext(video_id)::bigint), 0) AS made FROM channel_titles WHERE channel_id = ANY($1::text[])", [channels]);
    this.viewsKnown = { videos: seen?.known ?? 0, of: seen?.videos ?? 0 };
    const byViews = this.byViews;
    const made = `${channels.join()}:${seen?.made ?? ''}:${byViews ? Math.floor(now() / DAY_MS) : ''}`;
    if (made === this.madeOf) return;
    const read = async function* (): AsyncGenerator<BookEntry[]> {
      for (let after = ''; ; ) {
        const rows = await db.query<{ video_id: string; channel_id: string; title: string; views: string | number | null }>('SELECT video_id, channel_id, title, views FROM channel_titles WHERE channel_id = ANY($1::text[]) AND video_id > $2 ORDER BY video_id LIMIT $3', [channels, after, PAGE]);
        if (rows.length > 0) yield rows.map((row) => ({ videoId: row.video_id, channelId: row.channel_id, title: row.title, views: byViews ? Number(row.views ?? 0) : 0 }));
        if (rows.length < PAGE) return;
        after = rows.at(-1)!.video_id;
      }
    };
    this.book = await SongBook.make(read, channels, pause);
    this.madeOf = made;
    this.madeAt = now();
  }

  /** Reads how often the makers' videos were watched, those never read first: 1 unit for 50. Stops when the day's look-ups are needed elsewhere. */
  async readViews(calls = VIEW_CALLS): Promise<void> {
    const { db, lists, now, search } = this.deps;
    const channels = (await lists.bookChannels()).map((channel) => channel.channelId);
    const due = (await db.query<{ id: string }>('SELECT video_id AS id FROM channel_titles WHERE channel_id = ANY($1::text[]) AND (views_at IS NULL OR views_at < $2) ORDER BY views_at NULLS FIRST LIMIT $3', [channels, new Date(now() - VIEWS_AGAIN_MS), calls * VIDEOS_OF_SONG])).map((row) => row.id);
    for (let i = 0; i < due.length; i += VIDEOS_OF_SONG) {
      const ids = due.slice(i, i + VIDEOS_OF_SONG);
      if (!(await search.spare(search.providerInfo.videosCost, VIEW_SHARE, 'lookup'))) return;
      const answer = await search.direct(search.providerInfo.videosCost, (provider) => provider.videos(ids));
      if (!answer.ok) return;
      const views = new Map(answer.value.videos.map((video) => [video.videoId, video.viewCount ?? 0]));
      // One that is gone counts as not watched.
      await db.query('UPDATE channel_titles t SET views = s.views, views_at = $3 FROM unnest($1::text[], $2::bigint[]) AS s (video_id, views) WHERE t.video_id = s.video_id', [ids, ids.map((id) => views.get(id) ?? 0), new Date(now())]);
      await pause();
    }
  }

  /** Null when the book has nothing of it (or is not made yet): then a search is worth its price. */
  find(query: string): BookAnswer | null {
    if (!this.book) return null;
    for (const text of [query, ...(this.deps.spellings?.(query) ?? [])]) {
      const answer = this.book.search(text);
      if (answer) return { ...answer, query };
    }
    return null;
  }

  /** The videos to sing a song of the book with, best first; those that do not play here are left out. */
  async videosOf(song: BookSong, country: string | null): Promise<Video[]> {
    const ids = (this.book?.videosOf(song) ?? []).slice(0, VIDEOS_OF_SONG);
    if (ids.length === 0) return [];
    const { search, lists } = this.deps;
    const shown = await search.karaokeFit(await search.present(await this.details(ids), country));
    // The ordinary track, and of those KY's, then JW's (D-255); one that may be refused here stands behind.
    const rank = (video: Video) => (isOrdinaryTrack(video.title) ? 0 : 100) + (video.playback === 'blocked' || video.playback === 'suspect' ? 10 : 0) + lists.preference(video.channelId) * 2 + (video.playback === 'ok' ? 0 : 1);
    return groupVersions(shown.map((video) => ({ ...video, songTitle: song.title, artist: song.artist })).sort((a, b) => rank(a) - rank(b)));
  }

  private async details(ids: readonly string[]): Promise<RawVideo[]> {
    const { db, now, search } = this.deps;
    const key = ids.join();
    const kept = this.kept.get(key);
    if (kept && now() - kept.at < KEEP_MS) return kept.videos;
    const answer = await search.direct(search.providerInfo.videosCost, (provider) => provider.videos([...ids])).catch(() => null);
    if (answer?.ok) {
      const there = new Map(answer.value.videos.map((video) => [video.videoId, video]));
      const videos = ids.flatMap((id) => there.get(id) ?? []);
      if (this.kept.size >= KEPT_MAX) this.kept.delete(this.kept.keys().next().value!);
      this.kept.set(key, { at: now(), videos });
      return videos;
    }
    // The provider cannot be asked now: what the names tell is enough to sing with.
    const names = new Map((await this.deps.lists.bookChannels()).map((channel) => [channel.channelId, channel.title]));
    const rows = new Map((await db.query<{ video_id: string; channel_id: string; title: string }>('SELECT video_id, channel_id, title FROM channel_titles WHERE video_id = ANY($1::text[])', [ids])).map((row) => [row.video_id, row]));
    return ids.flatMap((id) => {
      const row = rows.get(id);
      return row ? [{ videoId: id, title: row.title, channelId: row.channel_id, channelTitle: names.get(row.channel_id) ?? '', durationSec: null, embeddable: null, blockedIn: null, allowedIn: null, viewCount: null, live: false }] : [];
    });
  }

  startMaintenance(onError: (error: unknown) => void): () => void {
    let running = false;
    const run = () => {
      if (running) return;
      running = true;
      void this.refresh()
        .then(() => this.readViews())
        .catch(onError)
        .finally(() => (running = false));
    };
    const first = setTimeout(run, FIRST_MS);
    const timer = setInterval(run, CHECK_MS);
    first.unref();
    timer.unref();
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }
}
