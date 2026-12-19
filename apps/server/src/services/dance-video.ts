import { DANCE_VIDEO_CANDIDATES, type RawVideo } from '@gk/search';
import { AppError } from '@gk/shared-types';
import type { Db } from '../db';
import { quotaDay } from './api-usage';
import type { SearchService } from './search';

/** One choreography video offered for a karaoke video. */
export interface DanceVideoCandidate {
  videoId: string;
  title: string;
  channelTitle: string;
  durationSec: number | null;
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

  private async stored(videoId: string): Promise<StoredCandidate[] | DanceVideoReason | null> {
    const rows = await this.db.query<LinkRow>('SELECT candidates, found, looked_up_at FROM dance_video_links WHERE video_id = $1', [videoId]);
    const row = rows[0];
    if (!row) return null;
    const age = this.now() - new Date(row.looked_up_at).getTime();
    if (age > (row.found ? FOUND_TTL_MS : NONE_TTL_MS)) return null;
    const candidates = Array.isArray(row.candidates) ? row.candidates.flatMap((item) => readCandidate(item) ?? []) : [];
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

  private async lookUp(videoId: string): Promise<StoredCandidate[] | DanceVideoReason> {
    let found: Awaited<ReturnType<SearchService['danceVideos']>>;
    try {
      found = await this.search.danceVideos({ videoId, admit: this.admit });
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

  private async remember(videoId: string, candidates: StoredCandidate[]): Promise<void> {
    const at = new Date(this.now()).toISOString();
    await this.db.query(
      `INSERT INTO dance_video_links (video_id, candidates, found, looked_up_at) VALUES ($1, $2::jsonb, $3, $4)
       ON CONFLICT (video_id) DO UPDATE SET candidates = EXCLUDED.candidates, found = EXCLUDED.found, looked_up_at = EXCLUDED.looked_up_at`,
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
