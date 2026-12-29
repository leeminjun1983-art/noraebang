import { createHash, randomBytes } from 'node:crypto';
import type { PlaybackLookup } from '@gk/search';
import type { PlaybackOutcome, PlaybackStatus } from '@gk/shared-types';
import type { Db } from '../db';

/**
 * What the players of real visitors reported (M03 → M02).
 *
 * Why this exists: the search provider reports some videos as "may be embedded" although the
 * official player then refuses them with "the owner does not allow playback on other websites"
 * (rights-holder policy, e.g. the official channels of karaoke companies). The only way to know is
 * to play the video in the official player, so every browser reports how that went and the
 * search ranking uses it: videos and channels that played move up, those that were refused are
 * marked and move to the end.
 *
 * Stored: video id, channel id, country and counters — no titles, no addresses, nothing about the
 * visitor. A "refused" report counts for 7 days (the owner may change the setting) and a "played"
 * report for 30 days; rows are removed 30 days after their last report.
 *
 * One report is not proof: anybody can send one. A video counts as refused ("blocked") only once
 * two different visitors reported it since it last played; until then it is a guess ("suspect").
 * Who reported is kept in memory only, as a hash salted per server start — the table stores the
 * number of different reporters, never who they were.
 */
export const PLAYBACK_CONFIRM_REPORTERS = 2;
export interface PlaybackReport {
  videoId: string;
  /** Empty when unknown (a song added by link before its details were read). */
  channelId: string;
  /** The visitor's search country; restrictions can differ between countries. */
  country: string | null;
  outcome: PlaybackOutcome;
  /** The player's error code for a refusal (e.g. PLAYER_EMBED_BLOCKED). */
  code?: string | undefined;
  /** Something that tells visitors apart (the network address). Never stored; see `PLAYBACK_CONFIRM_REPORTERS`. */
  reporter?: string | undefined;
  /** The operator's own device (review engine): one such refusal is a fact, no second reporter is needed. */
  trusted?: boolean | undefined;
}

export interface PlaybackRow {
  videoId: string;
  channelId: string;
  country: string;
  okCount: number;
  blockedCount: number;
  lastOkAt: number | null;
  lastBlockedAt: number | null;
  lastCode: string;
  /** Different visitors that reported a refusal since the video last played (capped; see `PLAYBACK_CONFIRM_REPORTERS`). */
  blockedReporters: number;
}

export interface PlaybackAdminView {
  videos: Array<PlaybackRow & { status: PlaybackStatus | null }>;
  channels: Array<{ channelId: string; country: string; status: PlaybackOutcome; okVideos: number; blockedVideos: number }>;
  blockedTtlDays: number;
  okTtlDays: number;
}

const DAY = 86_400_000;
export const PLAYBACK_BLOCKED_TTL_MS = 7 * DAY;
export const PLAYBACK_OK_TTL_MS = 30 * DAY;
const ROW_TTL_MS = 30 * DAY;
const MAX_ROWS = 50_000;
/** A channel counts as refusing playback once this many of its videos were refused and none played. */
const CHANNEL_BLOCKED_MIN_VIDEOS = 2;
const PRUNE_INTERVAL_MS = 6 * 3_600_000;

/**
 * D-225: the operator saw that it is no karaoke video. It plays very well, so neither a visitor's
 * "it played" nor the time takes this back: only the operator, by clearing its reports.
 */
export const NOT_KARAOKE = 'NOT_KARAOKE';

const rowKey = (country: string, videoId: string) => `${country}|${videoId}`;
const time = (value: unknown): number | null => (value instanceof Date ? value.getTime() : typeof value === 'string' && value ? Date.parse(value) || null : null);

