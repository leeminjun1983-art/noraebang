import { dutiesOf, guessToHear, itemsOf, motionItems, type Duty, type DutyStep, type MotionItem } from '@gk/dance-board';
import type { Db } from '../db';
import type { DanceFindsService, FindSong } from './dance-finds';
import type { LearnQueueService } from './dance-learn-queue';
import type { LearnedLibrary } from './dance-learned';
import type { ErrorLogService } from './error-log';
import type { RunningWork } from './running-work';

export interface SongDuties {
  song: FindSong;
  own: MotionItem[];
  duties: Duty[];
}
/** What is written down of a song: its main duty, and since when it is the same. */
export interface DutyRecord extends Duty {
  songVideoId: string;
  since: string;
  /** Minutes the laptop ran since then: all in all, and with nothing to do. */
  ran: number;
  idle: number;
  /** D-201: how often the laptop began with it. */
  begun: number;
}
export interface AsideRecord {
  songVideoId: string;
  danceVideoId: string;
  step: string;
  at: string;
  until: string;
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/**
 * How long a duty may stay the same. The server finishes within minutes. The laptop says itself when it
 * tried in vain (`tried`); for what it never came to, only the minutes in which it runs count, few when
 * it says that it has nothing to do, many when it is busy with the songs before this one. A search may
 * wait for the searches of some days.
 * D-201: minutes prove nothing against a video nobody began with. Its song is told, and the video stays.
 */
export const DEADLINES = { finishMs: 30 * MINUTE_MS, idleMin: 10, ranMin: 12 * 60, searchMs: 7 * DAY_MS } as const;
/** A video that nothing came of is left alone this long; the program may do better with it by then. */
const ASIDE_MS = 14 * DAY_MS;
/** Begun so often without a word that it is done: the video ends the work each time (once may be the network). */
const BEGUN_IN_VAIN = 2;
/** Two readings further apart than this: the server slept in between, and what the laptop did is not known. */
const TICK_MAX_MIN = 5;

/**
 * Not measured in minutes: a shared tab without sound can time no music video, which is not the video's
 * fault; and a dance that visitors have is scanned again (D-214) only when no other song waits.
 */
const NO_HURRY: readonly DutyStep[] = ['time_mv', 'hear', 'renew'];
/** The laptop is on, but works at no dance song: it waits for the server, or tests karaoke videos meanwhile. */
const hasNothing = (works: readonly RunningWork[]): boolean => works.length > 0 && works.every((work) => work.name === '' || work.step === 'review');

/**
 * D-200 — every song of the list with what is next and who does it (`dutiesOf`), and a deadline for
 * it. What is late does not wait for somebody to notice: it is written into the error log, and the
 * song goes on without the video it was about.
 */
export class DanceDutiesService {
  private last: number | null = null;

  constructor(
    private readonly deps: {
      db: Db;
      finds: Pick<DanceFindsService, 'list' | 'addSong' | 'change'>;
      learned: Pick<LearnedLibrary, 'learnedList' | 'songLinks'>;
      learnQueue: Pick<LearnQueueService, 'learnAttempts'>;
      errorLog: Pick<ErrorLogService, 'record'>;
      running: () => RunningWork[];
      /** D-181: scanned dances are finished without a press; else they wait for the operator, however long. */
      finishing: () => Promise<boolean>;
      now: () => number;
    },
  ) {}

  async read(): Promise<SongDuties[]> {
    const { db, finds, learned, learnQueue } = this.deps;
    const [songs, list, links, attempts, off] = await Promise.all([finds.list(), learned.learnedList(), learned.songLinks(), learnQueue.learnAttempts(), db.query<{ id: string }>("SELECT song_video_id AS id FROM song_work WHERE song_video_id <> '' AND status = 'held' AND reason = 'operator'")]);
    const putOff = new Set(off.map((row) => row.id));
    const items = motionItems(songs, list, links, attempts);
    return songs.map((song) => {
      const own = itemsOf(items, song.songVideoId);
      return { song, own, duties: dutiesOf(song, own, { putOff: putOff.has(song.songVideoId) }) };
    });
  }

  /** What is next for one song; empty when it is not listed. */
  async of(songVideoId: string): Promise<Duty[]> {
    return (await this.read()).find((entry) => entry.song.songVideoId === songVideoId)?.duties ?? [];
  }

