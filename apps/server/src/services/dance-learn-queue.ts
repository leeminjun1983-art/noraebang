import { readScanChecks, type ScanChecks } from '@gk/dance-coach';
import { AppError, isVideoId, squashText } from '@gk/shared-types';
import type { Db } from '../db';

/** A song to learn next (D-102): sung often here, with a dance video found and not yet tried. */
export interface LearnQueueItem {
  songVideoId: string;
  danceVideoId: string;
  title: string;
  /** Times the song was played (all countries, as reported by the players). */
  plays: number;
  /** By one of the singers learned first (D-103). */
  priority: boolean;
  /**
   * D-107: every dance video of the song not tried yet, `danceVideoId` first; the automatic
   * learning counts the dancers in each and learns the one with the fewest. `solo`: found by the
   * search for one person dancing it.
   */
  candidates: Array<{ videoId: string; title: string; solo: boolean }>;
  /** D-113: pasted by the operator or uploaded by a registered dance channel (learned first). */
  inbox?: boolean;
}

/** D-118 — what the operator just put in: these dance videos, then their channels' other videos. */
export interface LearnFocus {
  videos: readonly string[];
  channels: readonly string[];
}

export interface LearnQueue {
  items: LearnQueueItem[];
  /** Songs sung here whose dance video has not been looked for yet (looking costs search quota). */
  notLookedUp: string[];
}

export const LEARN_ATTEMPT_STATUSES = ['review', 'skipped'] as const;
export type LearnAttemptStatus = (typeof LEARN_ATTEMPT_STATUSES)[number];
// D-109: 'camera_cuts' — the video cut between camera angles too often to be learned.
// D-122: 'excluded' — the operator took the video off the lists for good (pasting it again does not bring it back).
export const LEARN_ATTEMPT_REASONS = ['low_coverage', 'unsteady', 'camera_cuts', 'no_dancer', 'unplayable', 'too_long', 'operator', 'not_solo', 'body_hidden', 'dancer_size', 'low_score', 'excluded'] as const;
export type LearnAttemptReason = (typeof LEARN_ATTEMPT_REASONS)[number];

export interface LearnAttempt {
  danceVideoId: string;
  songVideoId: string;
  title: string;
  status: LearnAttemptStatus;
  reason: LearnAttemptReason;
  coverage: number;
  triedAt: string;
  /** D-135: the check sheet of the video (null: none was measured). */
  checks?: ScanChecks | null;
}

/** D-103: whether a singer (as in a song key) is one of the names the operator listed. */
export function artistMatcher(listed: readonly string[]): (artist: string) => boolean {
  const names = listed.map((name) => squashText(name)).filter((name) => name.length >= 2);
  return (artist) => artist !== '' && names.some((name) => artist === name || (name.length >= 4 && artist.includes(name)));
}

const safeJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const invalid = (code: string, message: string, status = 400, details?: unknown) => new AppError(code, message, { status, module: 'M12', details });

/**
 * The automatic learning's to-do list (D-102, D-103, D-107) and what it could not keep (the
 * operator's review box).
 */
export class LearnQueueService {
  constructor(private readonly db: Db) {}

