import type { Db } from '../db';

/**
 * D-157 — what was wrong with a song's karaoke video, its dance video, the moves read from it or
 * the character, found by the program or said by the operator. Kept so that the same thing is not
 * met again: a channel whose dance videos were wrong several times is taken last by the automatic
 * choice, and what the program could not put right is listed, the most frequent first.
 */
export const DANCE_PROBLEMS = [
  'song_unplayable', 'song_no_melody', 'song_male_key', 'song_female_key', 'song_chorus', 'song_other',
  'dance_unplayable', 'dance_many', 'dance_blurry', 'dance_cropped', 'dance_timing', 'dance_other',
  'motion_arm', 'motion_leg', 'motion_head', 'motion_shaky', 'motion_detail',
  'character_mirrored', 'character_differs',
] as const;
export type DanceProblem = (typeof DANCE_PROBLEMS)[number];
/** Those that say the dance video itself was a wrong choice. */
const WRONG_CHOICE: readonly DanceProblem[] = ['dance_unplayable', 'dance_many', 'dance_blurry', 'dance_cropped', 'dance_other'];
/** From this many wrong videos on (and more than the good ones) a channel is taken last. */
export const AVOID_FROM = 2;
/** Problems put right are kept this long, to learn from. */
const KEEP_DAYS = 180;

export interface OpenProblem {
  songVideoId: string;
  danceVideoId: string;
  problem: DanceProblem;
  by: 'program' | 'person';
  /** How often something was done about it. */
  tries: number;
}
export interface ProblemBoard {
  open: OpenProblem[];
  /** Every kind met, those most often still open first. */
  kinds: Array<{ problem: DanceProblem; open: number; fixed: number }>;
  /** Channels taken last by the automatic choice. */
  avoided: Array<{ channelTitle: string; videos: number }>;
}

/** Channels with several wrong dance videos and no more good ones (`$1`: WRONG_CHOICE). */
const AVOIDED_CHANNELS = `
  SELECT f.channel_title, count(DISTINCT f.dance_video_id) FILTER (WHERE p.problem IS NOT NULL)::int AS wrong
    FROM dance_finds f LEFT JOIN dance_problems p ON p.dance_video_id = f.dance_video_id AND p.problem = ANY($1::text[]) AND (p.by_person OR p.fixed_at IS NULL)
   WHERE f.channel_title <> ''
   GROUP BY f.channel_title
  HAVING count(DISTINCT f.dance_video_id) FILTER (WHERE p.problem IS NOT NULL) >= ${AVOID_FROM}
     AND count(DISTINCT f.dance_video_id) FILTER (WHERE p.problem IS NOT NULL)
         > count(DISTINCT f.dance_video_id) FILTER (WHERE EXISTS (SELECT 1 FROM learned_song_links l WHERE l.dance_video_id = f.dance_video_id AND l.timing_confirmed))`;

export async function avoidedChannels(db: Db): Promise<Map<string, number>> {
  const rows = await db.query<{ channel_title: string; wrong: number }>(`${AVOIDED_CHANNELS} ORDER BY 2 DESC, 1`, [WRONG_CHOICE]);
  return new Map(rows.map((row) => [row.channel_title, row.wrong]));
}

/** The song got another karaoke video: what is still wrong with its dances goes along. */
export async function moveProblems(tx: Pick<Db, 'query'>, from: string, to: string): Promise<void> {
  await tx.query('DELETE FROM dance_problems o USING dance_problems n WHERE o.song_video_id = $1 AND n.song_video_id = $2 AND n.dance_video_id = o.dance_video_id AND n.problem = o.problem', [from, to]);
  await tx.query("UPDATE dance_problems SET song_video_id = $2, fixed_at = CASE WHEN problem LIKE 'song%' THEN COALESCE(fixed_at, now()) ELSE fixed_at END WHERE song_video_id = $1", [from, to]);
}