  /** Writes down since when each song has its duty, and takes from it what is late. Returns the late ones. */
  async watch(): Promise<Array<{ songVideoId: string } & Duty>> {
    const { db } = this.deps;
    const now = this.deps.now();
    const at = new Date(now).toISOString();
    await this.listScanned();
    const passed = this.last === null ? 0 : (now - this.last) / MINUTE_MS;
    this.last = now;
    // D-201: a window with a page of before the last change does not know what is asked of it now.
    const works = this.deps.running().filter((work) => !work.old);
    const ran = passed > TICK_MAX_MIN || works.length === 0 ? 0 : passed;
    const idle = hasNothing(works) ? ran : 0;
    const known = new Map((await this.records()).map((record) => [record.songVideoId, record]));
    const late: Array<{ songVideoId: string } & Duty> = [];
    const finishing = await this.deps.finishing();
    // The laptop cannot begin with a song the operator put in before its first search.
    const unsearched = new Set((await db.query<{ id: string }>("SELECT song_video_id AS id FROM song_work WHERE status IN ('waiting', 'doing') AND searched_at IS NULL")).map((row) => row.id));
    for (const { song, duties } of await this.read()) {
      const songVideoId = song.songVideoId;
      const duty = duties[0];
      const before = known.get(songVideoId);
      known.delete(songVideoId);
      if (!duty) {
        if (before) await this.forget(songVideoId);
        continue;
      }
      if (!before || before.step !== duty.step || before.videoId !== duty.videoId) {
        await db.query(
          `INSERT INTO dance_duties (song_video_id, who, step, video_id, since) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (song_video_id) DO UPDATE SET who = EXCLUDED.who, step = EXCLUDED.step, video_id = EXCLUDED.video_id, since = EXCLUDED.since, ran = 0, idle = 0, begun = 0, told_at = NULL`,
          [songVideoId, duty.who, duty.step, duty.videoId, at],
        );
        continue;
      }
      const spent = { ran: before.ran + ran, idle: before.idle + idle };
      if (ran > 0) await db.query('UPDATE dance_duties SET ran = $2, idle = $3 WHERE song_video_id = $1', [songVideoId, spent.ran, spent.idle]);
      const age = now - Date.parse(before.since);
      const isLate = duty.step === 'finish' ? finishing && age > DEADLINES.finishMs : duty.who === 'laptop' ? !NO_HURRY.includes(duty.step) && !unsearched.has(songVideoId) && (spent.idle >= DEADLINES.idleMin || spent.ran >= DEADLINES.ranMin) : duty.who === 'server' && age > DEADLINES.searchMs;
      if (isLate && (await this.passOn(songVideoId, duty, now, duty.who !== 'laptop' || before.begun >= BEGUN_IN_VAIN))) late.push({ songVideoId, ...duty });
    }
    for (const gone of known.keys()) await this.forget(gone);
    return late;
  }

  /** D-201: the laptop begins with this duty of the song now. */
  async begun(songVideoId: string, step: DutyStep, videoId: string): Promise<boolean> {
    const duty = (await this.of(songVideoId))[0];
    if (duty?.who !== 'laptop' || duty.step !== step || duty.videoId !== videoId) return false;
    await this.deps.db.query(
      `INSERT INTO dance_duties AS d (song_video_id, who, step, video_id, since, begun) VALUES ($1, $2, $3, $4, $5, 1)
       ON CONFLICT (song_video_id) DO UPDATE SET who = EXCLUDED.who, step = EXCLUDED.step, video_id = EXCLUDED.video_id,
         since = CASE WHEN d.step = EXCLUDED.step AND d.video_id = EXCLUDED.video_id THEN d.since ELSE EXCLUDED.since END,
         begun = CASE WHEN d.step = EXCLUDED.step AND d.video_id = EXCLUDED.video_id THEN d.begun + 1 ELSE 1 END, ran = 0, idle = 0, told_at = NULL`,
      [songVideoId, duty.who, step, videoId, new Date(this.deps.now()).toISOString()],
    );
    return true;
  }

