import type { RawVideo } from '@gk/search';
import { AppError, type PlaybackStatus } from '@gk/shared-types';
import type { Db } from '../db';
import type { PlaybackService } from './playback';
import type { SearchService } from './search';

/**
 * Review engine (M02 / M03 / M14).
 *
 * Karaoke channels upload new backing videos every day. The operator registers channels, each for
 * one country; this service
 *  - reads their new uploads once a day through the official Data API (metadata only),
 *  - checks what YouTube itself says per country (embedding allowed, regional restrictions),
 *  - keeps, per video and country, what real playback showed — a visitor's player in that
 *    country, or the operator's own device through the review queue,
 *  - looks every listed video up again from time to time and drops removed / private ones.
 *
 * Whether a video really plays can only be seen in a player in that country. Nothing here plays
 * anything: a video stays "unverified" until a real player has reported.
 *
 * What is kept how long: titles and the other provider data are refreshed by the daily look-up
 * and deleted when they could not be refreshed for 30 days (provider data is not kept longer
 * unrefreshed). Review results — video id, country, verdict — are this service's own observations
 * and stay.
 */
export type ReviewState = 'verified' | 'unverified' | 'refused';
export type ReviewVerdict = 'verified' | 'refused';
export type ReviewSource = 'visitor' | 'operator';

export interface ReviewChannel {
  channelId: string;
  title: string;
  country: string;
  addedAt: number;
  lastSyncedAt: number | null;
  lastError: string;
  /** How many of the newest videos the back-catalog reading asked for (0: only the first reading so far). */
  depth: number;
}

export interface ReviewVideo {
  videoId: string;
  channelId: string;
  title: string;
  durationSec: number | null;
  embeddable: boolean | null;
  blockedIn: string[];
  allowedIn: string[] | null;
  live: boolean;
  addedAt: number;
  /** Listed when the channel was registered (not a "new upload"). */
  initial: boolean;
  /** Position in the channel's list at the time it was read (0 = newest). */
  rank: number;
  checkedAt: number;
  goneAt: number | null;
}

export interface ReviewResult {
  verdict: ReviewVerdict;
  source: ReviewSource;
  code: string;
  at: number;
}

export interface ReviewCounts {
  total: number;
  verified: number;
  unverified: number;
  refused: number;
  /** Uploads found in the last 24 hours. */
  newToday: number;
}

export interface ReviewPace {
  /** Videos the operator's devices may review within 24 hours. */
  dailyMax: number;
  gapSeconds: number;
  /** Operator results of the last 24 hours. */
  doneToday: number;
  remaining: number;
}

export interface ReviewDashboard {
  provider: { configured: boolean; sample: boolean };
  pace: ReviewPace;
  lastRunAt: number | null;
  totals: ReviewCounts;
  countries: Array<ReviewCounts & { country: string; channels: number }>;
  channels: Array<ReviewCounts & { channelId: string; title: string; country: string; gone: number; lastSyncedAt: number | null; lastError: string; warning: boolean; backlogPending: boolean }>;
  /** Channels whose videos played for visitors and that are not registered yet. */
  candidates: Array<{ channelId: string; country: string; okVideos: number }>;
}

export interface ReviewQueueItem {
  videoId: string;
  title: string;
  channelId: string;
  channelTitle: string;
  durationSec: number | null;
  addedAt: number;
  isNew: boolean;
}