  /**
   * The songs to learn next (D-102), most sung first. A song is passed over when one of its dance
   * videos was learned, and a dance video already learned or tried is not offered again (many
   * noraebang videos share one dance video).
   */
  async learnQueue(limit = 20, priorityArtists: readonly string[] = [], focus?: LearnFocus, songs = true): Promise<LearnQueue> {
    // D-118: the operator just put these videos (or channels) in: only they are learned, the
    // videos named first, then the other videos of their channels. Nothing else, nothing searched.
    if (focus) return { items: await this.focused(limit, focus), notLookedUp: [] };
    type Row = { video_id: string; plays: number; song_key: string; candidates: unknown; found: boolean | null; solo_searched: boolean | null };
    // Songs sung here, most sung first (D-194: a version a visitor chose, such as melody removed, is not worked on); the singer comes from the title as the review engine read it.
    const sungRows = await this.db.query<{ video_id: string; plays: string | number; song_key: string | null; candidates: unknown; found: boolean | null; solo_searched: boolean | null }>(
      `WITH plays AS (
         SELECT video_id, SUM(ok_count) AS plays FROM playback_reports GROUP BY video_id HAVING SUM(ok_count) > 0
       )
       SELECT p.video_id, p.plays, r.song_key, l.candidates, l.found, l.solo_searched
       FROM plays p LEFT JOIN dance_video_links l ON l.video_id = p.video_id LEFT JOIN review_videos r ON r.video_id = p.video_id
       WHERE COALESCE(r.version, 'standard') = 'standard'
       ORDER BY p.plays DESC, p.video_id LIMIT 2000`,
    );
    const sung: Row[] = sungRows.map((row) => ({ ...row, plays: Number(row.plays), song_key: row.song_key ?? '' }));
    // D-103: the songs of the singers learned first come first: sung ones, then the rest of their
    // songs in the registered noraebang channels (ordinary backing tracks, still online).
    const isListed = artistMatcher(priorityArtists);
    const byPriority = (songKey: string): boolean => isListed(songKey.split('|')[2] ?? '');
    let catalogue: Row[] = [];
    if (priorityArtists.length > 0) {
      const rows = await this.db.query<{ video_id: string; song_key: string; candidates: unknown; found: boolean | null; solo_searched: boolean | null }>(
        `SELECT r.video_id, r.song_key, l.candidates, l.found, l.solo_searched FROM review_videos r LEFT JOIN dance_video_links l ON l.video_id = r.video_id
         WHERE r.gone_at IS NULL AND r.version = 'standard' AND r.song_key <> '' AND r.blocked_in = ''
         ORDER BY r.rank, r.video_id LIMIT 20000`,
      );
      catalogue = rows.filter((row) => byPriority(row.song_key)).map((row) => ({ ...row, plays: 0 }));
    }
    const ordered = [...sung.filter((row) => byPriority(row.song_key)), ...catalogue, ...sung.filter((row) => !byPriority(row.song_key))];

    const done = new Set(
      (await this.db.query<{ id: string }>('SELECT dance_video_id AS id FROM learned_choreography UNION SELECT dance_video_id AS id FROM learn_attempts')).map((row) => row.id),
    );
    const learned = new Set((await this.db.query<{ id: string }>('SELECT dance_video_id AS id FROM learned_choreography')).map((row) => row.id));
    // D-110: a song the operator linked to a learned dance video is learned, whatever was found for it.
    const linked = new Set(
      (
        await this.db.query<{ video_id: string; song_key: string | null }>(
          'SELECT s.song_video_id AS video_id, r.song_key FROM learned_song_links s LEFT JOIN review_videos r ON r.video_id = s.song_video_id',
        )
      ).flatMap((row) => [row.video_id, ...(row.song_key ? [row.song_key.split('|').slice(1).join('|')] : [])]),
    );
    const items: LearnQueueItem[] = [];
    const notLookedUp: string[] = [];
    const offered = new Set<string>();
    // D-113: the dance videos of the inbox whose song is known come first, oldest first.
    const inbox = await this.db.query<{ dance_video_id: string; song_video_id: string; title: string }>(
      `SELECT i.dance_video_id, i.song_video_id, i.title FROM dance_inbox i
        WHERE i.status = 'ready' AND i.song_video_id <> ''
          AND NOT EXISTS (SELECT 1 FROM review_videos r WHERE r.video_id = i.song_video_id AND r.version <> 'standard')
          AND NOT EXISTS (SELECT 1 FROM learned_choreography l WHERE l.dance_video_id = i.dance_video_id)
          AND NOT EXISTS (SELECT 1 FROM learn_attempts a WHERE a.dance_video_id = i.dance_video_id)
        ORDER BY i.added_at, i.dance_video_id LIMIT $1`,
      [limit],
    );
    for (const row of inbox) {
      offered.add(row.dance_video_id);
      items.push({
        songVideoId: row.song_video_id,
        danceVideoId: row.dance_video_id,
        title: row.title.slice(0, 200),
        plays: 0,
        priority: false,
        candidates: [{ videoId: row.dance_video_id, title: row.title.slice(0, 200), solo: true }],
        inbox: true,
      });
    }
    // D-128: with the song search off (the default), only the pasted videos and the registered
    // channels' videos are learned: nothing found by searching the sung or priority singers' songs.
    if (!songs) return { items, notLookedUp: [] };
    const seenVideos = new Set<string>();
    const soloPending = new Set<string>();
    // A song is the same whatever channel sang it: title and singer, without the channel.
    const songOf = (row: Row): string => (row.song_key ? row.song_key.split('|').slice(1).join('|') : `video:${row.video_id}`);
    // A song whose video in another channel already found its dance videos needs no look-up.
    const handledSongs = new Set<string>(ordered.filter((row) => row.found === true && Array.isArray(row.candidates) && row.candidates.length > 0).map(songOf));
    for (const row of ordered) {
      if (seenVideos.has(row.video_id)) continue;
      seenVideos.add(row.video_id);
      const song = songOf(row);
      if (linked.has(row.video_id) || linked.has(song)) continue;
      if (row.found === null || row.found === undefined) {
        if (!handledSongs.has(song) && notLookedUp.length < 50) {
          handledSongs.add(song);
          notLookedUp.push(row.video_id);
        }
        continue;
      }
      const candidates = (Array.isArray(row.candidates) ? row.candidates : [])
        .map((item) => item as { videoId?: unknown; title?: unknown; solo?: unknown } | null)
        .filter((item): item is { videoId: string; title?: unknown; solo?: unknown } => typeof item?.videoId === 'string' && isVideoId(item.videoId));
      if (candidates.some((candidate) => learned.has(candidate.videoId))) continue;
      // D-107: one person dancing the song is looked for before anything of it is learned.
      if (!row.solo_searched) {
        if (notLookedUp.length < 50 && !soloPending.has(song)) {
          soloPending.add(song);
          notLookedUp.push(row.video_id);
        }
        continue;
      }
      if (!row.found || candidates.length === 0 || items.length >= limit) continue;
      // D-126: only videos found by the one-person search are offered. Ordinary dance-video search
      // results are mostly groups (practice rooms, stages) and only cost a preview to turn down.
      const open = candidates.filter((candidate) => candidate.solo === true && !done.has(candidate.videoId) && !offered.has(candidate.videoId));
      if (open.length === 0) continue;
      for (const candidate of open) offered.add(candidate.videoId);
      const title = (candidate: { title?: unknown }) => (typeof candidate.title === 'string' ? candidate.title.slice(0, 200) : '');
      items.push({
        songVideoId: row.video_id,
        danceVideoId: open[0]!.videoId,
        title: title(open[0]!),
        plays: row.plays,
        priority: byPriority(row.song_key),
        candidates: open.map((candidate) => ({ videoId: candidate.videoId, title: title(candidate), solo: candidate.solo === true })),
      });
    }
    return { items, notLookedUp };
  }

