import { liveFaults, songFaults } from '@gk/dance-board';
import type { Db } from '../db';
import type { DanceDutiesService } from './dance-duties';
import type { DanceFindsService } from './dance-finds';
import type { LearnQueueService } from './dance-learn-queue';
import type { LearnedLibrary } from './dance-learned';
import type { ErrorLogService } from './error-log';
import type { RunningWork } from './running-work';

export interface FactoryCheck {
  day: string;
  build: string;
  at: string;
  songs: number;
  wrong: string[];
}

const KEPT = 30;
const WRONG_MAX = 20;
const FIRST_AFTER_MS = 5 * 60_000;
const EVERY_MS = 60 * 60_000;

/**
 * D-202 — every real dance song is followed to its end once a day, and once after each change of the
 * program, without a person or a search. What would get stuck goes to the error log before it does.
 */
export class FactoryCheckService {
  constructor(
    private readonly deps: {
      db: Db;
      finds: Pick<DanceFindsService, 'list'>;
      learned: Pick<LearnedLibrary, 'learnedList' | 'songLinks'>;
      learnQueue: Pick<LearnQueueService, 'learnAttempts'>;
      duties: Pick<DanceDutiesService, 'asides' | 'read'>;
      errorLog: Pick<ErrorLogService, 'record'>;
      running: () => RunningWork[];
      build: string;
      now: () => number;
    },
  ) {}

  /** The day as the operator has it (Korea). */
  private day(): string {
    return new Date(this.deps.now() + 9 * 60 * 60_000).toISOString().slice(0, 10);
  }

  /** Null: done today already, with this program. */
  async runIfDue(): Promise<FactoryCheck | null> {
    const done = await this.deps.db.query('SELECT 1 FROM factory_checks WHERE day = $1 AND build = $2', [this.day(), this.deps.build]);
    return done.length > 0 ? null : this.run();
  }

  async run(): Promise<FactoryCheck> {
    const { db, finds, learned, learnQueue, duties, errorLog, build } = this.deps;
    const [songs, list, links, attempts, asides, next] = await Promise.all([finds.list(), learned.learnedList(), learned.songLinks(), learnQueue.learnAttempts(), duties.asides(), duties.read()]);
    const putOff = new Set(next.filter((entry) => entry.duties[0]?.step === 'put_off').map((entry) => entry.song.songVideoId));
    const wrong: string[] = [];
    for (const song of songs) {
      wrong.push(...songFaults({ song, learned: list, links, attempts }, putOff.has(song.songVideoId)));
      // Visitors are answered in between.
      await new Promise((resolve) => setImmediate(resolve));
    }
    wrong.push(...liveFaults(songs, asides, this.deps.running()));
    const check: FactoryCheck = { day: this.day(), build, at: new Date(this.deps.now()).toISOString(), songs: songs.length, wrong: wrong.slice(0, WRONG_MAX).map((text) => text.slice(0, 300)) };
    await db.query(
      `INSERT INTO factory_checks (day, build, at, songs, wrong) VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (day, build) DO UPDATE SET at = EXCLUDED.at, songs = EXCLUDED.songs, wrong = EXCLUDED.wrong`,
      [check.day, check.build, check.at, check.songs, JSON.stringify(check.wrong)],
    );
    await db.query('DELETE FROM factory_checks WHERE (day, build) NOT IN (SELECT day, build FROM factory_checks ORDER BY at DESC LIMIT $1)', [KEPT]);
    if (wrong.length > 0) await errorLog.record({ source: 'server', level: 'warn', module: 'M12', code: 'FACTORY_CHECK_WRONG', message: `The daily check of ${songs.length} dance songs found ${wrong.length} that would get stuck: ${wrong[0]!.slice(0, 200)}`, context: { wrong: check.wrong } });
    return check;
  }

  async list(): Promise<FactoryCheck[]> {
    const rows = await this.deps.db.query<{ day: string; build: string; at: Date; songs: number; wrong: string[] }>('SELECT day, build, at, songs, wrong FROM factory_checks ORDER BY at DESC');
    return rows.map((row) => ({ ...row, at: new Date(row.at).toISOString() }));
  }

  startMaintenance(onError?: (error: unknown) => void): () => void {
    const tick = () => void this.runIfDue().catch((error: unknown) => onError?.(error));
    const first = setTimeout(tick, FIRST_AFTER_MS);
    const timer = setInterval(tick, EVERY_MS);
    first.unref();
    timer.unref();
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }
}