export const REVIEW_ERRORS = {
  REVIEW_CHANNEL_NOT_FOUND: 'REVIEW_CHANNEL_NOT_FOUND',
  REVIEW_PROVIDER_UNAVAILABLE: 'REVIEW_PROVIDER_UNAVAILABLE',
  REVIEW_TOO_MANY_CHANNELS: 'REVIEW_TOO_MANY_CHANNELS',
} as const;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A channel is read again when its last reading is older than this. */
export const REVIEW_SYNC_EVERY_MS = 20 * HOUR;
/** Every listed video is looked up again after this long (removed / private videos are dropped). */
export const REVIEW_RECHECK_EVERY_MS = DAY;
/** Read at once when a channel is registered. */
export const REVIEW_INITIAL_VIDEOS = 200;
/** The back catalog: this many of the newest videos are listed by the first run after registering. */
export const REVIEW_BACKLOG_VIDEOS = 5000;
/** Back catalogs read in one run (each costs about 200 quota units). */
const BACKLOGS_PER_RUN = 3;
export const REVIEW_DAILY_VIDEOS = 50;
const RECHECK_PER_RUN = 1000;
/** Provider data (titles …) that could not be refreshed for this long is deleted. */
export const REVIEW_STALE_AFTER_MS = 30 * DAY;
export const REVIEW_MAX_CHANNELS = 200;
const MAX_VIDEOS = 60_000;
const RUN_EVERY_MS = HOUR;
/** A channel is flagged once this many of its videos were refused and more were refused than verified. */
const WARNING_MIN_REFUSED = 3;

const resultKey = (country: string, videoId: string) => `${country}|${videoId}`;
const time = (value: unknown): number | null => (value instanceof Date ? value.getTime() : typeof value === 'string' && value ? Date.parse(value) || null : null);
const codes = (value: unknown): string[] => (typeof value === 'string' && value ? value.split(',').filter((code) => /^[A-Z]{2}$/.test(code)) : []);
const emptyCounts = (): ReviewCounts => ({ total: 0, verified: 0, unverified: 0, refused: 0, newToday: 0 });

export interface ReviewServiceDeps {
  db: Db;
  now: () => number;
  search: Pick<SearchService, 'direct' | 'providerInfo'>;
  playback: Pick<PlaybackService, 'report' | 'adminView'>;
  config: () => Promise<{ dailyMax: number; gapSeconds: number }>;
}

