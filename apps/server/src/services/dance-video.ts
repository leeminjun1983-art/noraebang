import { DANCE_VIDEO_CANDIDATES, type RawVideo } from '@gk/search';
import { AppError } from '@gk/shared-types';
import type { TimeSection } from '@gk/dance-coach';
import type { Db } from '../db';
import { quotaDay } from './api-usage';
import type { SearchService } from './search';

/** One choreography video offered for a karaoke video. */
export interface DanceVideoCandidate {
  videoId: string;
  title: string;
  channelTitle: string;
  durationSec: number | null;
  /** D-138: where it starts against the karaoke video (dance time = karaoke time + offsetSec), when the operator matched it. */
  offsetSec?: number;
  /** D-147: a shift on top of offsetSec from these seconds of the karaoke video on (absent: none). */
  sections?: TimeSection[];
  /** D-138: that start was checked against this very karaoke video (false: against another one of the song). */
  synced?: boolean;
  /** D-139: the song's music video instead of a dance (absent: a dance). */
  kind?: 'dance' | 'mv';
}

export type DanceVideoReason = 'no_match' | 'unknown_song' | 'unavailable' | 'busy';

export interface DanceVideoAnswer {
  candidates: DanceVideoCandidate[];
  /** Why there is nothing to offer; null when candidates were found. */
  reason: DanceVideoReason | null;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/**
 * YouTube API data may be kept 30 days at most (Developer Policies III.E.4). Found links are used
 * for 28 days and deleted after 29, so that clean-up running late never crosses the line.
 */
const FOUND_TTL_MS = 28 * DAY_MS;
const DELETE_AFTER_MS = 29 * DAY_MS;
/** A song without a dance video is asked again the next day (one may have been uploaded). */
const NONE_TTL_MS = DAY_MS;
/**
 * Calls that cost quota per quota day for this feature alone, so that the singing search keeps its
 * share of the daily budget — also when someone asks for many made-up video ids. A song already
 * looked up costs nothing.
 */
export const DANCE_SEARCHES_PER_DAY = 20;
export const DANCE_TITLE_LOOKUPS_PER_DAY = 40;

/** What is stored per candidate: what is shown, and what decides where it may be shown. */
interface StoredCandidate extends DanceVideoCandidate {
  embeddable: boolean | null;
  blockedIn: string[] | null;
  allowedIn: string[] | null;
  channelId: string;
  /** D-107: found by the search for one person dancing the song (a cover), not the practice video. */
  solo?: boolean;
}

interface LinkRow {
  candidates: unknown;
  found: boolean;
  looked_up_at: Date | string;
  [key: string]: unknown;
}

const strings = (value: unknown): string[] | null => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : null);

const readCandidate = (value: unknown): StoredCandidate | null => {
  if (typeof value !== 'object' || value === null) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.videoId !== 'string' || typeof item.title !== 'string' || typeof item.channelTitle !== 'string') return null;
  return {
    videoId: item.videoId,
    title: item.title,
    channelTitle: item.channelTitle,
    durationSec: typeof item.durationSec === 'number' ? item.durationSec : null,
    embeddable: typeof item.embeddable === 'boolean' ? item.embeddable : null,
    blockedIn: strings(item.blockedIn),
    allowedIn: strings(item.allowedIn),
    channelId: typeof item.channelId === 'string' ? item.channelId : '',
    ...(item.solo === true ? { solo: true } : {}),
  };
};

const asRaw = (c: StoredCandidate): RawVideo => ({
  videoId: c.videoId,
  title: c.title,
  channelId: c.channelId,
  channelTitle: c.channelTitle,
  durationSec: c.durationSec,
  embeddable: c.embeddable,
  blockedIn: c.blockedIn,
  allowedIn: c.allowedIn,
  viewCount: null,
  live: false,
});

/**
 * M12 choreography video (D-095): the dance practice video of the song on screen, shown in its
 * own YouTube player beside the karaoke video. Remembers which videos were found for a song, so
 * that a song costs one provider search a month at most. What may be shown where (region,
 * refusals reported by players) is decided each time candidates are served. Nothing about
 * visitors is kept.
 */
export class DanceVideoService {
  private readonly inflight = new Map<string, Promise<StoredCandidate[] | DanceVideoReason>>();
  /**
   * New songs are looked up one after another: the daily budget is checked before a call and
   * counted after it, so calls running side by side could together pass it.
   */
  private queue: Promise<unknown> = Promise.resolve();
  private used = { day: '', title: 0, search: 0 };

