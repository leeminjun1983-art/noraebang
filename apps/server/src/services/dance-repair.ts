import { worthScan } from '@gk/dance-coach';
import { isDanceTitle, isOrdinaryTrack } from '@gk/search';
import type { Db } from '../db';
import type { DanceFind, DanceFindsService, FindSong } from './dance-finds';
import type { DanceInboxService } from './dance-inbox';
import type { LearnedLibrary } from './dance-learned';
import type { ErrorLogService } from './error-log';
import type { SearchService } from './search';
import { karaokeNames } from './song-names';

/** What a song of the list lacks that the server can look for without the operator's laptop. */
export type RepairNeed = 'karaoke' | 'dance' | 'solo';
export type RepairStep = 'swap' | 'swap_words' | 'find' | 'find_words' | 'find_mv';
/** queued: the server will do it; no_searches: once there are searches again; given_up: every way was tried, the operator is needed. */
export type RepairState = 'queued' | 'no_searches' | 'given_up';
/** D-183 — a song every way of the server was tried for: the operator finds the video, or says that nobody dances to it. */
export interface StuckSong {
  songVideoId: string;
  title: string;
  artist: string;
  need: RepairNeed;
  /** D-194: its karaoke video plays, but is not the ordinary backing track. */
  otherVersion: boolean;
  /** Dance videos that were found and set apart. */
  apart: number;
}
/** What became of the link given for a stuck song. several: more than one person dances in it; unfit: not the whole song, or no dancer. */
export type GivenLink = 'taken' | 'unplayable' | 'not_karaoke' | 'other_version' | 'unfit' | 'several' | 'busy' | 'gone';
/** The ways to put it right, in order; when none helped, the song is for the operator. */
export const REPAIR_WAYS: Record<RepairNeed, readonly RepairStep[]> = { karaoke: ['swap', 'swap_words'], dance: ['find', 'find_words'], solo: ['find', 'find_words'] };

const DAY_MS = 24 * 3_600_000;
/** What did not help is tried again only after this long: new videos may be there by then. */
const AGAIN_MS: Record<RepairStep, number> = { swap: 7 * DAY_MS, swap_words: 7 * DAY_MS, find: 30 * DAY_MS, find_words: 30 * DAY_MS, find_mv: 30 * DAY_MS };
/** After an error (not an empty answer): the same step again. */
const AFTER_ERROR_MS = 6 * 3_600_000;
/** Searches a step makes at most. */
const SEARCHES: Record<RepairStep, number> = { swap: 1, swap_words: 1, find: 3, find_words: 1, find_mv: 1 };
/** Titles and lengths read beside the searches, 1 unit each. */
const LOOKUPS = 5;
const costOf = (step: RepairStep, searchCost: number) => SEARCHES[step] * searchCost + LOOKUPS;
/** Of the day's search budget the program uses at most this share by itself; the rest is for visitors and the operator. */
export const REPAIR_SHARE = 0.7;
/** While songs of the popularity chart are still to be looked for, this much: the chart has the rest up to 70% (D-180). */
export const REPAIR_SHARE_BESIDE_CHART = 0.5;
/** D-199: the music video is all that a finished dance lacks to be a whole set: one search each, before anything else gets the rest of the day. */
const SET_SHARE = 0.9;
const EVERY_MS = 2 * 60_000;
/** A song the operator's laptop works on is left alone this long after its last step. */
const HANDS_OFF_MS = 3_600_000;
/** From this many songs nothing helped, it is more than those songs: it goes to the error log, once a day. */
export const REPEATED_FROM = 5;

/** Can be timed beside the song, as far as is known. */
const usable = (find: DanceFind) => find.kind === 'dance' && find.verdict !== 'drop' && (find.verdict === 'use' || (!find.partial && !find.duplicate && find.fit !== 'short' && find.fit !== 'long' && find.look !== 'no_dancer'));
const alone = (find: DanceFind) => find.solo === true || (find.solo === null && worthScan(find.look, find.checks));
/** D-187: its sound is not the song's, or runs away from it: heard, and no use. */
const offBeat = (find: DanceFind) => find.verdict === '' && (find.sound === 'none' || find.sound === 'drift');