  private async focused(limit: number, focus: LearnFocus): Promise<LearnQueueItem[]> {
    const videos = focus.videos.filter((id) => isVideoId(id)).slice(0, 100);
    const channels = focus.channels.filter((id) => /^UC[A-Za-z0-9_-]{6,30}$/.test(id)).slice(0, 20);
    if (videos.length === 0 && channels.length === 0) return [];
    const rows = await this.db.query<{ dance_video_id: string; song_video_id: string; title: string }>(
      `SELECT i.dance_video_id, i.song_video_id, i.title FROM dance_inbox i
        WHERE i.status = 'ready' AND i.song_video_id <> ''
          AND (i.dance_video_id = ANY($1::text[]) OR i.channel_id = ANY($2::text[])
               OR (i.channel_id <> '' AND i.channel_id IN (SELECT f.channel_id FROM dance_inbox f WHERE f.dance_video_id = ANY($1::text[]))))
          AND NOT EXISTS (SELECT 1 FROM learned_choreography l WHERE l.dance_video_id = i.dance_video_id)
          AND NOT EXISTS (SELECT 1 FROM learn_attempts a WHERE a.dance_video_id = i.dance_video_id)
        ORDER BY COALESCE(array_position($1::text[], i.dance_video_id), 1000000), i.added_at, i.dance_video_id LIMIT $3`,
      [videos, channels, limit],
    );
    return rows.map((row) => ({
      songVideoId: row.song_video_id,
      danceVideoId: row.dance_video_id,
      title: row.title.slice(0, 200),
      plays: 0,
      priority: false,
      candidates: [{ videoId: row.dance_video_id, title: row.title.slice(0, 200), solo: true }],
      inbox: true,
    }));
  }

  async learnAttempts(): Promise<LearnAttempt[]> {
    const rows = await this.db.query<{ dance_video_id: string; song_video_id: string; title: string; status: string; reason: string; coverage: number; tried_at: Date; checks: unknown }>(
      'SELECT dance_video_id, song_video_id, title, status, reason, coverage, tried_at, checks FROM learn_attempts ORDER BY tried_at DESC LIMIT 500',
    );
    return rows.map((row) => ({
      danceVideoId: row.dance_video_id,
      songVideoId: row.song_video_id,
      title: row.title,
      status: (LEARN_ATTEMPT_STATUSES as readonly string[]).includes(row.status) ? (row.status as LearnAttemptStatus) : 'review',
      reason: (LEARN_ATTEMPT_REASONS as readonly string[]).includes(row.reason) ? (row.reason as LearnAttemptReason) : 'operator',
      coverage: Math.round(row.coverage * 1000) / 1000,
      triedAt: row.tried_at.toISOString(),
      checks: readScanChecks(typeof row.checks === 'string' ? safeJson(row.checks) : row.checks) ?? null,
    }));
  }

  async recordAttempt(attempt: Omit<LearnAttempt, 'triedAt'>): Promise<void> {
    if (!isVideoId(attempt.danceVideoId)) throw invalid('VALIDATION_ERROR', 'invalid video id');
    await this.db.query(
      `INSERT INTO learn_attempts (dance_video_id, song_video_id, title, status, reason, coverage, tried_at, checks) VALUES ($1, $2, $3, $4, $5, $6, now(), $7::jsonb)
       ON CONFLICT (dance_video_id) DO UPDATE SET song_video_id = EXCLUDED.song_video_id, title = EXCLUDED.title, status = EXCLUDED.status,
         reason = EXCLUDED.reason, coverage = EXCLUDED.coverage, tried_at = now(), checks = COALESCE(EXCLUDED.checks, learn_attempts.checks)`,
      [attempt.danceVideoId, attempt.songVideoId, attempt.title.trim().slice(0, 200), attempt.status, attempt.reason, Math.min(1, Math.max(0, attempt.coverage)), attempt.checks ? JSON.stringify(attempt.checks) : null],
    );
  }

  /** Forgets an attempt: the dance video is offered again. */
  async removeAttempt(danceVideoId: string): Promise<boolean> {
    return (await this.db.query('DELETE FROM learn_attempts WHERE dance_video_id = $1 RETURNING dance_video_id', [danceVideoId])).length > 0;
  }
}