  constructor(
    private readonly db: Db,
    private readonly search: SearchService,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async forVideo(videoId: string, country: string | null): Promise<DanceVideoAnswer> {
    let found = await this.stored(videoId);
    if (found === null) {
      let running = this.inflight.get(videoId);
      if (!running) {
        const turn = this.queue.then(() => this.lookUp(videoId));
        this.queue = turn.catch(() => undefined);
        running = turn.finally(() => this.inflight.delete(videoId));
        this.inflight.set(videoId, running);
      }
      found = await running;
    }
    if (typeof found === 'string') return { candidates: [], reason: found };
    const candidates: DanceVideoCandidate[] = [];
    for (const candidate of found) {
      if (candidates.length >= DANCE_VIDEO_CANDIDATES) break;
      if (!(await this.search.danceVideoAllowed(asRaw(candidate), country))) continue;
      candidates.push({ videoId: candidate.videoId, title: candidate.title, channelTitle: candidate.channelTitle, durationSec: candidate.durationSec });
    }
    return { candidates, reason: candidates.length > 0 ? null : 'no_match' };
  }

  /**
   * D-114: every dance video stored for a song, one person dancing first (the operator scans
   * them one after another). Nothing is searched here: forVideo and addSolo do that.
   */
  async allFor(videoId: string): Promise<Array<DanceVideoCandidate & { solo: boolean }>> {
    const rows = await this.db.query<{ candidates: unknown }>('SELECT candidates FROM dance_video_links WHERE video_id = $1', [videoId]);
    const stored = Array.isArray(rows[0]?.candidates) ? rows[0].candidates.flatMap((item) => readCandidate(item) ?? []) : [];
    const out: Array<DanceVideoCandidate & { solo: boolean }> = [];
    for (const candidate of stored) {
      if (!(await this.search.danceVideoAllowed(asRaw(candidate), null))) continue;
      out.push({ videoId: candidate.videoId, title: candidate.title, channelTitle: candidate.channelTitle, durationSec: candidate.durationSec, solo: candidate.solo === true });
    }
    return out.sort((a, b) => Number(b.solo) - Number(a.solo));
  }

  private async stored(videoId: string): Promise<StoredCandidate[] | DanceVideoReason | null> {
    const rows = await this.db.query<LinkRow>('SELECT candidates, found, looked_up_at, practice_searched FROM dance_video_links WHERE video_id = $1', [videoId]);
    const row = rows[0];
    if (!row) return null;
    const age = this.now() - new Date(row.looked_up_at).getTime();
    if (age > (row.found ? FOUND_TTL_MS : NONE_TTL_MS)) return null;
    let candidates = Array.isArray(row.candidates) ? row.candidates.flatMap((item) => readCandidate(item) ?? []) : [];
    // D-117: only one person dancing it was looked for (automatic learning): the practice video
    // visitors see is looked for now; the covers found stay with it.
    if (row.practice_searched === false) {
      candidates = candidates.filter((candidate) => !candidate.solo);
      if (candidates.length === 0) return null;
    }
    return candidates.length > 0 ? candidates : 'no_match';
  }

  private admit = (kind: 'title' | 'search'): boolean => {
    const day = quotaDay(this.now());
    if (this.used.day !== day) this.used = { day, title: 0, search: 0 };
    const limit = kind === 'title' ? DANCE_TITLE_LOOKUPS_PER_DAY : DANCE_SEARCHES_PER_DAY;
    if (this.used[kind] >= limit) return false;
    this.used[kind] += 1;
    return true;
  };

  /**
   * D-138 — for the operator's matching: the practice videos and those of one person dancing the
   * song (two searches a month at most), outside the visitors' daily limits; the provider's budget
   * for the day still applies. Every video found, with what decides where it may be shown.
   */
  async findAll(videoId: string): Promise<{ videos: RawVideo[]; busy: boolean }> {
    const always = () => true;
    const turn = this.queue.then(async () => {
      // A karaoke video that is gone has nothing to find.
      const gone = (error: unknown): 'no_match' => {
        if (error instanceof AppError && error.status === 404) return 'no_match';
        throw error;
      };
      const first = (await this.stored(videoId)) ?? (await this.lookUp(videoId, always).catch(gone));
      const solo = first === 'busy' || first === 'unavailable' ? first : await this.searchSolo(videoId, always);
      return first === 'busy' || first === 'unavailable' || solo === 'busy' || solo === 'unavailable';
    });
    this.queue = turn.catch(() => undefined);
    const busy = await turn;
    const rows = await this.db.query<{ candidates: unknown }>('SELECT candidates FROM dance_video_links WHERE video_id = $1', [videoId]);
    const found = Array.isArray(rows[0]?.candidates) ? rows[0].candidates.flatMap((item) => readCandidate(item) ?? []) : [];
    const videos: RawVideo[] = [];
    for (const candidate of found) if (await this.search.danceVideoAllowed(asRaw(candidate), null)) videos.push(asRaw(candidate));
    return { videos, busy };
  }

  private async lookUp(videoId: string, admit = this.admit): Promise<StoredCandidate[] | DanceVideoReason> {
    let found: Awaited<ReturnType<SearchService['danceVideos']>>;
    try {
      found = await this.search.danceVideos({ videoId, admit });
    } catch (error) {
      // An unknown video is the visitor's mistake; anything else means "not now".
      if (error instanceof AppError && error.status === 404) throw error;
      return 'unavailable';
    }
    if (found.reason === 'budget' || found.reason === 'limit') return 'busy';
    const candidates: StoredCandidate[] = found.videos.map((video) => ({
      videoId: video.videoId,
      title: video.title.slice(0, 200),
      channelTitle: video.channelTitle.slice(0, 200),
      durationSec: video.durationSec,
      embeddable: video.embeddable,
      blockedIn: video.blockedIn,
      allowedIn: video.allowedIn,
      channelId: video.channelId,
    }));
    await this.remember(videoId, candidates);
    if (found.reason === 'unknown_song') return 'unknown_song';
    return candidates.length > 0 ? candidates : 'no_match';
  }

  /**
   * D-107 — for the automatic learning: adds the videos of one person dancing the song (covers) to
   * what was found for it, with one more search, once per look-up. One dancer is learned more
   * surely than a group. Within the same daily limits as every other dance video search.
   */
  async addSolo(videoId: string): Promise<'added' | 'none' | 'busy' | 'unavailable'> {
    const turn = this.queue.then(() => this.searchSolo(videoId, this.admit));
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  /**
   * D-117 — one more song for the automatic learning today, within the operator's daily number
   * (each song costs one search, 100 units, and the look-up of its title).
   */
  async admitAutoSong(limit: number): Promise<boolean> {
    // In the database, so that a server woken from sleep (a new process) does not start counting again.
    const rows = await this.db.query(
      `INSERT INTO dance_auto_usage (day, songs) VALUES ($1, 1)
       ON CONFLICT (day) DO UPDATE SET songs = dance_auto_usage.songs + 1 WHERE dance_auto_usage.songs < $2
       RETURNING songs`,
      [quotaDay(this.now()), limit],
    );
    return rows.length > 0 && limit >= 1;
  }

  /**
   * D-117 — for the automatic learning: one person dancing the song is the only thing looked for
   * (one search). Counted by admitAutoSong, not against the visitors' daily limits; the whole
   * day's budget of the provider still applies.
   */
  async findSolo(videoId: string): Promise<'added' | 'none' | 'busy' | 'unavailable'> {
    const turn = this.queue.then(async () => {
      const exists = await this.db.query('SELECT 1 FROM dance_video_links WHERE video_id = $1', [videoId]);
      if (exists.length > 0) return this.searchSolo(videoId, () => true);
      let found: Awaited<ReturnType<SearchService['danceVideos']>>;
      try {
        found = await this.search.danceVideos({ videoId, admit: () => true, solo: true });
      } catch (error) {
        if (!(error instanceof AppError && error.status === 404)) return 'unavailable';
        found = { videos: [], reason: 'unknown_song' };
      }
      if (found.reason === 'budget' || found.reason === 'limit') return 'busy';
      const candidates: StoredCandidate[] = found.videos.map((video) => ({ ...this.toStored(video), solo: true }));
      await this.db.query(
        `INSERT INTO dance_video_links (video_id, candidates, found, looked_up_at, solo_searched, practice_searched) VALUES ($1, $2::jsonb, $3, $4, true, false)
         ON CONFLICT (video_id) DO NOTHING`,
        [videoId, JSON.stringify(candidates), candidates.length > 0, new Date(this.now()).toISOString()],
      );
      return candidates.length > 0 ? 'added' : 'none';
    });
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  private toStored(video: RawVideo): StoredCandidate {
    return {
      videoId: video.videoId,
      title: video.title.slice(0, 200),
      channelTitle: video.channelTitle.slice(0, 200),
      durationSec: video.durationSec,
      embeddable: video.embeddable,
      blockedIn: video.blockedIn,
      allowedIn: video.allowedIn,
      channelId: video.channelId,
    };
  }

  private async searchSolo(videoId: string, admit: (kind: 'title' | 'search') => boolean): Promise<'added' | 'none' | 'busy' | 'unavailable'> {
    const rows = await this.db.query<{ candidates: unknown; solo_searched: boolean }>('SELECT candidates, solo_searched FROM dance_video_links WHERE video_id = $1', [videoId]);
    const row = rows[0];
    if (!row || row.solo_searched) return 'none';
    let found: Awaited<ReturnType<SearchService['danceVideos']>>;
    try {
      found = await this.search.danceVideos({ videoId, admit, solo: true });
    } catch (error) {
      if (!(error instanceof AppError && error.status === 404)) return 'unavailable';
      found = { videos: [], reason: 'unknown_song' };
    }
    if (found.reason === 'budget' || found.reason === 'limit') return 'busy';
    const kept = Array.isArray(row.candidates) ? row.candidates.flatMap((item) => readCandidate(item) ?? []) : [];
    const known = new Set(kept.map((candidate) => candidate.videoId));
    const added: StoredCandidate[] = found.videos
      .filter((video) => !known.has(video.videoId))
      .map((video) => ({
        videoId: video.videoId,
        title: video.title.slice(0, 200),
        channelTitle: video.channelTitle.slice(0, 200),
        durationSec: video.durationSec,
        embeddable: video.embeddable,
        blockedIn: video.blockedIn,
        allowedIn: video.allowedIn,
        channelId: video.channelId,
        solo: true,
      }));
    // The practice videos stay first (they are what visitors see beside the song).
    const all = [...kept, ...added];
    await this.db.query('UPDATE dance_video_links SET candidates = $2::jsonb, found = $3, solo_searched = true WHERE video_id = $1', [videoId, JSON.stringify(all), all.length > 0]);
    return added.length > 0 ? 'added' : 'none';
  }

  private async remember(videoId: string, candidates: StoredCandidate[]): Promise<void> {
    const at = new Date(this.now()).toISOString();
    // D-117: covers found by the automatic learning before the practice video was looked for stay.
    await this.db.query(
      `INSERT INTO dance_video_links AS d (video_id, candidates, found, looked_up_at, solo_searched) VALUES ($1, $2::jsonb, $3, $4, false)
       ON CONFLICT (video_id) DO UPDATE SET
         candidates = EXCLUDED.candidates || CASE WHEN d.practice_searched THEN '[]'::jsonb ELSE COALESCE(
           (SELECT jsonb_agg(c) FROM jsonb_array_elements(d.candidates) AS c
             WHERE c->>'solo' = 'true' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(EXCLUDED.candidates) AS e WHERE e->>'videoId' = c->>'videoId')), '[]'::jsonb) END,
         found = EXCLUDED.found OR NOT d.practice_searched AND jsonb_array_length(d.candidates) > 0,
         looked_up_at = EXCLUDED.looked_up_at,
         solo_searched = NOT d.practice_searched AND d.solo_searched,
         practice_searched = true`,
      [videoId, JSON.stringify(candidates), candidates.length > 0, at],
    );
  }

  /** Old links are removed at start and every hour, also while nobody uses the feature. */
  startMaintenance(onError?: (error: unknown) => void): () => void {
    const run = (): void => {
      this.prune().catch((error: unknown) => onError?.(error));
    };
    run();
    const timer = setInterval(run, HOUR_MS);
    timer.unref();
    return () => clearInterval(timer);
  }

  /** Removes what is close to the age YouTube allows to keep. */
  async prune(): Promise<number> {
    const before = new Date(this.now() - DELETE_AFTER_MS).toISOString();
    const rows = await this.db.query<{ video_id: string }>('DELETE FROM dance_video_links WHERE looked_up_at < $1 RETURNING video_id', [before]);
    return rows.length;
  }
}