/**
 * null: nothing the server could do. A dance nobody looked at yet may be of one person: the laptop
 * looks first. `failed` (D-187): scanned, and not good enough for visitors; another video is needed.
 */
export function repairNeed(song: Pick<FindSong, 'playable' | 'ordinary' | 'finds'>, failed: ReadonlySet<string> = new Set()): RepairNeed | null {
  // D-194: one with the melody removed is as little use as one that does not play.
  if (!song.playable || !song.ordinary) return 'karaoke';
  const dances = song.finds.filter(usable);
  if (dances.length === 0) return 'dance';
  return dances.some((find) => !offBeat(find) && !failed.has(find.danceVideoId) && (alone(find) || (find.look === null && find.solo === null && !find.group))) ? null : 'solo';
}

/**
 * D-168 — puts the stuck songs of the operator's list right by itself, one at a time while the
 * server is awake (their order: see `plan`). It never adds a song. What was
 * tried is kept, so the same thing is not done over and over; what is left is the operator's.
 */
export class DanceRepairService {
  private running = false;
  /** Songs that wait for tomorrow's searches: not asked again before there are some. */
  private readonly outOfSearches = new Set<string>();

  constructor(
    private readonly deps: {
      db: Db;
      search: SearchService;
      finds: DanceFindsService;
      inbox: DanceInboxService;
      errorLog: ErrorLogService;
      enabled: () => Promise<boolean>;
      learned: Pick<LearnedLibrary, 'toFinish' | 'finishByItself' | 'poorScans'>;
      /** D-181: scanned dances are finished without a press. */
      finishing: () => Promise<boolean>;
      /** The player surely refused this karaoke video in Korea (not only a guess). */
      refused: (videoId: string) => boolean;
      now: () => number;
      /** The popularity chart still needs searches today. */
      chartWaiting?: () => boolean;
    },
  ) {}

  private share(): number {
    return this.deps.chartWaiting?.() ? REPAIR_SHARE_BESIDE_CHART : REPAIR_SHARE;
  }

  /** Puts one song right, or finds out that this way does not help. Null when nothing is to be done now. */
  async step(): Promise<{ songVideoId: string; step: RepairStep; helped: boolean } | null> {
    if (this.running || !(await this.deps.enabled())) return null;
    this.running = true;
    try {
      return await this.next();
    } finally {
      this.running = false;
    }
  }

  private async next(): Promise<{ songVideoId: string; step: RepairStep; helped: boolean } | null> {
    const { db, search } = this.deps;
    const now = this.deps.now();
    const plan = await this.plan();
    // D-193: a finished dance only lacks its music video: one search makes the set whole, so it goes first.
    for (const { song, step } of [...(await this.videoPlan()), ...plan]) {
      if (!step) continue;
      const id = song.songVideoId;
      const spare = await search.spare(costOf(step, search.searchCost), step === 'find_mv' ? SET_SHARE : this.share());
      if (spare) this.outOfSearches.delete(id);
      // The reviewed channels' lists cost nothing: these are asked all the same, once.
      else if (step !== 'swap' || this.outOfSearches.has(id)) continue;
      let answer: string | boolean | 'busy';
      try {
        answer = await this.apply(song, step, spare);
      } catch (error) {
        await this.remember(id, step, now, AFTER_ERROR_MS, true);
        throw error;
      }
      if (answer === 'busy') {
        this.outOfSearches.add(id);
        continue;
      }
      const helped = answer !== false;
      if (!helped) await this.remember(id, step, now, AGAIN_MS[step], false);
      const target = typeof answer === 'string' ? answer : id;
      // Held for want of what is there now: its turn comes again.
      if (helped) await db.query("UPDATE song_work SET status = 'waiting', reason = '', updated_at = $2 WHERE song_video_id = $1 AND status = 'held' AND reason IN ('no_karaoke', 'no_dance', 'no_solo', 'no_moves')", [target, new Date(now).toISOString()]);
      return { songVideoId: target, step, helped };
    }
    const stuck = plan.filter((entry) => entry.step === null).length;
    if (stuck >= REPEATED_FROM) await this.tell(stuck, now);
    return null;
  }

