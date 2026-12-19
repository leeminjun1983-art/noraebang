import { randomBytes } from 'node:crypto';
import { coverageOf, coveredShare, DANCE_ERRORS, decodeLearned, encodeLearned, learnedCoverage, LEARNED_LIMITS, parseChoreography, resolveSupport, type Choreography, type ChoreographyCoverage, type DanceInfo, type StoredLearnedDance } from '@gk/dance-coach';
import { AppError, isVideoId } from '@gk/shared-types';
import type { Db, Queryable } from '../db';
import type { SettingsService } from './settings';

export interface ChoreographyInput {
  title: string;
  artist: string;
  /** The choreography document as typed by the operator (checked here). */
  document: unknown;
  /** Why the service may use this choreography: who made it, or which licence covers it. */
  rightsNote: string;
  /** The operator states that the service may use it. Must be exactly true. */
  rightsConfirmed?: unknown;
  videoIds: string[];
}

export interface ChoreographySummary {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  sections: number;
  customMoves: number;
  coverage: ChoreographyCoverage;
  /** Share of the song with moves, 0 – 1. */
  covered: number;
  rightsNote: string;
  videoIds: string[];
  updatedAt: string;
}

export interface ChoreographyDetail extends ChoreographySummary {
  document: Choreography;
}

export interface LearnedSummary {
  /** The noraebang video the coach dances to. */
  videoId: string;
  /** The dance video it was learned from. */
  sourceVideoId: string;
  seconds: number;
  /** Share of the frames in which the dancer was seen. */
  coverage: number;
  learnedAt: string;
}

export interface BlockedVideo {
  videoId: string;
  note: string;
  createdAt: string;
}

interface ChoreographyRow {
  [key: string]: unknown;
  id: string;
  title: string;
  artist: string;
  document: unknown;
  rights_note: string;
  updated_at: Date;
}

const invalid = (code: string, message: string, status = 400, details?: unknown) => new AppError(code, message, { status, module: 'M12', details });

/**
 * M12 — choreography registered by the operator, and what each song supports (work order §14.4).
 * Nothing here is generated from a video: a song without registered choreography gets the
 * practice routine, or nothing when the operator switched that off.
 */