/** Lower case, without marks and punctuation — for matching a query against titles. */
const fold = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export class ReviewService {
  private readonly channels = new Map<string, ReviewChannel>();
  private readonly videos = new Map<string, ReviewVideo>();
  private readonly results = new Map<string, ReviewResult>();
  private loaded = false;
  private lastRunAt: number | null = null;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: ReviewServiceDeps) {}

  /** Writes and provider runs happen one after another. */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work);
    this.tail = run.catch(() => undefined);
    return run;
  }

  async load(): Promise<void> {
    const { db } = this.deps;
    const [channels, videos, results] = await Promise.all([
      db.query('SELECT channel_id, title, country, added_at, last_synced_at, last_error, depth FROM review_channels'),
      db.query('SELECT video_id, channel_id, title, duration_sec, embeddable, blocked_in, allowed_in, live, added_at, initial, rank, checked_at, gone_at FROM review_videos'),
      db.query('SELECT video_id, country, verdict, source, code, at FROM review_results'),
    ]);
    this.channels.clear();
    this.videos.clear();
    this.results.clear();
    for (const row of channels) {
      this.channels.set(String(row.channel_id), {
        channelId: String(row.channel_id),
        title: String(row.title ?? ''),
        country: String(row.country ?? ''),
        addedAt: time(row.added_at) ?? 0,
        lastSyncedAt: time(row.last_synced_at),
        lastError: String(row.last_error ?? ''),
        depth: Number(row.depth) || 0,
      });
    }
    for (const row of videos) {
      this.videos.set(String(row.video_id), {
        videoId: String(row.video_id),
        channelId: String(row.channel_id),
        title: String(row.title ?? ''),
        durationSec: typeof row.duration_sec === 'number' ? row.duration_sec : null,
        embeddable: typeof row.embeddable === 'boolean' ? row.embeddable : null,
        blockedIn: codes(row.blocked_in),
        allowedIn: row.allowed_in === null || row.allowed_in === undefined ? null : codes(row.allowed_in),
        live: row.live === true,
        addedAt: time(row.added_at) ?? 0,
        initial: row.initial === true,
        rank: Number(row.rank) || 0,
        checkedAt: time(row.checked_at) ?? 0,
        goneAt: time(row.gone_at),
      });
    }
    for (const row of results) {
      const verdict = row.verdict === 'verified' ? 'verified' : 'refused';
      this.results.set(resultKey(String(row.country), String(row.video_id)), { verdict, source: row.source === 'operator' ? 'operator' : 'visitor', code: String(row.code ?? ''), at: time(row.at) ?? 0 });
    }
    this.loaded = true;
  }

  private async ready(): Promise<void> {
    if (!this.loaded) await this.load();
  }

  // ---- what is known about one video in one country ------------------------------------------

  /** What YouTube itself says: false when the video cannot be played embedded in this country. */
  private allowedByProvider(video: ReviewVideo, country: string): boolean {
    if (video.live || video.embeddable === false) return false;
    if (video.blockedIn.includes(country)) return false;
    if (video.allowedIn && !video.allowedIn.includes(country)) return false;
    return true;
  }

  /** State of a listed video in a country; null for removed videos (they are not counted at all). */
  stateOf(video: ReviewVideo, country: string): ReviewState | null {
    if (video.goneAt !== null) return null;
    if (!this.allowedByProvider(video, country)) return 'refused';
    const result = this.results.get(resultKey(country, video.videoId));
    return result ? result.verdict : 'unverified';
  }

  /**
   * For the search ranking: what the review knows about this video in this country. A verified
   * video is listed before unverified ones; a refused one goes to the end.
   */
  lookup(videoId: string, country: string | null): PlaybackStatus | null {
    const where = country?.toUpperCase() ?? '';
    const video = this.videos.get(videoId);
    if (!video || video.goneAt !== null) return null;
    const result = this.results.get(resultKey(where, videoId));
    if (!result) return null;
    return result.verdict === 'verified' ? 'ok' : 'blocked';
  }

  // ---- results ---------------------------------------------------------------------------------

  private async store(videoId: string, country: string, result: ReviewResult): Promise<void> {
    this.results.set(resultKey(country, videoId), result);
    await this.deps.db.query(
      `INSERT INTO review_results (video_id, country, verdict, source, code, at) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (video_id, country) DO UPDATE SET verdict = EXCLUDED.verdict, source = EXCLUDED.source, code = EXCLUDED.code, at = EXCLUDED.at`,
      [videoId, country, result.verdict, result.source, result.code, new Date(result.at)],
    );
  }

  /**
   * A visitor's player reported. `status` is what the playback reports now say about the video:
   * "ok" verifies it; a refusal counts only once it is confirmed ("blocked"), never on one word.
   */
  noteVisitor(videoId: string, country: string | null, status: PlaybackStatus | null): Promise<void> {
    return this.serial(async () => {
      await this.ready();
      if (!this.videos.has(videoId) || (status !== 'ok' && status !== 'blocked')) return;
      const where = country?.toUpperCase() ?? '';
      if (!where) return; // a result without a country verifies nothing
      await this.store(videoId, where, { verdict: status === 'ok' ? 'verified' : 'refused', source: 'visitor', code: '', at: this.deps.now() });
    });
  }

  /** The operator played videos of the queue on their own device, in `country`. */
  recordOperator(country: string, entries: ReadonlyArray<{ videoId: string; verdict: ReviewVerdict; code?: string | undefined }>): Promise<{ stored: number; pace: ReviewPace }> {
    return this.serial(async () => {
      await this.ready();
      const where = country.toUpperCase();
      let stored = 0;
      let left = (await this.pace()).remaining;
      for (const entry of entries) {
        const video = this.videos.get(entry.videoId);
        if (!video) continue;
        // The daily maximum is the server's to keep: results past it are not taken.
        if (left <= 0) break;
        left -= 1;
        const code = (entry.code ?? '').slice(0, 64);
        await this.store(entry.videoId, where, { verdict: entry.verdict, source: 'operator', code, at: this.deps.now() });
        // The search ranking learns it at once, like from any player — the operator's word is trusted.
        await this.deps.playback.report({ videoId: entry.videoId, channelId: video.channelId, country: where, outcome: entry.verdict === 'verified' ? 'ok' : 'blocked', code, reporter: 'operator', trusted: true });
        stored += 1;
      }
      return { stored, pace: await this.pace() };
    });
  }

  /** The operator's pace settings and how much of today's maximum is used (last 24 hours). */
  async pace(): Promise<ReviewPace> {
    const { dailyMax, gapSeconds } = await this.deps.config();
    const since = this.deps.now() - DAY;
    let doneToday = 0;
    for (const result of this.results.values()) if (result.source === 'operator' && result.at > since) doneToday += 1;
    return { dailyMax, gapSeconds, doneToday, remaining: Math.max(0, dailyMax - doneToday) };
  }

  // ---- channels --------------------------------------------------------------------------------

  private async saveChannel(channel: ReviewChannel): Promise<void> {
    this.channels.set(channel.channelId, channel);
    await this.deps.db.query(
      `INSERT INTO review_channels (channel_id, title, country, added_at, last_synced_at, last_error, depth) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (channel_id) DO UPDATE SET title = EXCLUDED.title, country = EXCLUDED.country, last_synced_at = EXCLUDED.last_synced_at, last_error = EXCLUDED.last_error, depth = EXCLUDED.depth`,
      [channel.channelId, channel.title, channel.country, new Date(channel.addedAt), channel.lastSyncedAt ? new Date(channel.lastSyncedAt) : null, channel.lastError, channel.depth],
    );
  }

  private saveVideo(video: ReviewVideo): Promise<void> {
    return this.saveVideos([video]);
  }

  /** Several rows per statement: a back catalog is thousands of videos. */
  private async saveVideos(videos: readonly ReviewVideo[]): Promise<void> {
    const COLUMNS = 13;
    for (let start = 0; start < videos.length; start += 200) {
      const batch = videos.slice(start, start + 200);
      const values: unknown[] = [];
      const rows = batch.map((video, index) => {
        values.push(
          video.videoId,
          video.channelId,
          video.title,
          video.durationSec,
          video.embeddable,
          video.blockedIn.join(','),
          video.allowedIn ? video.allowedIn.join(',') : null,
          video.live,
          new Date(video.addedAt),
          video.initial,
          video.rank,
          new Date(video.checkedAt),
          video.goneAt ? new Date(video.goneAt) : null,
        );
        return `(${Array.from({ length: COLUMNS }, (_, column) => `$${index * COLUMNS + column + 1}`).join(', ')})`;
      });
      await this.deps.db.query(
        `INSERT INTO review_videos (video_id, channel_id, title, duration_sec, embeddable, blocked_in, allowed_in, live, added_at, initial, rank, checked_at, gone_at)
         VALUES ${rows.join(', ')}
         ON CONFLICT (video_id) DO UPDATE SET channel_id = EXCLUDED.channel_id, title = EXCLUDED.title, duration_sec = EXCLUDED.duration_sec, embeddable = EXCLUDED.embeddable,
           blocked_in = EXCLUDED.blocked_in, allowed_in = EXCLUDED.allowed_in, live = EXCLUDED.live, rank = EXCLUDED.rank, checked_at = EXCLUDED.checked_at, gone_at = EXCLUDED.gone_at`,
        values,
      );
      for (const video of batch) this.videos.set(video.videoId, video);
    }
  }

  private merge(raw: RawVideo, channelId: string, rank: number, initial: boolean): ReviewVideo {
    const now = this.deps.now();
    const known = this.videos.get(raw.videoId);
    return {
      videoId: raw.videoId,
      channelId,
      title: raw.title,
      durationSec: raw.durationSec,
      embeddable: raw.embeddable,
      blockedIn: raw.blockedIn ?? [],
      allowedIn: raw.allowedIn,
      live: raw.live,
      addedAt: known?.addedAt ?? now,
      initial: known?.initial ?? initial,
      rank,
      checkedAt: now,
      goneAt: null,
    };
  }

  /**
   * Read a channel's newest uploads. Returns how many new uploads were found.
   *  - 'register': the first reading — everything listed is what the channel already had.
   *  - 'daily': the newest few — what is not listed yet is a new upload.
   *  - 'backlog': the back catalog — unlisted videos older than a listed one are old stock, only
   *    those in front of every listed video are new uploads.
   */
  private async syncChannel(channel: ReviewChannel, max: number, mode: 'register' | 'daily' | 'backlog'): Promise<number> {
    const { search, now } = this.deps;
    const cost = search.providerInfo.uploadsPageCost * Math.ceil(max / 50);
    const depth = mode === 'backlog' ? max : channel.depth;
    let added = 0;
    try {
      const answer = await search.direct(cost, (provider) => provider.channelUploads(channel.channelId, max));
      if (!answer.ok) {
        await this.saveChannel({ ...channel, lastError: answer.reason });
        return 0;
      }
      if (!answer.value.channelTitle && answer.value.videos.length === 0) {
        await this.saveChannel({ ...channel, lastSyncedAt: now(), lastError: 'channel_not_found' });
        return 0;
      }
      const firstListed = answer.value.videos.findIndex((raw) => this.videos.has(raw.videoId));
      const rows: ReviewVideo[] = [];
      let room = MAX_VIDEOS - this.videos.size;
      for (const [rank, raw] of answer.value.videos.entries()) {
        let initial = mode === 'register';
        if (!this.videos.has(raw.videoId)) {
          if (room <= 0) break;
          room -= 1;
          if (mode === 'backlog') initial = firstListed === -1 || rank > firstListed;
          if (!initial) added += 1;
        }
        rows.push(this.merge(raw, channel.channelId, rank, initial));
      }
      await this.saveVideos(rows);
      await this.saveChannel({ ...channel, title: answer.value.channelTitle || channel.title, lastSyncedAt: now(), lastError: '', depth });
    } catch (error) {
      await this.saveChannel({ ...channel, lastError: error instanceof AppError ? error.code : 'failed' });
    }
    return added;
  }

  /** Register a channel for a country and list its newest videos. */
  addChannel(input: { channelId: string; country: string }): Promise<ReviewChannel> {
    return this.serial(async () => {
      await this.ready();
      const { search, now } = this.deps;
      const known = this.channels.get(input.channelId);
      if (!known && this.channels.size >= REVIEW_MAX_CHANNELS) {
        throw new AppError(REVIEW_ERRORS.REVIEW_TOO_MANY_CHANNELS, `At most ${REVIEW_MAX_CHANNELS} channels can be registered`, { module: 'M14', status: 400 });
      }
      if (!search.providerInfo.configured) throw new AppError(REVIEW_ERRORS.REVIEW_PROVIDER_UNAVAILABLE, 'The search provider is not connected', { module: 'M14', status: 503 });
      const channel: ReviewChannel = known ? { ...known, country: input.country.toUpperCase() } : { channelId: input.channelId, title: '', country: input.country.toUpperCase(), addedAt: now(), lastSyncedAt: null, lastError: '', depth: 0 };
      await this.saveChannel(channel);
      await this.syncChannel(channel, REVIEW_INITIAL_VIDEOS, 'register');
      const stored = this.channels.get(input.channelId)!;
      if (stored.lastError === 'channel_not_found') {
        await this.removeNow(input.channelId);
        throw new AppError(REVIEW_ERRORS.REVIEW_CHANNEL_NOT_FOUND, 'This channel does not exist', { module: 'M14', status: 404 });
      }
      if (stored.lastError && stored.lastSyncedAt === null) {
        await this.removeNow(input.channelId);
        throw new AppError(REVIEW_ERRORS.REVIEW_PROVIDER_UNAVAILABLE, `The channel could not be read (${stored.lastError})`, { module: 'M14', status: 503 });
      }
      return stored;
    });
  }

  private async removeNow(channelId: string): Promise<boolean> {
    if (!this.channels.has(channelId)) return false;
    const { db } = this.deps;
    await db.query('DELETE FROM review_results WHERE video_id IN (SELECT video_id FROM review_videos WHERE channel_id = $1)', [channelId]);
    await db.query('DELETE FROM review_videos WHERE channel_id = $1', [channelId]);
    await db.query('DELETE FROM review_channels WHERE channel_id = $1', [channelId]);
    await this.load();
    return true;
  }

  /** Remove a channel with its videos and their review results (playback reports stay). */
  removeChannel(channelId: string): Promise<boolean> {
    return this.serial(async () => {
      await this.ready();
      return this.removeNow(channelId);
    });
  }

  // ---- the daily run ---------------------------------------------------------------------------

  /** Look listed videos up again; those the provider no longer returns were removed or made private. */
  private async recheck(): Promise<void> {
    const { search, now } = this.deps;
    const due = [...this.videos.values()]
      .filter((video) => now() - video.checkedAt >= REVIEW_RECHECK_EVERY_MS)
      .sort((a, b) => a.checkedAt - b.checkedAt)
      .slice(0, RECHECK_PER_RUN);
    for (let i = 0; i < due.length; i += 50) {
      const batch = due.slice(i, i + 50);
      const answer = await search.direct(search.providerInfo.videosCost, (provider) => provider.videos(batch.map((video) => video.videoId)));
      if (!answer.ok) return;
      const found = new Map(answer.value.videos.map((video) => [video.videoId, video]));
      for (const video of batch) {
        const raw = found.get(video.videoId);
        if (raw) await this.saveVideo(this.merge(raw, video.channelId, video.rank, video.initial));
        // Removed or private: what the provider said about it earlier is not kept either.
        else await this.saveVideo({ ...video, title: '', checkedAt: now(), goneAt: video.goneAt ?? now() });
      }
    }
  }

  /** Provider data that could not be refreshed for 30 days is deleted; the review results stay. */
  private async dropStale(): Promise<void> {
    const limit = this.deps.now() - REVIEW_STALE_AFTER_MS;
    const stale = [...this.videos.values()].filter((video) => video.checkedAt < limit && (video.title !== '' || video.durationSec !== null));
    if (stale.length === 0) return;
    await this.saveVideos(stale.map((video) => ({ ...video, title: '', durationSec: null })));
  }

  /**
   * Read the channels that are due (all of them with `force`) and look old entries up again.
   * Returns how many new videos were found.
   */
  run(options: { force?: boolean } = {}): Promise<{ channels: number; newVideos: number }> {
    return this.serial(async () => {
      await this.ready();
      const { now } = this.deps;
      let read = 0;
      let newVideos = 0;
      for (const channel of [...this.channels.values()]) {
        if (!options.force && channel.lastSyncedAt !== null && now() - channel.lastSyncedAt < REVIEW_SYNC_EVERY_MS) continue;
        newVideos += await this.syncChannel(channel, channel.lastSyncedAt === null ? REVIEW_INITIAL_VIDEOS : REVIEW_DAILY_VIDEOS, channel.lastSyncedAt === null ? 'register' : 'daily');
        read += 1;
      }
      // Back catalogs: a few channels per run, so one run never uses up the day's quota.
      const waiting = [...this.channels.values()].filter((channel) => channel.lastSyncedAt !== null && channel.depth < REVIEW_BACKLOG_VIDEOS);
      for (const channel of waiting.slice(0, BACKLOGS_PER_RUN)) newVideos += await this.syncChannel(channel, REVIEW_BACKLOG_VIDEOS, 'backlog');
      try {
        await this.recheck();
      } catch {
        // The provider failed: the entries stay as they are and are looked up at the next run.
      }
      await this.dropStale();
      this.lastRunAt = now();
      return { channels: read, newVideos };
    });
  }

  /** Run at start (a sleeping server wakes up with a fresh process) and then every hour. */
  startMaintenance(onError?: (error: unknown) => void): () => void {
    const tick = (): void => {
      this.run().catch((error: unknown) => onError?.(error));
    };
    tick();
    const timer = setInterval(tick, RUN_EVERY_MS);
    timer.unref();
    return () => clearInterval(timer);
  }

  // ---- for the operator ------------------------------------------------------------------------

  async dashboard(): Promise<ReviewDashboard> {
    await this.ready();
    const now = this.deps.now();
    const perChannel = new Map<string, ReviewCounts & { gone: number }>();
    for (const channel of this.channels.values()) perChannel.set(channel.channelId, { ...emptyCounts(), gone: 0 });
    for (const video of this.videos.values()) {
      const channel = this.channels.get(video.channelId);
      const counts = perChannel.get(video.channelId);
      if (!channel || !counts) continue;
      const state = this.stateOf(video, channel.country);
      if (state === null) {
        counts.gone += 1;
        continue;
      }
      counts.total += 1;
      counts[state] += 1;
      if (!video.initial && now - video.addedAt < DAY) counts.newToday += 1;
    }
    const channels = [...this.channels.values()]
      .map((channel) => {
        const counts = perChannel.get(channel.channelId)!;
        return { ...counts, channelId: channel.channelId, title: channel.title, country: channel.country, lastSyncedAt: channel.lastSyncedAt, lastError: channel.lastError, warning: counts.refused >= WARNING_MIN_REFUSED && counts.refused > counts.verified, backlogPending: channel.depth < REVIEW_BACKLOG_VIDEOS };
      })
      .sort((a, b) => a.country.localeCompare(b.country) || b.total - a.total);
    const byCountry = new Map<string, ReviewCounts & { country: string; channels: number }>();
    const totals = emptyCounts();
    for (const channel of channels) {
      const entry = byCountry.get(channel.country) ?? { ...emptyCounts(), country: channel.country, channels: 0 };
      entry.channels += 1;
      for (const key of ['total', 'verified', 'unverified', 'refused', 'newToday'] as const) {
        entry[key] += channel[key];
        totals[key] += channel[key];
      }
      byCountry.set(channel.country, entry);
    }
    const playback = await this.deps.playback.adminView(500);
    const candidates = playback.channels
      .filter((entry) => entry.status === 'ok' && entry.country && entry.okVideos >= 3 && !this.channels.has(entry.channelId))
      .map((entry) => ({ channelId: entry.channelId, country: entry.country, okVideos: entry.okVideos }))
      .sort((a, b) => b.okVideos - a.okVideos)
      .slice(0, 20);
    const info = this.deps.search.providerInfo;
    return {
      provider: { configured: info.configured, sample: info.id === 'fixture' },
      pace: await this.pace(),
      lastRunAt: this.lastRunAt,
      totals,
      countries: [...byCountry.values()].sort((a, b) => b.total - a.total || a.country.localeCompare(b.country)),
      channels,
      candidates,
    };
  }

  /** Unverified videos of the channels registered for a country — new uploads first. */
  async queue(country: string, limit: number, offset = 0): Promise<{ country: string; total: number; videos: ReviewQueueItem[] }> {
    await this.ready();
    const where = country.toUpperCase();
    const now = this.deps.now();
    const open = [...this.videos.values()].filter((video) => this.channels.get(video.channelId)?.country === where && this.stateOf(video, where) === 'unverified');
    open.sort((a, b) => Number(a.initial) - Number(b.initial) || b.addedAt - a.addedAt || a.rank - b.rank);
    return {
      country: where,
      total: open.length,
      videos: open.slice(offset, offset + limit).map((video) => ({
        videoId: video.videoId,
        title: video.title,
        channelId: video.channelId,
        channelTitle: this.channels.get(video.channelId)?.title ?? '',
        durationSec: video.durationSec,
        addedAt: video.addedAt,
        isNew: !video.initial && now - video.addedAt < DAY,
      })),
    };
  }

  /**
   * Listed videos whose title contains every word of the query — the answer to a search while the
   * provider cannot be asked. Only entries refreshed within the last 30 days are used.
   */
  catalog(query: string, limit = 200): RawVideo[] {
    const words = fold(query).split(' ').filter(Boolean);
    if (words.length === 0) return [];
    const fresh = this.deps.now() - REVIEW_STALE_AFTER_MS;
    const found: RawVideo[] = [];
    for (const video of this.videos.values()) {
      if (video.goneAt !== null || !video.title || video.checkedAt < fresh) continue;
      const title = ` ${fold(video.title)} `;
      if (!words.every((word) => title.includes(word))) continue;
      found.push({
        videoId: video.videoId,
        title: video.title,
        channelId: video.channelId,
        channelTitle: this.channels.get(video.channelId)?.title ?? '',
        durationSec: video.durationSec,
        embeddable: video.embeddable,
        blockedIn: video.blockedIn.length > 0 ? video.blockedIn : null,
        allowedIn: video.allowedIn,
        viewCount: null,
        live: video.live,
      });
      if (found.length >= limit) break;
    }
    return found;
  }
}