export class PlaybackService {
  private readonly rows = new Map<string, PlaybackRow>();
  private channels: Map<string, { status: PlaybackOutcome | null; okVideos: number; blockedVideos: number }> | null = null;
  private loaded = false;
  /** Who reported a refusal, per row — hashes salted per server start, in memory only. */
  private readonly reporters = new Map<string, Set<string>>();
  /** Who reported that the video played, per row (same hashes, memory only). */
  private readonly okReporters = new Map<string, Set<string>>();
  private readonly salt = randomBytes(16);
  /** Read the stored reports (the table is small: ids and counters only). */
  load(): Promise<void> {
    return this.serial(() => this.loadNow());
  }
  report(report: PlaybackReport): Promise<void> {
    return this.serial(() => this.reportNow(report));
  }
  /** Forget the reports of one video (every country), or all reports. Returns how many rows were removed. */
  clear(videoId?: string): Promise<number> {
    return this.serial(() => this.clearNow(videoId));
  }
  prune(): Promise<void> {
    return this.serial(() => this.pruneNow());
  }

  /**
   * Reads and writes run one after another: a reload (start-up, clean-up timer) that overlapped a
   * write could otherwise replace the memory copy with a snapshot taken before that write.
   */
  private tail: Promise<unknown> = Promise.resolve();
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work);
    this.tail = run.catch(() => undefined);
    return run;
  }

  constructor(
    private readonly db: Db,
    private readonly now: () => number,
  ) {}

  /** Read the stored reports once (the table is small: ids and counters only). */
  private async loadNow(): Promise<void> {
    const rows = await this.db.query<Record<string, unknown>>(
      'SELECT video_id, channel_id, country, ok_count, blocked_count, last_ok_at, last_blocked_at, last_code, blocked_reporters FROM playback_reports WHERE updated_at > $1 OR last_code = $3 ORDER BY updated_at DESC LIMIT $2',
      [new Date(this.now() - ROW_TTL_MS), MAX_ROWS, NOT_KARAOKE],
    );
    this.rows.clear();
    for (const row of rows) {
      const entry: PlaybackRow = {
        videoId: String(row.video_id),
        channelId: String(row.channel_id ?? ''),
        country: String(row.country ?? ''),
        okCount: Number(row.ok_count) || 0,
        blockedCount: Number(row.blocked_count) || 0,
        lastOkAt: time(row.last_ok_at),
        lastBlockedAt: time(row.last_blocked_at),
        lastCode: String(row.last_code ?? ''),
        blockedReporters: Number(row.blocked_reporters) || 0,
      };
      this.rows.set(rowKey(entry.country, entry.videoId), entry);
    }
    this.channels = null;
    this.loaded = true;
  }

  private statusOf(row: PlaybackRow): PlaybackStatus | null {
    if (row.lastCode === NOT_KARAOKE) return 'blocked';
    const now = this.now();
    const blocked = row.lastBlockedAt !== null && now - row.lastBlockedAt < PLAYBACK_BLOCKED_TTL_MS && (row.lastOkAt === null || row.lastOkAt < row.lastBlockedAt);
    // One visitor's word is a guess; two different visitors make it a fact.
    if (blocked) return row.blockedReporters >= PLAYBACK_CONFIRM_REPORTERS ? 'blocked' : 'suspect';
    return row.lastOkAt !== null && now - row.lastOkAt < PLAYBACK_OK_TTL_MS ? 'ok' : null;
  }

  /** D-225: the operator said that it is no karaoke video. */
  isNotKaraoke(videoId: string): boolean {
    return [...this.rows.values()].some((row) => row.videoId === videoId && row.lastCode === NOT_KARAOKE);
  }

  private channelIndex() {
    if (this.channels) return this.channels;
    const index = new Map<string, { status: PlaybackOutcome | null; okVideos: number; blockedVideos: number }>();
    for (const row of this.rows.values()) {
      // What it shows says nothing about whether its channel can be played.
      if (!row.channelId || row.lastCode === NOT_KARAOKE) continue;
      const status = this.statusOf(row);
      if (!status) continue;
      const key = rowKey(row.country, row.channelId);
      const entry = index.get(key) ?? { status: null, okVideos: 0, blockedVideos: 0 };
      if (status === 'ok') entry.okVideos += 1;
      else if (status === 'blocked') entry.blockedVideos += 1;
      // A guess about one video says nothing about its channel.
      else continue;
      index.set(key, entry);
    }
    for (const entry of index.values()) {
      if (entry.okVideos === 0 && entry.blockedVideos >= CHANNEL_BLOCKED_MIN_VIDEOS) entry.status = 'blocked';
      else if (entry.okVideos > entry.blockedVideos) entry.status = 'ok';
    }
    this.channels = index;
    return index;
  }

  /** What the reports about this very video say for this country (null when nothing current is known). */
  own(videoId: string, country: string | null): PlaybackStatus | null {
    const row = this.rows.get(rowKey(country?.toUpperCase() ?? '', videoId));
    return row ? this.statusOf(row) : null;
  }

  /**
   * Did different visitors see this video play here (at least `PLAYBACK_CONFIRM_REPORTERS`)? One
   * visitor's word ranks the video, but only this makes it a reviewed result (D-089): a single
   * report can be sent by anyone, also without a browser.
   */
  playedForOthers(videoId: string, country: string | null): boolean {
    return (this.okReporters.get(rowKey(country?.toUpperCase() ?? '', videoId))?.size ?? 0) >= PLAYBACK_CONFIRM_REPORTERS && this.own(videoId, country) === 'ok';
  }

  /** What other videos of the channel did: a hint, not a fact (embedding is allowed per video). */
  hint(channelId: string, country: string | null): PlaybackStatus | null {
    if (!channelId) return null;
    const channel = this.channelIndex().get(rowKey(country?.toUpperCase() ?? '', channelId))?.status ?? null;
    return channel === 'blocked' ? 'suspect' : channel;
  }

  /** For the search ranking: the video's own reports first, then what is known about its channel. */
  readonly lookup: PlaybackLookup = (video, country) => this.own(video.videoId, country) ?? this.hint(video.channelId, country);

  private async reportNow(report: PlaybackReport): Promise<void> {
    if (!this.loaded) await this.loadNow();
    const now = this.now();
    const country = report.country?.toUpperCase() ?? '';
    const key = rowKey(country, report.videoId);
    const row = this.rows.get(key) ?? { videoId: report.videoId, channelId: '', country, okCount: 0, blockedCount: 0, lastOkAt: null, lastBlockedAt: null, lastCode: '', blockedReporters: 0 };
    if (row.lastCode === NOT_KARAOKE) return;
    if (report.channelId) row.channelId = report.channelId;
    const who = createHash('sha256').update(this.salt).update(report.reporter ?? '').digest('base64').slice(0, 16);
    if (report.outcome === 'ok') {
      row.okCount += 1;
      row.lastOkAt = now;
      // It played: earlier refusals are history, and so is who reported them.
      row.blockedReporters = 0;
      this.reporters.delete(key);
      const played = this.okReporters.get(key) ?? new Set<string>();
      if (played.size < PLAYBACK_CONFIRM_REPORTERS) played.add(who);
      if (report.trusted) for (let i = played.size; i < PLAYBACK_CONFIRM_REPORTERS; i += 1) played.add(`trusted${i}`);
      this.okReporters.delete(key);
      this.okReporters.set(key, played);
      if (this.okReporters.size > MAX_ROWS) this.okReporters.delete(this.okReporters.keys().next().value as string);
    } else {
      this.okReporters.delete(key);
      // A refusal older than its validity starts a new count.
      if (row.lastBlockedAt === null || now - row.lastBlockedAt >= PLAYBACK_BLOCKED_TTL_MS) {
        row.blockedReporters = 0;
        this.reporters.delete(key);
      }
      const seen = this.reporters.get(key) ?? new Set<string>();
      // After a restart nobody is remembered: the stored number stands and a new reporter adds to it.
      if (!seen.has(who)) {
        seen.add(who);
        row.blockedReporters = Math.min(PLAYBACK_CONFIRM_REPORTERS, Math.max(row.blockedReporters + 1, seen.size));
      }
      this.reporters.set(key, seen);
      if (report.trusted) row.blockedReporters = PLAYBACK_CONFIRM_REPORTERS;
      if (this.reporters.size > MAX_ROWS) this.reporters.delete(this.reporters.keys().next().value as string);
      row.blockedCount += 1;
      row.lastBlockedAt = now;
      // Only the operator can say that it is no karaoke video: that stays for good.
      row.lastCode = report.code === NOT_KARAOKE && !report.trusted ? '' : (report.code ?? '').slice(0, 64);
    }
    if (!this.rows.has(key) && this.rows.size >= MAX_ROWS) this.rows.delete(this.rows.keys().next().value as string);
    this.rows.set(key, row);
    this.channels = null;
    await this.db.query(
      `INSERT INTO playback_reports (video_id, country, channel_id, ok_count, blocked_count, last_ok_at, last_blocked_at, last_code, updated_at, blocked_reporters)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (video_id, country) DO UPDATE SET channel_id = EXCLUDED.channel_id, ok_count = EXCLUDED.ok_count, blocked_count = EXCLUDED.blocked_count,
         last_ok_at = EXCLUDED.last_ok_at, last_blocked_at = EXCLUDED.last_blocked_at, last_code = EXCLUDED.last_code, updated_at = EXCLUDED.updated_at, blocked_reporters = EXCLUDED.blocked_reporters`,
      [row.videoId, row.country, row.channelId, row.okCount, row.blockedCount, row.lastOkAt ? new Date(row.lastOkAt) : null, row.lastBlockedAt ? new Date(row.lastBlockedAt) : null, row.lastCode, new Date(now), row.blockedReporters],
    );
  }

  /** For the operator: what is currently marked, newest refusals first. */
  async adminView(limit = 200): Promise<PlaybackAdminView> {
    if (!this.loaded) await this.load();
    const rank = (status: PlaybackStatus | null) => (status === 'blocked' ? 2 : status === 'suspect' ? 1 : 0);
    const videos = [...this.rows.values()]
      .map((row) => ({ ...row, status: this.statusOf(row) }))
      .sort((a, b) => rank(b.status) - rank(a.status) || Math.max(b.lastBlockedAt ?? 0, b.lastOkAt ?? 0) - Math.max(a.lastBlockedAt ?? 0, a.lastOkAt ?? 0))
      .slice(0, limit);
    const channels = [...this.channelIndex().entries()]
      .filter((entry): entry is [string, { status: PlaybackOutcome; okVideos: number; blockedVideos: number }] => entry[1].status !== null)
      .map(([key, value]) => ({ country: key.slice(0, key.indexOf('|')), channelId: key.slice(key.indexOf('|') + 1), ...value }))
      .sort((a, b) => Number(b.status === 'blocked') - Number(a.status === 'blocked'))
      .slice(0, limit);
    return { videos, channels, blockedTtlDays: PLAYBACK_BLOCKED_TTL_MS / DAY, okTtlDays: PLAYBACK_OK_TTL_MS / DAY };
  }

  /** Forget the reports of one video (every country), or all reports but the operator's NOT_KARAOKE (D-231). Returns how many rows were removed. */
  private async clearNow(videoId?: string): Promise<number> {
    const removed = videoId
      ? await this.db.query<{ video_id: string }>('DELETE FROM playback_reports WHERE video_id = $1 RETURNING video_id', [videoId])
      : await this.db.query<{ video_id: string }>('DELETE FROM playback_reports WHERE last_code <> $1 RETURNING video_id', [NOT_KARAOKE]);
    for (const key of [...this.okReporters.keys()]) if (!videoId || key.endsWith(`|${videoId}`)) this.okReporters.delete(key);
    await this.loadNow();
    return removed.length;
  }

  private async pruneNow(): Promise<void> {
    await this.db.query('DELETE FROM playback_reports WHERE updated_at <= $1 AND last_code <> $2', [new Date(this.now() - ROW_TTL_MS), NOT_KARAOKE]);
    await this.loadNow();
  }

  /** Load at start and remove old reports on a timer. Returns the function that stops the timer. */
  startMaintenance(onError?: (error: unknown) => void): () => void {
    const run = (): void => {
      this.prune().catch((error: unknown) => onError?.(error));
    };
    run();
    const timer = setInterval(run, PRUNE_INTERVAL_MS);
    timer.unref();
    return () => clearInterval(timer);
  }
}