  /** D-181: gives every scanned dance that waits to visitors, one a song; the operator looks at them later. */
  async finishScanned(): Promise<Array<{ danceVideoId: string; songVideoId: string }>> {
    const { finds, learned } = this.deps;
    if (!(await this.deps.finishing())) return [];
    const waiting = await learned.toFinish();
    if (waiting.length === 0) return [];
    // One whose karaoke video does not play gets another one first (D-168).
    const refused = new Set((await finds.list()).filter((song) => !song.playable || !song.ordinary).map((song) => song.songVideoId));
    const finished: Array<{ danceVideoId: string; songVideoId: string }> = [];
    for (const one of waiting) if (!refused.has(one.songVideoId) && (await learned.finishByItself(one.danceVideoId, one.songVideoId)) === null) finished.push(one);
    return finished;
  }

  /** For the live board: what becomes of each song that lacks something. Empty while it is switched off. */
  async states(): Promise<Record<string, RepairState>> {
    if (!(await this.deps.enabled())) return {};
    const { search } = this.deps;
    const states: Record<string, RepairState> = {};
    for (const { song, step } of await this.plan()) states[song.songVideoId] = !step ? 'given_up' : (await search.spare(costOf(step, search.searchCost), this.share())) ? 'queued' : 'no_searches';
    return states;
  }

  /** D-183: the songs only the operator can help, and how many the server still looks for (D-199: music videos of finished dances too: the shared screen waits for them). */
  async stuck(): Promise<{ songs: StuckSong[]; looking: number }> {
    const plan = await this.plan();
    const given = plan.filter((entry) => entry.step === null).map((entry) => entry.song);
    const failed = await this.deps.learned.poorScans();
    const rows = new Map((await this.deps.db.query<{ id: string; channel_title: string; song_key: string | null }>("SELECT s.song_video_id AS id, s.channel_title, r.song_key FROM dance_find_songs s LEFT JOIN review_videos r ON r.video_id = s.song_video_id WHERE s.song_video_id = ANY($1::text[])", [given.map((song) => song.songVideoId)])).map((row) => [row.id, row]));
    const names = await karaokeNames(this.deps.db, given.map((song) => ({ videoId: song.songVideoId, title: song.title, channelTitle: rows.get(song.songVideoId)?.channel_title ?? '', songKey: rows.get(song.songVideoId)?.song_key ?? null })));
    const songs = given.map((song, index): StuckSong => ({
      songVideoId: song.songVideoId,
      title: names[index]!.songTitle || song.title || song.songVideoId,
      artist: names[index]!.artist,
      need: repairNeed(song, failed)!,
      otherVersion: song.playable && !song.ordinary,
      apart: song.finds.filter((find) => find.kind === 'dance' && (!usable(find) || offBeat(find) || failed.has(find.danceVideoId))).length,
    }));
    const order: readonly RepairNeed[] = ['karaoke', 'dance', 'solo'];
    return { songs: songs.sort((a, b) => order.indexOf(a.need) - order.indexOf(b.need)), looking: plan.length - given.length + ((await this.deps.enabled()) ? (await this.videoPlan()).length : 0) };
  }

