import { groupVersions, isOrdinaryTrack, SongBook, type BookAnswer, type BookEntry, type BookSong, type RawVideo } from '@gk/search';
import type { Video } from '@gk/shared-types';
import type { Db } from '../db';
import type { SearchService } from './search';
import type { VideoListService } from './video-list';

/** New names are looked for this often; the book is only made again when there are some. */
const CHECK_MS = 10 * 60_000;
/** After a start the server first answers what waited for it. */
const FIRST_MS = 30_000;
const PAGE = 5_000;
/** What one look-up (1 unit) can ask for. */
const VIDEOS_OF_SONG = 50;
const KEEP_MS = 60 * 60_000;
const KEPT_MAX = 500;

const pause = (): Promise<void> => new Promise((next) => setImmediate(next));

/**
 * D-250 — the noraebang book on the server: singers and songs out of the names of the karaoke
 * makers' videos (`channel_titles`, read by VideoListService). It is kept in memory and made again
 * when the makers uploaded something. Looking up in it costs no search.
 */
export class SongbookService {
  private book: SongBook | null = null;
  private madeOf = '';
  private madeAt: number | null = null;
  private making: Promise<void> | null = null;
  private readonly kept = new Map<string, { at: number; videos: RawVideo[] }>();

  constructor(
    private readonly deps: {
      db: Db;
      now: () => number;
      lists: Pick<VideoListService, 'bookChannels'>;
      search: Pick<SearchService, 'direct' | 'providerInfo' | 'present' | 'karaokeFit'>;
      spellings?: (name: string) => readonly string[];
    },
  ) {}

  /** For the read-only report and the note under the list. */
  get state(): { songs: number; singers: number; madeAt: string | null } {
    return { ...(this.book?.size ?? { songs: 0, singers: 0 }), madeAt: this.madeAt === null ? null : new Date(this.madeAt).toISOString() };
  }

  /** Makes the book again when the makers' names changed. */
  refresh(): Promise<void> {
    this.making ??= this.make().finally(() => (this.making = null));
    return this.making;
  }

  private async make(): Promise<void> {
    const { db, lists, now } = this.deps;
    const channels = (await lists.bookChannels()).map((channel) => channel.channelId);
    const [seen] = await db.query<{ made: string }>("SELECT count(*) || ':' || coalesce(sum(hashtext(video_id)::bigint), 0) AS made FROM channel_titles WHERE channel_id = ANY($1::text[])", [channels]);
    const made = `${channels.join()}:${seen?.made ?? ''}`;
    if (made === this.madeOf) return;
    const entries: BookEntry[] = [];
    for (let after = ''; ; ) {
      const rows = await db.query<{ video_id: string; channel_id: string; title: string }>('SELECT video_id, channel_id, title FROM channel_titles WHERE channel_id = ANY($1::text[]) AND video_id > $2 ORDER BY video_id LIMIT $3', [channels, after, PAGE]);
      for (const row of rows) entries.push({ videoId: row.video_id, channelId: row.channel_id, title: row.title });
      if (rows.length < PAGE) break;
      after = rows.at(-1)!.video_id;
      await pause();
    }
    const work = SongBook.make(entries, channels);
    let step = work.next();
    while (!step.done) {
      await pause();
      step = work.next();
    }
    this.book = step.value;
    this.madeOf = made;
    this.madeAt = now();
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
    const { search } = this.deps;
    const shown = await search.karaokeFit(await search.present(await this.details(ids), country));
    const rank = (video: Video) => (isOrdinaryTrack(video.title) ? 0 : 2) + (video.playback === 'ok' ? 0 : 1);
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
    const run = () => void this.refresh().catch(onError);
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
