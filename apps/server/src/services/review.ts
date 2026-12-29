import { catalogNumber, flatTitle, isKaraokeNotice, isShortsPiece, parseSongInfo, sameSong, songKey, songNames, songVersion, type ChartSong, type RawVideo } from '@gk/search';
import { AppError, SONG_VERSIONS, type PlaybackStatus, type SongVersion } from '@gk/shared-types';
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
  /** The whole channel is listed: there are no older videos to read. */
  end: boolean;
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
  /** "[멜로디제거]", "[남자키]" … — 'standard' for the ordinary backing track. */
  version: SongVersion;
  /** Videos of the same song of the same channel share it ('' when the song could not be told). */
  songKey: string;
  /** Catalogue number in the title ("KY.49492"), '' when there is none. */
  catalog: string;
  /** The song's name without remarks, for the popularity chart ('' when the title is not known). */
  flat: string;
}

const CHART_MATCH_KEEP_MS = 3_600_000;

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
  /** Different songs among the videos (versions of one song count once). */
  songs: number;
  /** Songs of which no ordinary version ("standard") is listed — only other versions. */
  noStandard: number;
  /** Videos of other versions (melody removed, chorus, another key): in none of the numbers above but `songs`, as they are not tested by themselves (D-194). */
  others: number;
}

export interface ReviewPace {
  /** Videos the operator's devices may review within 24 hours. */
  dailyMax: number;
  gapSeconds: number;
  /** Operator results of the last 24 hours. */
  doneToday: number;
  remaining: number;
  /** When the maximum is reached: the time one more video may be reviewed again (null otherwise). */
  resumeAt: number | null;
}