  /** D-183: the video the operator found for a stuck song. `songVideoId`: the song now, another one after its karaoke video was changed. */
  async give(songVideoId: string, videoIds: readonly string[]): Promise<{ result: GivenLink; songVideoId: string }> {
    const { finds, search } = this.deps;
    const answer = (result: GivenLink, id = songVideoId) => ({ result, songVideoId: id });
    const read = async () => (await finds.list()).find((song) => song.songVideoId === songVideoId);
    const song = await read();
    if (!song) return answer('gone');
    if (repairNeed(song) === 'karaoke') {
      const id = videoIds[0]!;
      const video = await search.video(id, null).then((lookup) => (lookup.known ? lookup.video : null), () => null);
      if (!video || id === songVideoId || video.playback === 'blocked' || !(await search.karaokePlays({ videoId: id, title: video.title, channelId: video.channelId, channelTitle: video.channelTitle }))) return answer('unplayable');
      if (video.kind !== 'karaoke' && isDanceTitle(video.title)) return answer('not_karaoke');
      if (!isOrdinaryTrack(video.title)) return answer('other_version');
      const now = await finds.swap(songVideoId, id);
      return now && now !== 'busy' ? answer('taken', now) : answer('unplayable');
    }
    const intake = await finds.paste(songVideoId, videoIds);
    if (typeof intake === 'string') return answer('busy');
    if (intake.added + intake.known === 0) return answer('unplayable');
    // Left out before, but wanted now: heard once more, too.
    for (const find of (await read())?.finds ?? []) if (videoIds.includes(find.danceVideoId) && (find.verdict === 'drop' || offBeat(find))) await finds.change(songVideoId, find.danceVideoId, { verdict: '', sound: '' });
    const now = await read();
    if (now && repairNeed(now, await this.deps.learned.poorScans()) === null) return answer('taken');
    return answer(now?.finds.some((find) => videoIds.includes(find.danceVideoId) && usable(find)) ? 'several' : 'unfit');
  }

  /** Something is left that the server can do, now or once there are searches again: it must not fall asleep (D-175). */
  async pending(): Promise<boolean> {
    return (await this.deps.enabled()) && ((await this.videoPlan()).length > 0 || (await this.plan()).some((entry) => entry.step !== null));
  }

  /**
   * The songs that lack something, with what is to be tried next (null: everything was). First those
   * the operator put in that wait for their turn, then karaoke videos (D-170: one search gives back a
   * song whose dances are there already; a dance takes up to four and is often not found), then the rest.
   */
  private async plan(): Promise<Array<{ song: FindSong; step: RepairStep | null }>> {
    const { db, finds } = this.deps;
    const now = this.deps.now();
    const at = new Date(now).toISOString();
    const listed = await finds.list();
    const work = new Map(
      (await db.query<{ song_video_id: string; status: string; reason: string; busy: boolean; chosen: boolean }>("SELECT song_video_id, status, reason, status = 'doing' AND updated_at > $1 AS busy, status IN ('waiting', 'doing') AND priority <= 2 AS chosen FROM song_work WHERE song_video_id <> '' ORDER BY priority, id", [new Date(now - HANDS_OFF_MS).toISOString()])).map((row, order) => [row.song_video_id, { ...row, order }]),
    );
    const tried = new Set((await db.query<{ key: string }>("SELECT song_video_id || ' ' || step AS key FROM dance_repairs WHERE again_at > $1", [at])).map((row) => row.key));
    const shown = new Set((await db.query<{ id: string }>('SELECT DISTINCT song_video_id AS id FROM learned_song_links WHERE timing_confirmed')).map((row) => row.id));
    const turn = (song: FindSong) => work.get(song.songVideoId)?.order ?? Number.MAX_SAFE_INTEGER;
    const group = (song: FindSong) => (work.get(song.songVideoId)?.chosen ? 0 : song.playable ? 2 : 1);
    const failed = await this.deps.learned.poorScans();
    const plan: Array<{ song: FindSong; step: RepairStep | null }> = [];
    for (const song of [...listed].sort((a, b) => group(a) - group(b) || turn(a) - turn(b))) {
      const id = song.songVideoId;
      const need = repairNeed(song, failed);
      const job = work.get(id);
      // Put off by the operator, or in the laptop's hands now.
      if (!need || job?.busy || (job?.status === 'held' && job.reason === 'operator')) continue;
      if (need !== 'karaoke' && shown.has(id)) continue;
      // What a person settled is not undone on the word of one visitor or for the channel's name.
      const settled = shown.has(id) || song.finds.some((find) => find.verdict === 'use' && !find.byProgram);
      // Another version is changed all the same (D-194): visitors keep what they have until the new one is timed.
      if (need === 'karaoke' && song.ordinary && settled && !this.deps.refused(id)) continue;
      const step = REPAIR_WAYS[need].find((way) => !tried.has(`${id} ${way}`));
      plan.push({ song, step: step ?? null });
    }
    return plan;
  }

