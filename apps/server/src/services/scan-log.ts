import type { Db } from '../db';

/** running: not ended yet, or its page was closed. */
export const SCAN_RESULTS = ['running', 'stopped', 'stored', 'worse', 'failed', 'merged'] as const;
export type ScanResult = (typeof SCAN_RESULTS)[number];
export interface ScanRun {
  id: number;
  songVideoId: string;
  danceVideoId: string;
  title: string;
  songTitle: string;
  startedAt: string;
  updatedAt: string;
  result: ScanResult;
  score: number | null;
  reason: string;
  /** Which reading it is at, and how far the video was read. */
  pass: number;
  seconds: number;
  /** The best score before each reading made again. */
  scores: Array<number | null>;
}
export type ScanChange = Partial<Pick<ScanRun, 'result' | 'score' | 'reason' | 'pass' | 'seconds' | 'scores'>>;

/** The newest scans kept. */
const KEEP = 500;

/** D-189 — every scan of a dance video from its start: how far it came, what it scored and why it ended. */
export class ScanLogService {
  constructor(private readonly db: Db) {}

  async start(songVideoId: string, danceVideoId: string, title: string): Promise<number> {
    const id = Number((await this.db.query<{ id: string | number }>('INSERT INTO scan_log (song_video_id, dance_video_id, title) VALUES ($1, $2, $3) RETURNING id', [songVideoId, danceVideoId, title]))[0]!.id);
    await this.db.query('DELETE FROM scan_log WHERE id <= $1', [id - KEEP]);
    return id;
  }

  async change(id: number, change: ScanChange): Promise<boolean> {
    const rows = await this.db.query(
      `UPDATE scan_log SET result = COALESCE($2, result), score = COALESCE($3::int, score), reason = COALESCE($4, reason), pass = COALESCE($5::int, pass),
              seconds = COALESCE($6::int, seconds), scores = COALESCE($7::jsonb, scores), updated_at = now() WHERE id = $1 RETURNING id`,
      [id, change.result ?? null, change.score ?? null, change.reason ?? null, change.pass ?? null, change.seconds ?? null, change.scores ? JSON.stringify(change.scores) : null],
    );
    return rows.length > 0;
  }

  /** The newest first. */
  async list(limit = 200): Promise<ScanRun[]> {
    const rows = await this.db.query<{ id: string | number; song_video_id: string; dance_video_id: string; title: string; song_title: string | null; started_at: Date; updated_at: Date; result: string; score: number | null; reason: string; pass: number; seconds: number; scores: unknown }>(
      `SELECT g.*, COALESCE(NULLIF(s.title, ''), r.title) AS song_title
         FROM scan_log g LEFT JOIN dance_find_songs s ON s.song_video_id = g.song_video_id LEFT JOIN review_videos r ON r.video_id = g.song_video_id
        ORDER BY g.id DESC LIMIT $1`,
      [limit],
    );
    return rows.map((row) => {
      const scores: unknown = typeof row.scores === 'string' ? JSON.parse(row.scores) : row.scores;
      return {
        id: Number(row.id),
        songVideoId: row.song_video_id,
        danceVideoId: row.dance_video_id,
        title: row.title,
        songTitle: row.song_title ?? '',
        startedAt: new Date(row.started_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
        result: (SCAN_RESULTS as readonly string[]).includes(row.result) ? (row.result as ScanResult) : 'stopped',
        score: row.score,
        reason: row.reason,
        pass: row.pass,
        seconds: row.seconds,
        scores: Array.isArray(scores) ? scores.map((score) => (typeof score === 'number' ? score : null)) : [],
      };
    });
  }
}