export class DanceProblemsService {
  constructor(private readonly db: Db) {}

  /**
   * What the program found for one dance of a song. `looked`: the kinds it could judge this time;
   * of these, what it found before and not any more is put right. What a person said stays.
   */
  async found(songVideoId: string, danceVideoId: string, found: readonly DanceProblem[], looked: readonly DanceProblem[]): Promise<void> {
    await this.db.tx(async (tx) => {
      await tx.query("UPDATE dance_problems SET fixed_at = now(), updated_at = now() WHERE song_video_id = $1 AND dance_video_id = $2 AND by_person = false AND fixed_at IS NULL AND problem = ANY($3::text[]) AND NOT problem = ANY($4::text[])", [songVideoId, danceVideoId, looked, found]);
      for (const problem of new Set(found))
        await tx.query(
          `INSERT INTO dance_problems (song_video_id, dance_video_id, problem) VALUES ($1, $2, $3)
           ON CONFLICT (song_video_id, dance_video_id, problem) DO UPDATE SET fixed_at = NULL, updated_at = now() WHERE dance_problems.fixed_at IS NOT NULL`,
          [songVideoId, danceVideoId, problem],
        );
    });
  }

  /** The operator pressed a problem and something was done about it; `fixed`: that put it right. Returns how often it was tried. */
  async pressed(songVideoId: string, danceVideoId: string, problem: DanceProblem, fixed: boolean): Promise<number> {
    const rows = await this.db.query<{ tries: number }>(
      `INSERT INTO dance_problems (song_video_id, dance_video_id, problem, by_person, tries, fixed_at) VALUES ($1, $2, $3, true, 1, CASE WHEN $4::boolean THEN now() END)
       ON CONFLICT (song_video_id, dance_video_id, problem) DO UPDATE SET by_person = true, tries = dance_problems.tries + 1, updated_at = now(), fixed_at = CASE WHEN $4::boolean THEN now() END
       RETURNING tries`,
      [songVideoId, danceVideoId, problem, fixed],
    );
    return rows[0]!.tries;
  }

  /** The operator finished the dance: it is right as it is. */
  async settled(danceVideoId: string): Promise<void> {
    await this.db.query('UPDATE dance_problems SET fixed_at = now(), updated_at = now() WHERE dance_video_id = $1 AND fixed_at IS NULL', [danceVideoId]);
  }

  async board(): Promise<ProblemBoard> {
    await this.db.query(`DELETE FROM dance_problems WHERE fixed_at < now() - interval '${KEEP_DAYS} days'`);
    const known = new Set<string>(DANCE_PROBLEMS);
    const open = await this.db.query<{ song_video_id: string; dance_video_id: string; problem: string; by_person: boolean; tries: number }>(
      'SELECT song_video_id, dance_video_id, problem, by_person, tries FROM dance_problems WHERE fixed_at IS NULL ORDER BY updated_at DESC, dance_video_id, problem LIMIT 1000',
    );
    const kinds = await this.db.query<{ problem: string; open: number; fixed: number }>(
      'SELECT problem, count(*) FILTER (WHERE fixed_at IS NULL)::int AS open, count(*) FILTER (WHERE fixed_at IS NOT NULL)::int AS fixed FROM dance_problems GROUP BY problem ORDER BY 2 DESC, 3 DESC, 1',
    );
    return {
      open: open.filter((row) => known.has(row.problem)).map((row) => ({ songVideoId: row.song_video_id, danceVideoId: row.dance_video_id, problem: row.problem as DanceProblem, by: row.by_person ? 'person' : 'program', tries: row.tries })),
      kinds: kinds.filter((row) => known.has(row.problem)).map((row) => ({ problem: row.problem as DanceProblem, open: row.open, fixed: row.fixed })),
      avoided: [...(await avoidedChannels(this.db))].map(([channelTitle, videos]) => ({ channelTitle, videos })),
    };
  }
}