  /** The laptop did what it could for this duty of the song. Still the same: nothing came of it, and the song goes on without the video. */
  async tried(songVideoId: string, step: DutyStep, videoId: string): Promise<boolean> {
    const duty = (await this.of(songVideoId)).find((one) => one.who === 'laptop' && one.step === step && one.videoId === videoId);
    return duty !== undefined && this.passOn(songVideoId, duty, this.deps.now(), true);
  }

  /** What is late, or was done in vain: told once, and its video laid aside, so that the next one gets its turn. Not `worked` at: only told, for the video is not at fault. */
  private async passOn(songVideoId: string, duty: Duty, now: number, worked: boolean): Promise<boolean> {
    const { db, errorLog, finds } = this.deps;
    const at = new Date(now).toISOString();
    const aside = worked && duty.videoId !== '';
    if (!aside) {
      // A search has no video to go on without.
      const first = await db.query('UPDATE dance_duties SET told_at = $2 WHERE song_video_id = $1 AND told_at IS NULL RETURNING song_video_id', [songVideoId, at]);
      if (first.length === 0) return false;
    } else if (duty.step === 'hear') {
      // Visitors have it: its start, and that of its music video (D-216), stays a guess, and the operator is asked.
      const guessed = (await finds.list()).find((song) => song.songVideoId === songVideoId)?.finds.filter(guessToHear) ?? [];
      for (const find of guessed) await finds.change(songVideoId, find.danceVideoId, { heardWhole: true });
    } else {
      await db.query(
        `INSERT INTO dance_aside (song_video_id, dance_video_id, step, at, until) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (song_video_id, dance_video_id) DO UPDATE SET step = EXCLUDED.step, at = EXCLUDED.at, until = EXCLUDED.until`,
        [songVideoId, duty.videoId, duty.step, at, new Date(now + ASIDE_MS).toISOString()],
      );
    }
    // Its turn comes again, with what is left.
    if (aside) await db.query("UPDATE song_work SET status = 'waiting', reason = '', updated_at = $2 WHERE song_video_id = $1 AND status = 'held' AND reason <> 'operator'", [songVideoId, at]);
    await errorLog.record({ source: 'server', level: 'warn', module: 'M12', code: 'DANCE_DUTY_LATE', message: `"${duty.step}" of a dance song ${worked ? 'came to nothing or was not done in time' : 'was not begun by the laptop, which is on'}${aside ? '; the song goes on without this video' : ''}`, context: { songVideoId, ...duty } });
    return true;
  }

  /** A song that was scanned without ever being on the list would belong to nobody. One the operator took off stays off. */
  private async listScanned(): Promise<void> {
    const rows = await this.deps.db.query<{ id: string }>('SELECT DISTINCT l.song_video_id AS id FROM learned_song_links l WHERE NOT l.timing_confirmed AND NOT EXISTS (SELECT 1 FROM dance_find_songs s WHERE s.song_video_id = l.song_video_id) LIMIT 20');
    for (const { id } of rows) await this.deps.finds.addSong(id);
  }

  private async forget(songVideoId: string): Promise<void> {
    await this.deps.db.query('DELETE FROM dance_duties WHERE song_video_id = $1', [songVideoId]);
  }

  async records(): Promise<DutyRecord[]> {
    const rows = await this.deps.db.query<{ song_video_id: string; who: string; step: string; video_id: string; since: Date; ran: number; idle: number; begun: number }>('SELECT song_video_id, who, step, video_id, since, ran, idle, begun FROM dance_duties ORDER BY since, song_video_id');
    return rows.map((row) => ({ songVideoId: row.song_video_id, who: row.who as Duty['who'], step: row.step as DutyStep, videoId: row.video_id, since: new Date(row.since).toISOString(), ran: row.ran, idle: row.idle, begun: row.begun }));
  }

  /** Videos their songs go on without for now. */
  async asides(): Promise<AsideRecord[]> {
    const rows = await this.deps.db.query<{ song_video_id: string; dance_video_id: string; step: string; at: Date; until: Date }>('SELECT song_video_id, dance_video_id, step, at, until FROM dance_aside WHERE until > $1 ORDER BY at DESC, dance_video_id', [new Date(this.deps.now()).toISOString()]);
    return rows.map((row) => ({ songVideoId: row.song_video_id, danceVideoId: row.dance_video_id, step: row.step, at: new Date(row.at).toISOString(), until: new Date(row.until).toISOString() }));
  }
}