  /** D-193: songs visitors dance to whose music video was not looked for yet. */
  private async videoPlan(): Promise<Array<{ song: FindSong; step: RepairStep }>> {
    const { db, finds } = this.deps;
    const shown = new Set((await db.query<{ id: string }>('SELECT DISTINCT song_video_id AS id FROM learned_song_links WHERE timing_confirmed')).map((row) => row.id));
    const tried = new Set((await db.query<{ id: string }>("SELECT song_video_id AS id FROM dance_repairs WHERE step = 'find_mv' AND again_at > $1", [new Date(this.deps.now()).toISOString()])).map((row) => row.id));
    return (await finds.list()).filter((song) => song.playable && song.ordinary && !song.mvLooked && shown.has(song.songVideoId) && !tried.has(song.songVideoId)).map((song) => ({ song, step: 'find_mv' }));
  }

  /** The new karaoke video's id, whether it helped, or `busy` when there was no search left. */
  private async apply(song: FindSong, step: RepairStep, spare: boolean): Promise<string | boolean | 'busy'> {
    const { finds, inbox } = this.deps;
    const id = song.songVideoId;
    // The same channel's ordinary version first: the start goes with it.
    if (step === 'swap') return (song.ordinary ? null : await finds.toStandard(id)) ?? (await finds.swap(id, undefined, spare)) ?? false;
    if (step === 'swap_words') {
      const row = (await this.deps.db.query<{ title: string; channel_title: string }>('SELECT title, channel_title FROM dance_find_songs WHERE song_video_id = $1', [id]))[0];
      const other = await inbox.playableSongOther(row?.title || song.title, row?.channel_title ?? '');
      return other === 'busy' ? other : other ? ((await finds.swap(id, other)) ?? false) : false;
    }
    if (step === 'find_mv') {
      const { busy, added, known } = await finds.findMusicVideo(id);
      return busy ? 'busy' : added + known > 0;
    }
    const { busy } = step === 'find' ? await finds.find(id) : await finds.findOther(id);
    const now = (await finds.list()).find((entry) => entry.songVideoId === id);
    if (now && repairNeed(now, await this.deps.learned.poorScans()) === null) return true;
    return busy ? 'busy' : false;
  }

  private async remember(songVideoId: string, step: RepairStep, now: number, forMs: number, failed: boolean): Promise<void> {
    await this.deps.db.query(
      `INSERT INTO dance_repairs (song_video_id, step, failed, tried_at, again_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (song_video_id, step) DO UPDATE SET failed = EXCLUDED.failed, tried_at = EXCLUDED.tried_at, again_at = EXCLUDED.again_at`,
      [songVideoId, step, failed, new Date(now).toISOString(), new Date(now + forMs).toISOString()],
    );
  }

  /** Many songs nothing helps: perhaps the way itself is wrong, which only a change of the program puts right. */
  private async tell(songs: number, now: number): Promise<void> {
    const code = 'DANCE_REPAIR_STUCK';
    const told = await this.deps.db.query('SELECT 1 FROM error_log WHERE code = $1 AND at > $2 LIMIT 1', [code, new Date(now - DAY_MS).toISOString()]);
    if (told.length === 0) await this.deps.errorLog.record({ source: 'server', level: 'warn', module: 'M12', code, message: `${songs} dance songs could not be put right by any of the automatic ways`, context: { songs } });
  }

  startMaintenance(onError?: (error: unknown) => void): () => void {
    const timer = setInterval(() => {
      this.finishScanned().then(() => this.step()).catch((error: unknown) => {
        onError?.(error);
        void this.deps.errorLog.record({ source: 'server', level: 'warn', module: 'M12', code: 'DANCE_REPAIR_FAILED', message: error instanceof Error ? error.message : String(error) });
      });
    }, EVERY_MS);
    timer.unref();
    return () => clearInterval(timer);
  }
}