export class DanceService {
  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
  ) {}

  /** What the dance coach can offer for a video. */
  async forVideo(videoId: string): Promise<DanceInfo> {
    const [config, blocked, rows] = await Promise.all([
      this.settings.get('dance.config'),
      this.db.query('SELECT 1 AS ok FROM dance_blocked_videos WHERE video_id = $1', [videoId]),
      this.db.query<ChoreographyRow>(
        'SELECT c.* FROM choreography_videos v JOIN choreographies c ON c.id = v.choreography_id WHERE v.video_id = $1',
        [videoId],
      ),
    ]);
    if (blocked.length > 0) return { support: 'none', choreography: null };
    const row = rows[0];
    // A stored document was valid when it was saved; one that no longer is (the move library changed) is not sent.
    const parsed = row ? parseChoreography(row.document) : null;
    const document = parsed?.ok ? parsed.value : null;
    return {
      support: resolveSupport({ coverage: document ? coverageOf(document) : null, basicPractice: config.basicPractice }),
      choreography: row && document ? { id: row.id, title: row.title, artist: row.artist, document } : null,
    };
  }

  async list(): Promise<ChoreographySummary[]> {
    const [rows, bindings] = await Promise.all([this.db.query<ChoreographyRow>('SELECT * FROM choreographies ORDER BY updated_at DESC, id LIMIT 500'), this.bindings()]);
    return rows.flatMap((row) => {
      const detail = this.toDetail(row, bindings);
      if (!detail) return [];
      const { document: _document, ...summary } = detail;
      return [summary];
    });
  }

  async detail(id: string): Promise<ChoreographyDetail | null> {
    const rows = await this.db.query<ChoreographyRow>('SELECT * FROM choreographies WHERE id = $1', [id]);
    return rows[0] ? this.toDetail(rows[0], await this.bindings()) : null;
  }

  async create(input: ChoreographyInput): Promise<ChoreographyDetail> {
    const checked = this.check(input);
    const id = `cho_${randomBytes(8).toString('hex')}`;
    await this.db.tx(async (tx) => {
      await this.assertVideosFree(tx, checked.videoIds, id);
      await tx.query(
        'INSERT INTO choreographies (id, title, artist, document, rights_note, rights_confirmed_at) VALUES ($1, $2, $3, $4::jsonb, $5, now())',
        [id, checked.title, checked.artist, JSON.stringify(checked.document), checked.rightsNote],
      );
      await this.bind(tx, id, checked.videoIds);
    });
    return (await this.detail(id))!;
  }

  async update(id: string, input: ChoreographyInput): Promise<ChoreographyDetail | null> {
    const checked = this.check(input);
    const updated = await this.db.tx(async (tx) => {
      await this.assertVideosFree(tx, checked.videoIds, id);
      const rows = await tx.query(
        'UPDATE choreographies SET title = $2, artist = $3, document = $4::jsonb, rights_note = $5, rights_confirmed_at = now(), updated_at = now() WHERE id = $1 RETURNING id',
        [id, checked.title, checked.artist, JSON.stringify(checked.document), checked.rightsNote],
      );
      if (rows.length === 0) return false;
      await tx.query('DELETE FROM choreography_videos WHERE choreography_id = $1', [id]);
      await this.bind(tx, id, checked.videoIds);
      return true;
    });
    return updated ? this.detail(id) : null;
  }

  // ---- Learned from a dance video (D-100) ----------------------------------------------------

  /** The learned choreography of a noraebang video, in its stored form, or null. */
  async learned(videoId: string): Promise<StoredLearnedDance | null> {
    const rows = await this.db.query<{ data: unknown }>('SELECT data FROM learned_dances WHERE video_id = $1', [videoId]);
    const dance = rows[0] ? decodeLearned(rows[0].data) : null;
    return dance ? encodeLearned(dance) : null;
  }

  async learnedList(): Promise<LearnedSummary[]> {
    const rows = await this.db.query<{ video_id: string; source_video_id: string; frames: number; coverage: number; learned_at: Date }>(
      'SELECT video_id, source_video_id, frames, coverage, learned_at FROM learned_dances ORDER BY learned_at DESC LIMIT 500',
    );
    return rows.map((row) => ({ videoId: row.video_id, sourceVideoId: row.source_video_id, seconds: row.frames / 10, coverage: Math.round(row.coverage * 1000) / 1000, learnedAt: row.learned_at.toISOString() }));
  }

  /** Stores (or replaces) what was learned for a noraebang video. The document is checked and clamped first. */
  async saveLearned(videoId: string, document: unknown): Promise<LearnedSummary> {
    if (!isVideoId(videoId)) throw invalid('VALIDATION_ERROR', 'invalid video id');
    const dance = decodeLearned(document);
    if (!dance) throw invalid('VALIDATION_ERROR', 'The learned choreography is not well formed');
    const stored = encodeLearned(dance);
    const json = JSON.stringify(stored);
    if (json.length > LEARNED_LIMITS.maxBytes) throw invalid('VALIDATION_ERROR', 'The learned choreography is too large', 413);
    const coverage = learnedCoverage(dance);
    const rows = await this.db.query<{ learned_at: Date }>(
      `INSERT INTO learned_dances (video_id, source_video_id, data, frames, coverage, learned_at) VALUES ($1, $2, $3::jsonb, $4, $5, now())
       ON CONFLICT (video_id) DO UPDATE SET source_video_id = EXCLUDED.source_video_id, data = EXCLUDED.data, frames = EXCLUDED.frames, coverage = EXCLUDED.coverage, learned_at = now()
       RETURNING learned_at`,
      [videoId, dance.sourceVideoId, json, dance.frames.length, coverage],
    );
    return { videoId, sourceVideoId: dance.sourceVideoId, seconds: dance.frames.length / 10, coverage: Math.round(coverage * 1000) / 1000, learnedAt: rows[0]!.learned_at.toISOString() };
  }

  async removeLearned(videoId: string): Promise<boolean> {
    return (await this.db.query('DELETE FROM learned_dances WHERE video_id = $1 RETURNING video_id', [videoId])).length > 0;
  }

  async remove(id: string): Promise<boolean> {
    return this.db.tx(async (tx) => {
      const rows = await tx.query('DELETE FROM choreographies WHERE id = $1 RETURNING id', [id]);
      if (rows.length === 0) return false;
      await tx.query('DELETE FROM choreography_videos WHERE choreography_id = $1', [id]);
      return true;
    });
  }

  // ---- videos without dance coach ---------------------------------------------------------------

  async blocked(): Promise<BlockedVideo[]> {
    const rows = await this.db.query<{ video_id: string; note: string; created_at: Date }>('SELECT * FROM dance_blocked_videos ORDER BY created_at DESC, video_id LIMIT 1000');
    return rows.map((row) => ({ videoId: row.video_id, note: row.note, createdAt: row.created_at.toISOString() }));
  }

  async block(videoId: string, note: string): Promise<void> {
    await this.db.query('INSERT INTO dance_blocked_videos (video_id, note) VALUES ($1, $2) ON CONFLICT (video_id) DO UPDATE SET note = EXCLUDED.note', [videoId, note]);
  }

  async unblock(videoId: string): Promise<boolean> {
    return (await this.db.query('DELETE FROM dance_blocked_videos WHERE video_id = $1 RETURNING video_id', [videoId])).length > 0;
  }

  // -----------------------------------------------------------------------------------------------

  private toDetail(row: ChoreographyRow, bindings: Map<string, string[]>): ChoreographyDetail | null {
    const parsed = parseChoreography(row.document);
    if (!parsed.ok) return null;
    const document = parsed.value;
    return {
      id: row.id,
      title: row.title,
      artist: row.artist,
      bpm: document.bpm,
      sections: document.sections.length,
      customMoves: document.customMoves.length,
      coverage: coverageOf(document),
      covered: Math.round(coveredShare(document) * 1000) / 1000,
      rightsNote: row.rights_note,
      videoIds: bindings.get(row.id) ?? [],
      updatedAt: row.updated_at.toISOString(),
      document,
    };
  }

  private async bindings(): Promise<Map<string, string[]>> {
    const rows = await this.db.query<{ video_id: string; choreography_id: string }>('SELECT video_id, choreography_id FROM choreography_videos ORDER BY video_id');
    const map = new Map<string, string[]>();
    for (const row of rows) map.set(row.choreography_id, [...(map.get(row.choreography_id) ?? []), row.video_id]);
    return map;
  }

  private async bind(db: Queryable, id: string, videoIds: readonly string[]): Promise<void> {
    for (const videoId of videoIds) await db.query('INSERT INTO choreography_videos (video_id, choreography_id) VALUES ($1, $2)', [videoId, id]);
  }

  /** A video has one choreography: registering a second one for it is refused, not silently moved. */
  private async assertVideosFree(db: Queryable, videoIds: readonly string[], ownId: string): Promise<void> {
    for (const videoId of videoIds) {
      const rows = await db.query<{ choreography_id: string }>('SELECT choreography_id FROM choreography_videos WHERE video_id = $1', [videoId]);
      const other = rows[0]?.choreography_id;
      if (other && other !== ownId) throw invalid(DANCE_ERRORS.DANCE_VIDEO_TAKEN, `Video "${videoId}" already has other choreography`, 409, { videoId, choreographyId: other });
    }
  }

  /** Validate what the operator typed. Nothing is stored without a stated right to use it (work order §14.4). */
  private check(input: ChoreographyInput) {
    if (input.rightsConfirmed !== true) throw invalid(DANCE_ERRORS.DANCE_RIGHTS_REQUIRED, 'Choreography can only be stored after you confirm that the service may use it');
    const rightsNote = input.rightsNote.trim();
    if (rightsNote.length < 3) throw invalid(DANCE_ERRORS.DANCE_RIGHTS_REQUIRED, 'Say who made the choreography or which licence covers it');
    const parsed = parseChoreography(input.document);
    if (!parsed.ok) throw invalid(DANCE_ERRORS.DANCE_INVALID_CHOREOGRAPHY, 'The choreography document is not valid', 400, parsed.issues);
    const videoIds = [...new Set(input.videoIds.map((id) => id.trim()).filter(Boolean))];
    const bad = videoIds.find((id) => !isVideoId(id));
    if (bad !== undefined) throw invalid('VALIDATION_FAILED', `"${bad}" is not a YouTube video id`);
    return { title: input.title.trim(), artist: input.artist.trim(), document: parsed.value, rightsNote, videoIds };
  }
}