export interface ReviewDashboard {
  provider: { configured: boolean; sample: boolean };
  pace: ReviewPace;
  lastRunAt: number | null;
  totals: ReviewCounts;
  countries: Array<ReviewCounts & { country: string; channels: number }>;
  channels: Array<ReviewCounts & { channelId: string; title: string; country: string; gone: number; notSongs: number; lastSyncedAt: number | null; lastError: string; warning: boolean; backlogPending: boolean; listed: number; end: boolean }>;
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
  version: SongVersion;
  /** Place of its song in the country's chart (null: not in it). */
  chartRank: number | null;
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
/** Older videos listed in one go once every listed video of a channel was reviewed. */
export const REVIEW_CHUNK_VIDEOS = 5000;
/** A chunk is read from a little before where the last one ended: removed videos move older ones up. */
const CHUNK_OVERLAP = 200;
/** Videos without a verdict (an ad, a slow network) do not hold the next chunk back when asked for. */
const CHUNK_SKIPPED_MAX = 500;
/** Back catalogs read in one run (each costs about 200 quota units). */
const BACKLOGS_PER_RUN = 3;
export const REVIEW_DAILY_VIDEOS = 50;
const RECHECK_PER_RUN = 1000;
/** Provider data (titles …) that could not be refreshed for this long is deleted. */
export const REVIEW_STALE_AFTER_MS = 30 * DAY;
export const REVIEW_MAX_CHANNELS = 200;
/** Every registered channel together (a large karaoke channel alone has about 78,000 videos). */
const MAX_VIDEOS = 100_000;
const RUN_EVERY_MS = HOUR;
/** A channel is flagged once this many of its videos were refused and more were refused than verified. */
const WARNING_MIN_REFUSED = 3;

const resultKey = (country: string, videoId: string) => `${country}|${videoId}`;
const time = (value: unknown): number | null => (value instanceof Date ? value.getTime() : typeof value === 'string' && value ? Date.parse(value) || null : null);
const codes = (value: unknown): string[] => (typeof value === 'string' && value ? value.split(',').filter((code) => /^[A-Z]{2}$/.test(code)) : []);
const emptyCounts = (): ReviewCounts => ({ total: 0, verified: 0, unverified: 0, refused: 0, newToday: 0, songs: 0, noStandard: 0, others: 0 });
/** A channel numbers its songs when at least this share of its videos carries a catalogue number. */
const NUMBERED_SHARE = 0.5;
/** Videos a visitor's search brings into the list at most (per channel and run of the server). */
const ADOPT_MAX = 20_000;

export interface ReviewServiceDeps {
  db: Db;
  now: () => number;
  search: Pick<SearchService, 'direct' | 'providerInfo'>;
  playback: Pick<PlaybackService, 'report' | 'adminView'>;
  config: () => Promise<{ dailyMax: number; gapSeconds: number }>;
  /** D-177: the popularity chart of a country; its songs are reviewed first. */
  chart?: (country: string) => readonly ChartSong[];
  /** A singer's known spellings in other scripts. */
  spellings?: (name: string) => readonly string[];
}

/** Lower case, without marks and punctuation — for matching a query against titles. */
/** Short Latin words ("iu", "bts") match whole words only, not the inside of others ("stadium"). */
const SHORT_LATIN = /^[a-z0-9]{1,3}$/;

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
      db.query('SELECT channel_id, title, country, added_at, last_synced_at, last_error, depth, catalog_end FROM review_channels'),
      db.query('SELECT video_id, channel_id, title, duration_sec, embeddable, blocked_in, allowed_in, live, added_at, initial, rank, checked_at, gone_at, version, song_key, catalog FROM review_videos'),
      db.query('SELECT video_id, country, verdict, source, code, at FROM review_results'),
    ]);
    this.channels.clear();
    this.videos.clear();
    this.numberedCache = null;
    this.chartMatches.clear();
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
        end: row.catalog_end === true,
      });
    }
    for (const row of videos) {
      const title = String(row.title ?? '');
      const channelId = String(row.channel_id);
      // Rows written before versions were known are read from the title; without one, what was stored.
      const told = title ? this.tell(title, channelId) : { version: SONG_VERSIONS.includes(row.version as SongVersion) ? (row.version as SongVersion) : 'standard', songKey: String(row.song_key ?? ''), catalog: String(row.catalog ?? ''), flat: '' };
      this.videos.set(String(row.video_id), {
        ...told,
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

  private numberedCache: Set<string> | null = null;

  /** Channels that number their songs ("(KY.49492)"): their videos without a number are not songs. */
  private numbered(): Set<string> {
    if (this.numberedCache) return this.numberedCache;
    const tally = new Map<string, { all: number; numbered: number }>();
    for (const video of this.videos.values()) {
      if (video.goneAt !== null) continue;
      const entry = tally.get(video.channelId) ?? { all: 0, numbered: 0 };
      entry.all += 1;
      if (video.catalog) entry.numbered += 1;
      tally.set(video.channelId, entry);
    }
    this.numberedCache = new Set([...tally].filter(([, entry]) => entry.numbered >= entry.all * NUMBERED_SHARE).map(([channelId]) => channelId));
    return this.numberedCache;
  }

  /**
   * D-185 — an announcement, a contest, a trailer …: a video without a number of a channel that
   * numbers its songs, or one whose title says so. Also for videos that are not listed here.
   */
  isNotice(video: Pick<RawVideo, 'title' | 'channelId'>): boolean {
    return catalogNumber(video.title) === null && (this.numbered().has(video.channelId) || isKaraokeNotice(video.title));
  }

  /** What the titles told: the counts of the live board go through all of them. An entry that changes is a new one. */
  private readonly songs = new WeakMap<ReviewVideo, boolean>();

  /** Not an announcement and not a piece for the shorts feed. */
  isSong(video: ReviewVideo): boolean {
    if (video.catalog !== '') return true;
    // The title of an entry not refreshed for 30 days is gone: only the channel can tell then.
    if (this.numbered().has(video.channelId)) return false;
    let song = this.songs.get(video);
    if (song === undefined) this.songs.set(video, (song = !isKaraokeNotice(video.title) && !isShortsPiece(video)));
    return song;
  }

  /** State of a listed video in a country; null for removed videos and for videos that are not songs (not counted at all). */
  stateOf(video: ReviewVideo, country: string): ReviewState | null {
    if (video.goneAt !== null || !this.isSong(video)) return null;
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
    const times: number[] = [];
    for (const result of this.results.values()) if (result.source === 'operator' && result.at > since) times.push(result.at);
    const doneToday = times.length;
    const remaining = Math.max(0, dailyMax - doneToday);
    // The window is the last 24 hours: a place opens when the oldest results in it are a day old.
    let resumeAt: number | null = null;
    if (remaining <= 0 && times.length > 0) {
      times.sort((a, b) => a - b);
      resumeAt = times[Math.min(times.length - 1, doneToday - dailyMax)]! + DAY;
    }
    return { dailyMax, gapSeconds, doneToday, remaining, resumeAt };
  }

  // ---- channels --------------------------------------------------------------------------------

  private async saveChannel(channel: ReviewChannel): Promise<void> {
    this.channels.set(channel.channelId, channel);
    await this.deps.db.query(
      `INSERT INTO review_channels (channel_id, title, country, added_at, last_synced_at, last_error, depth, catalog_end) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (channel_id) DO UPDATE SET title = EXCLUDED.title, country = EXCLUDED.country, last_synced_at = EXCLUDED.last_synced_at, last_error = EXCLUDED.last_error, depth = EXCLUDED.depth, catalog_end = EXCLUDED.catalog_end`,
      [channel.channelId, channel.title, channel.country, new Date(channel.addedAt), channel.lastSyncedAt ? new Date(channel.lastSyncedAt) : null, channel.lastError, channel.depth, channel.end],
    );
  }

  private saveVideo(video: ReviewVideo): Promise<void> {
    return this.saveVideos([video]);
  }

  /** Several rows per statement: a back catalog is thousands of videos. */
  private async saveVideos(videos: readonly ReviewVideo[]): Promise<void> {
    const COLUMNS = 16;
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
          video.version,
          video.songKey,
          video.catalog,
        );
        return `(${Array.from({ length: COLUMNS }, (_, column) => `$${index * COLUMNS + column + 1}`).join(', ')})`;
      });
      await this.deps.db.query(
        `INSERT INTO review_videos (video_id, channel_id, title, duration_sec, embeddable, blocked_in, allowed_in, live, added_at, initial, rank, checked_at, gone_at, version, song_key, catalog)
         VALUES ${rows.join(', ')}
         ON CONFLICT (video_id) DO UPDATE SET channel_id = EXCLUDED.channel_id, title = EXCLUDED.title, duration_sec = EXCLUDED.duration_sec, embeddable = EXCLUDED.embeddable,
           blocked_in = EXCLUDED.blocked_in, allowed_in = EXCLUDED.allowed_in, live = EXCLUDED.live, rank = EXCLUDED.rank, checked_at = EXCLUDED.checked_at, gone_at = EXCLUDED.gone_at,
           version = EXCLUDED.version, song_key = EXCLUDED.song_key, catalog = EXCLUDED.catalog`,
        values,
      );
      for (const video of batch) this.videos.set(video.videoId, video);
      this.numberedCache = null;
      this.chartMatches.clear();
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
      ...this.tell(raw.title, channelId),
    };
  }

  /** Version, song and catalogue number as the title tells them. */
  private tell(title: string, channelId: string): Pick<ReviewVideo, 'version' | 'songKey' | 'catalog' | 'flat'> {
    const info = parseSongInfo(title, this.channels.get(channelId)?.title ?? '');
    return { version: songVersion(title), songKey: songKey({ channelId, ...info }), catalog: catalogNumber(title) ?? '', flat: flatTitle(title) };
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
      // The back catalog reached the oldest video: there is nothing older to read later.
      const end = channel.end || (mode === 'backlog' && answer.value.end === true);
      await this.saveChannel({ ...channel, title: answer.value.channelTitle || channel.title, lastSyncedAt: now(), lastError: '', depth, end });
    } catch (error) {
      await this.saveChannel({ ...channel, lastError: error instanceof AppError ? error.code : 'failed' });
    }
    return added;
  }

  /**
   * The next older part of a long channel: `REVIEW_CHUNK_VIDEOS` more, behind the ones listed.
   * Videos already listed are not added again (only their details are refreshed). Returns how many
   * videos were added, or why nothing was read.
   */
  private async readChunk(channel: ReviewChannel): Promise<number | 'budget' | 'failed'> {
    const { search } = this.deps;
    const from = Math.max(0, channel.depth - CHUNK_OVERLAP);
    const to = channel.depth + REVIEW_CHUNK_VIDEOS;
    // One unit per page of 50 up to the end of the chunk, one per 50 videos looked up, one for the channel.
    const cost = search.providerInfo.videosCost * (Math.ceil(to / 50) + Math.ceil((to - from) / 50) + 1);
    try {
      const answer = await search.direct(cost, (provider) => provider.channelUploads(channel.channelId, to, undefined, from));
      if (!answer.ok) {
        await this.saveChannel({ ...channel, lastError: answer.reason });
        return answer.reason === 'budget' ? 'budget' : 'failed';
      }
      const rows: ReviewVideo[] = [];
      let room = MAX_VIDEOS - this.videos.size;
      let added = 0;
      let full = false;
      for (const [index, raw] of answer.value.videos.entries()) {
        if (!this.videos.has(raw.videoId)) {
          if (room <= 0) {
            full = true;
            break;
          }
          room -= 1;
          added += 1;
        }
        // Older than everything listed so far: old stock, not new uploads.
        rows.push(this.merge(raw, channel.channelId, from + index, true));
      }
      await this.saveVideos(rows);
      await this.saveChannel({
        ...channel,
        title: answer.value.channelTitle || channel.title,
        lastError: full ? 'list_full' : '',
        depth: full ? channel.depth : to,
        end: !full && answer.value.end === true,
      });
      return added;
    } catch (error) {
      await this.saveChannel({ ...channel, lastError: error instanceof AppError ? error.code : 'failed' });
      return 'failed';
    }
  }

  /** Unverified ordinary versions of a channel in its own country: what the review waits for. */
  private unverifiedOf(channel: ReviewChannel): number {
    let count = 0;
    for (const video of this.videos.values()) if (video.channelId === channel.channelId && video.version === 'standard' && this.stateOf(video, channel.country) === 'unverified') count += 1;
    return count;
  }

  /**
   * May the next older part of this channel be listed? Only once its back catalog was read, when
   * the channel has more, nothing listed waits for review (up to `skipped` videos the operator's
   * device could not judge), the list has room, and the channel is not flagged for refusals.
   */
  private chunkDue(channel: ReviewChannel, skipped = 0): boolean {
    if (channel.lastSyncedAt === null || channel.end || channel.depth < REVIEW_BACKLOG_VIDEOS) return false;
    if (channel.lastError === 'list_full' || this.videos.size >= MAX_VIDEOS) return false;
    if (this.flagged(channel)) return false;
    return this.unverifiedOf(channel) <= Math.min(skipped, CHUNK_SKIPPED_MAX);
  }

  /** More refused than verified (and at least a few refused): no more of this channel by itself. */
  private flagged(channel: ReviewChannel): boolean {
    let verified = 0;
    let refused = 0;
    for (const video of this.videos.values()) {
      if (video.channelId !== channel.channelId) continue;
      const state = this.stateOf(video, channel.country);
      if (state === 'verified') verified += 1;
      else if (state === 'refused') refused += 1;
    }
    return refused >= WARNING_MIN_REFUSED && refused > verified;
  }

  /**
   * The operator's queue of a country ran empty: list the next older part of its channels now
   * (not waiting for the hourly run). `skipped` is how many videos this device could not judge.
   */
  nextChunk(country: string, skipped = 0): Promise<{ added: number; state: 'added' | 'end' | 'waiting' | 'budget' | 'failed' }> {
    return this.serial(async () => {
      await this.ready();
      const where = country.toUpperCase();
      const mine = [...this.channels.values()].filter((channel) => channel.country === where);
      if (mine.length > 0 && mine.every((channel) => channel.end)) return { added: 0, state: 'end' as const };
      const due = mine.filter((channel) => this.chunkDue(channel, skipped));
      if (due.length === 0) return { added: 0, state: 'waiting' as const };
      let added = 0;
      let problem: 'budget' | 'failed' | null = null;
      for (const channel of due.slice(0, BACKLOGS_PER_RUN)) {
        const result = await this.readChunk(channel);
        if (typeof result === 'number') added += result;
        else problem = result;
      }
      if (added > 0) return { added, state: 'added' as const };
      if (problem) return { added: 0, state: problem };
      // Read, but every video was listed already: the channel may have ended there.
      return { added: 0, state: mine.every((channel) => this.channels.get(channel.channelId)?.end) ? ('end' as const) : ('waiting' as const) };
    });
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
      const channel: ReviewChannel = known ? { ...known, country: input.country.toUpperCase() } : { channelId: input.channelId, title: '', country: input.country.toUpperCase(), addedAt: now(), lastSyncedAt: null, lastError: '', depth: 0, end: false };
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
      // Channels whose listed videos are all reviewed: their next older part (one per run).
      const due = [...this.channels.values()].find((channel) => this.chunkDue(channel));
      if (due) await this.readChunk(due);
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
    const perChannel = new Map<string, ReviewCounts & { gone: number; notSongs: number }>();
    const songsOf = new Map<string, Map<string, boolean>>(); // channel → song → has an ordinary version
    for (const channel of this.channels.values()) {
      perChannel.set(channel.channelId, { ...emptyCounts(), gone: 0, notSongs: 0 });
      songsOf.set(channel.channelId, new Map());
    }
    for (const video of this.videos.values()) {
      const channel = this.channels.get(video.channelId);
      const counts = perChannel.get(video.channelId);
      if (!channel || !counts) continue;
      const state = this.stateOf(video, channel.country);
      if (state === null) {
        if (video.goneAt !== null) counts.gone += 1;
        else counts.notSongs += 1;
        continue;
      }
      if (video.version === 'standard') {
        counts.total += 1;
        counts[state] += 1;
        if (!video.initial && now - video.addedAt < DAY) counts.newToday += 1;
      } else counts.others += 1;
      const songs = songsOf.get(video.channelId)!;
      const key = video.songKey || `video:${video.videoId}`;
      songs.set(key, (songs.get(key) ?? false) || video.version === 'standard');
    }
    for (const [channelId, songs] of songsOf) {
      const counts = perChannel.get(channelId)!;
      counts.songs = songs.size;
      counts.noStandard = [...songs.values()].filter((hasStandard) => !hasStandard).length;
    }
    const channels = [...this.channels.values()]
      .map((channel) => {
        const counts = perChannel.get(channel.channelId)!;
        return { ...counts, channelId: channel.channelId, title: channel.title, country: channel.country, lastSyncedAt: channel.lastSyncedAt, lastError: channel.lastError, warning: counts.refused >= WARNING_MIN_REFUSED && counts.refused > counts.verified, backlogPending: channel.depth < REVIEW_BACKLOG_VIDEOS, listed: channel.depth, end: channel.end };
      })
      .sort((a, b) => a.country.localeCompare(b.country) || b.total - a.total);
    const byCountry = new Map<string, ReviewCounts & { country: string; channels: number }>();
    const totals = emptyCounts();
    for (const channel of channels) {
      const entry = byCountry.get(channel.country) ?? { ...emptyCounts(), country: channel.country, channels: 0 };
      entry.channels += 1;
      for (const key of ['total', 'verified', 'unverified', 'refused', 'newToday', 'songs', 'noStandard', 'others'] as const) {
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

  // ---- the popularity chart (D-177) ----------------------------------------------------------

  /** Countries channels are registered for. */
  async chartCountries(): Promise<string[]> {
    await this.ready();
    return [...new Set([...this.channels.values()].map((channel) => channel.country))];
  }

  /** The channels registered for a country. */
  channelsOf(country: string): ReviewChannel[] {
    return [...this.channels.values()].filter((channel) => channel.country === country.toUpperCase());
  }

  has(videoId: string): boolean {
    return this.videos.has(videoId);
  }

  /** The listed ordinary versions of chart songs, by rank; songs without one are left out (D-194). */
  chartVideos(country: string, songs: readonly ChartSong[]): Map<number, Array<{ video: RawVideo; state: ReviewState }>> {
    const found = new Map<number, Array<{ video: RawVideo; state: ReviewState }>>();
    if (songs.length === 0) return found;
    const where = country.toUpperCase();
    for (const [rank, ids] of this.chartMatched(where, songs)) {
      const own = ids.flatMap((id) => {
        const video = this.videos.get(id);
        const state = video ? this.stateOf(video, where) : null;
        return state ? [{ video: this.rawOf(video!), state }] : [];
      });
      if (own.length > 0) found.set(rank, own);
    }
    return found;
  }

  /** Which videos are of which chart song. Kept until a video joins, the chart changes or an hour passed (names in other scripts are learned meanwhile): the start screen asks every minute. */
  private readonly chartMatches = new Map<string, { songs: string; at: number; ids: Map<number, string[]> }>();

  private chartMatched(where: string, songs: readonly ChartSong[]): Map<number, string[]> {
    const { now, spellings } = this.deps;
    const key = songs.map((song) => `${song.rank}|${song.title}|${song.artist}`).join('\n');
    const kept = this.chartMatches.get(where);
    if (kept && kept.songs === key && now() - kept.at < CHART_MATCH_KEEP_MS) return kept.ids;
    const channels = new Map([...this.channels].filter(([, channel]) => channel.country === where).map(([id, channel]) => [id, flatTitle(channel.title)]));
    const videos = [...this.videos.values()].filter((video) => video.version === 'standard' && channels.has(video.channelId));
    const ids = new Map<number, string[]>();
    for (const song of songs) {
      const { titles, singers } = songNames(song, spellings);
      // Its letters hold the song's name and the singer's: a quick look before the title is read (`sameSong`).
      const own = videos.filter((video) => titles.some((name) => video.flat.includes(name)) && singers.some((name) => video.flat.includes(name) || channels.get(video.channelId)!.includes(name)) && sameSong(this.rawOf(video), song, spellings));
      if (own.length > 0) ids.set(song.rank, own.map((video) => video.videoId));
    }
    this.chartMatches.set(where, { songs: key, at: now(), ids });
    return ids;
  }

  private rawOf(video: ReviewVideo): RawVideo {
    return {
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
    };
  }

  /**
   * Unverified videos of the channels registered for a country — the songs of its chart first, then
   * new uploads. Ordinary backing tracks only (D-194): other versions are for visitors who choose them.
   */
  async queue(country: string, limit: number, offset = 0): Promise<{ country: string; total: number; videos: ReviewQueueItem[] }> {
    await this.ready();
    const where = country.toUpperCase();
    const now = this.deps.now();
    const open = [...this.videos.values()].filter((video) => video.version === 'standard' && this.channels.get(video.channelId)?.country === where && this.stateOf(video, where) === 'unverified');
    const ranks = new Map<string, number>();
    for (const [rank, videos] of this.chartVideos(where, this.deps.chart?.(where) ?? [])) for (const { video } of videos) if (!ranks.has(video.videoId)) ranks.set(video.videoId, rank);
    const place = (video: ReviewVideo) => ranks.get(video.videoId) ?? Number.MAX_SAFE_INTEGER;
    // What people sing now comes first (D-177): the chart's songs by rank, then new uploads.
    open.sort((a, b) => Number(ranks.has(b.videoId)) - Number(ranks.has(a.videoId)) || place(a) - place(b) || Number(a.initial) - Number(b.initial) || b.addedAt - a.addedAt || a.rank - b.rank);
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
        version: video.version,
        chartRank: ranks.get(video.videoId) ?? null,
      })),
    };
  }

  /**
   * Videos of registered channels that a visitor's search turned up and that are not listed yet
   * (mostly older ordinary versions, beyond the newest 5,000). They join the list like old stock:
   * not "new", reviewed like every other video. No provider call is made for this.
   */
  adopt(videos: readonly RawVideo[]): Promise<number> {
    const candidates = videos.filter((video) => this.channels.has(video.channelId) && !this.videos.has(video.videoId));
    if (candidates.length === 0 || !this.loaded) return Promise.resolve(0);
    return this.serial(async () => {
      let room = Math.min(MAX_VIDEOS - this.videos.size, ADOPT_MAX);
      const rows: ReviewVideo[] = [];
      for (const raw of candidates) {
        if (room <= 0 || this.videos.has(raw.videoId) || !this.channels.has(raw.channelId)) continue;
        room -= 1;
        rows.push(this.merge(raw, raw.channelId, REVIEW_BACKLOG_VIDEOS, true));
      }
      await this.saveVideos(rows);
      return rows.length;
    });
  }

  /** The titles of the listed videos (for the names of singers in other scripts). */
  *titles(): Iterable<{ videoId: string; title: string; channelTitle: string }> {
    for (const video of this.videos.values()) {
      if (video.goneAt === null && video.title) yield { videoId: video.videoId, title: video.title, channelTitle: this.channels.get(video.channelId)?.title ?? '' };
    }
  }

  /**
   * Listed videos whose title contains every word of the query — the answer to a search while the
   * provider cannot be asked. Only entries refreshed within the last 30 days are used.
   * `wholeWords`: every word must be a whole word of the title (for names in another script).
   */
  catalog(query: string, limit = 200, wholeWords = false): RawVideo[] {
    const words = fold(query).split(' ').filter(Boolean);
    if (words.length === 0) return [];
    const fresh = this.deps.now() - REVIEW_STALE_AFTER_MS;
    const found: RawVideo[] = [];
    for (const video of this.videos.values()) {
      // Announcements, challenges and the like are no songs to sing.
      if (video.goneAt !== null || !video.title || video.checkedAt < fresh || !this.isSong(video)) continue;
      const title = ` ${fold(video.title)} `;
      if (!words.every((word) => title.includes(wholeWords || SHORT_LATIN.test(word) ? ` ${word} ` : word))) continue;
      found.push(this.rawOf(video));
      if (found.length >= limit) break;
    }
    return found;
  }
}
