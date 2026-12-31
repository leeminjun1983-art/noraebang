import { isOpen, offBeat, repairNeed, spentDances, toFinish, usableDance, type RepairNeed, type RepairState } from '@gk/dance-board';
import { isDanceTitle, isOrdinaryTrack, parseSongInfo } from '@gk/search';
import type { Db } from '../db';
import { asWork, hoursToLastHours, quotaDay, type ApiUsageService } from './api-usage';
import type { DanceDutiesService, SongDuties } from './dance-duties';
import type { DanceFindsService, FindSong } from './dance-finds';
import type { DanceInboxService } from './dance-inbox';
import type { LearnedLibrary } from './dance-learned';
import type { ErrorLogService } from './error-log';
import type { KaraokeGateService } from './karaoke-gate';
import type { SearchService } from './search';
import { karaokeNames } from './song-names';
import type { VideoListService } from './video-list';

/** list (D-233): the names of the known channels' videos, without a search; list_solo: the same, for a song that lacks nothing but could have a dance of one person. */
export type RepairStep = 'list' | 'list_solo' | 'swap' | 'swap_words' | 'find' | 'find_words' | 'find_mv';
/** D-183 — a song every way of the server was tried for: the operator finds the video, or says that nobody dances to it. */
export interface StuckSong {
  songVideoId: string;
  title: string;
  artist: string;
  need: RepairNeed;
  /** D-194: its karaoke video plays, but is not the ordinary backing track. */
  otherVersion: boolean;
  /** D-231: its karaoke video plays, but nothing vouches for its being one: the operator may say so. */
  doubted: boolean;
  /** Dance videos that were found and set apart. */
  apart: number;
}
/** What became of the link given for a stuck song. unsure (D-231): nothing vouches for its being a karaoke video; the operator may say so. several: more than one person dances in it; unfit: not the whole song, or no dancer. */
export type GivenLink = 'taken' | 'unplayable' | 'not_karaoke' | 'unsure' | 'other_version' | 'unfit' | 'several' | 'busy' | 'gone';
/** The ways to put it right, in order; when none helped, the song is for the operator. */
export const REPAIR_WAYS: Record<RepairNeed, readonly RepairStep[]> = { karaoke: ['list', 'swap', 'swap_words'], dance: ['list', 'find', 'find_words'], solo: ['list', 'find', 'find_words'] };

const DAY_MS = 24 * 3_600_000;
/** What did not help is tried again only after this long: new videos may be there by then. */
const AGAIN_MS: Record<RepairStep, number> = { list: DAY_MS, list_solo: 7 * DAY_MS, swap: 7 * DAY_MS, swap_words: 7 * DAY_MS, find: 30 * DAY_MS, find_words: 30 * DAY_MS, find_mv: 30 * DAY_MS };
/** After an error (not an empty answer): the same step again. */
const AFTER_ERROR_MS = 6 * 3_600_000;
/** Searches a step makes at most. */
const SEARCHES: Record<RepairStep, number> = { list: 0, list_solo: 0, swap: 1, swap_words: 1, find: 3, find_words: 1, find_mv: 1 };
/** Titles and lengths read beside the searches, 1 unit each. */
const LOOKUPS = 5;
const fromList = (step: RepairStep): boolean => step === 'list' || step === 'list_solo';
const costOf = (step: RepairStep, searchCost: number) => SEARCHES[step] * searchCost + LOOKUPS;
/** Of the program's part of the day's searches (the visitors' is kept apart, see `SearchService`, D-210) this work uses at most this share: the rest is left for music videos. */
export const REPAIR_SHARE = 0.9;
/** While songs of the popularity chart are still to be looked for, this much: the chart has the rest up to 90% (D-180). */
export const REPAIR_SHARE_BESIDE_CHART = 0.6;
/** D-199: the music video is all that a finished dance lacks to be a whole set: one search each, before anything else gets the rest of the day. */
const SET_SHARE = 1;
/** D-243: the name its searches are counted under. */
const SET_WORK = 'dance_find_mv';
const EVERY_MS = 2 * 60_000;
/** A song the operator's laptop works on is left alone this long after its last step. */
const HANDS_OFF_MS = 3_600_000;
/** From this many songs nothing helped, it is more than those songs: it goes to the error log, once a day. */
export const REPEATED_FROM = 5;

const LACKS: Record<RepairNeed, string> = { karaoke: 'no karaoke video that plays was found', dance: 'no dance video was found', solo: 'only groups were found dancing it' };

/** What the server is to look for, as the shared judgement says (D-200). */
const needOf = ({ duties }: SongDuties): RepairNeed | null => {
  const step = duties.find((duty) => duty.who === 'server')?.step;
  return step === 'karaoke' || step === 'dance' || step === 'solo' ? step : null;
};
interface Planned {
  entry: SongDuties;
  song: FindSong;
  need: RepairNeed;
  /** Null: every way was tried. */
  step: RepairStep | null;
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
      gate: Pick<KaraokeGateService, 'judge' | 'approve'>;
      lists: Pick<VideoListService, 'kinds' | 'ready' | 'karaokeOf' | 'dancesOf'>;
      errorLog: ErrorLogService;
      apiUsage: Pick<ApiUsageService, 'byWork'>;
      enabled: () => Promise<boolean>;
      learned: Pick<LearnedLibrary, 'finishByItself'>;
      /** What is next for each song, and who does it. */
      duties: Pick<DanceDutiesService, 'read' | 'of' | 'watch'>;
      /** D-181: scanned dances are finished without a press. */
      finishing: () => Promise<boolean>;
      /** The player surely refused this karaoke video in Korea (not only a guess). */
      refused: (videoId: string) => boolean;
      now: () => number;
      /** The popularity chart still needs searches today. */
      chartWaiting?: () => boolean;
    },
  ) {}

  /** Whether there is enough left today for this step: the lists take look-ups only, which are counted apart from searches. */
  private spare(step: RepairStep): Promise<boolean> {
    const { search } = this.deps;
    return fromList(step) ? search.spare(LOOKUPS, 1, 'lookup') : search.spare(costOf(step, search.searchCost), step === 'find_mv' ? SET_SHARE : this.share(), 'search', step === 'find_mv');
  }

  private share(): number {
    return this.deps.chartWaiting?.() ? REPAIR_SHARE_BESIDE_CHART : REPAIR_SHARE;
  }

  /** Puts one song right, or finds out that this way does not help. Null when nothing is to be done now. */
  async step(): Promise<{ songVideoId: string; step: RepairStep; helped: boolean } | null> {
    if (this.running) return null;
    if (!(await this.deps.enabled())) {
      // Nobody looks for music videos: nothing is kept for them either.
      this.deps.search.keepForSets(0);
      return null;
    }
    this.running = true;
    try {
      return await this.next();
    } finally {
      this.running = false;
    }
  }

  private async next(): Promise<{ songVideoId: string; step: RepairStep; helped: boolean } | null> {
    const { db } = this.deps;
    const now = this.deps.now();
    const plan = await this.plan();
    const videos = await this.videoPlan();
    this.deps.search.keepForSets(await this.setsToCome(videos.length));
    // D-193: a finished dance only lacks its music video: one search makes the set whole, so it goes first.
    for (const { song, step } of [...videos, ...plan.filter((entry) => entry.step === 'list'), ...(await this.listPlan()), ...plan.filter((entry) => entry.step !== 'list')]) {
      if (!step) continue;
      const id = song.songVideoId;
      const spare = await this.spare(step);
      if (spare) this.outOfSearches.delete(id);
      // The reviewed channels' lists cost nothing: these are asked all the same, once.
      else if (step !== 'swap' || this.outOfSearches.has(id)) continue;
      let answer: string | boolean | 'busy';
      try {
        answer = await asWork(`dance_${step}`, () => this.apply(song, step, spare));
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
    if (stuck >= REPEATED_FROM) await this.tell(now);
    return null;
  }

  /** D-181: gives every scanned dance that waits to visitors, one a song; the operator looks at them later. */
  async finishScanned(): Promise<Array<{ danceVideoId: string; songVideoId: string }>> {
    const { duties, learned } = this.deps;
    if (!(await this.deps.finishing())) return [];
    const finished: Array<{ danceVideoId: string; songVideoId: string }> = [];
    for (const { song, own, duties: next } of await duties.read()) {
      const item = next.some((duty) => duty.step === 'finish') ? toFinish(own) : null;
      if (!item) continue;
      const one = { danceVideoId: item.find.danceVideoId, songVideoId: song.songVideoId };
      if ((await learned.finishByItself(one.danceVideoId, one.songVideoId)) === null) finished.push(one);
    }
    return finished;
  }

  /** For the live board: what becomes of each song that lacks something. Empty while it is switched off. */
  async states(): Promise<Record<string, RepairState>> {
    if (!(await this.deps.enabled())) return {};
    const states: Record<string, RepairState> = {};
    for (const { song, step } of await this.plan()) states[song.songVideoId] = !step ? 'given_up' : (await this.spare(step)) ? 'queued' : 'no_searches';
    return states;
  }

  /** D-183: the songs only the operator can help, and how many the server still looks for (D-199: music videos of finished dances too: the shared screen waits for them). */
  async stuck(): Promise<{ songs: StuckSong[]; looking: number }> {
    const plan = await this.plan();
    const left = plan.filter((entry) => entry.step === null);
    const given = left.map((entry) => entry.song);
    const rows = new Map((await this.deps.db.query<{ id: string; channel_title: string; song_key: string | null }>("SELECT s.song_video_id AS id, s.channel_title, r.song_key FROM dance_find_songs s LEFT JOIN review_videos r ON r.video_id = s.song_video_id WHERE s.song_video_id = ANY($1::text[])", [given.map((song) => song.songVideoId)])).map((row) => [row.id, row]));
    const names = await karaokeNames(this.deps.db, given.map((song) => ({ videoId: song.songVideoId, title: song.title, channelTitle: rows.get(song.songVideoId)?.channel_title ?? '', songKey: rows.get(song.songVideoId)?.song_key ?? null })));
    const apart = ({ song, own }: SongDuties) => {
      const spent = spentDances(own);
      return song.finds.filter((find) => find.kind === 'dance' && (!usableDance(find) || offBeat(find) || spent.has(find.danceVideoId))).length;
    };
    const songs = given.map((song, index): StuckSong => ({
      songVideoId: song.songVideoId,
      title: names[index]!.songTitle || song.title || song.songVideoId,
      artist: names[index]!.artist,
      need: left[index]!.need,
      otherVersion: song.playable && !song.ordinary,
      doubted: song.karaoke.state === 'unseen',
      apart: apart(left[index]!.entry),
    }));
    const order: readonly RepairNeed[] = ['karaoke', 'dance', 'solo'];
    return { songs: songs.sort((a, b) => order.indexOf(a.need) - order.indexOf(b.need)), looking: plan.length - given.length + ((await this.deps.enabled()) ? (await this.videoPlan()).length : 0) };
  }

  /** D-183: the video the operator found for a stuck song. `songVideoId`: the song now, another one after its karaoke video was changed. */
  async give(songVideoId: string, videoIds: readonly string[], sure = false): Promise<{ result: GivenLink; songVideoId: string }> {
    const { finds, search, gate } = this.deps;
    const answer = (result: GivenLink, id = songVideoId) => ({ result, songVideoId: id });
    const read = async () => (await finds.list()).find((song) => song.songVideoId === songVideoId);
    const song = await read();
    if (!song) return answer('gone');
    if (repairNeed(song) === 'karaoke') {
      const id = videoIds[0]!;
      const video = await search.video(id, null).then((lookup) => (lookup.known ? lookup.video : null), () => null);
      if (!video || id === songVideoId || video.playback === 'blocked' || !(await search.karaokePlays({ videoId: id, title: video.title, channelId: video.channelId, channelTitle: video.channelTitle }))) return answer('unplayable');
      if (video.kind !== 'karaoke' && isDanceTitle(video.title)) return answer('not_karaoke');
      if (sure) await gate.approve(id);
      else if (!(await this.vouched(id))) return answer('unsure');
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
    if (now && !(await this.lacks(songVideoId))) return answer('taken');
    return answer(now?.finds.some((find) => videoIds.includes(find.danceVideoId) && usableDance(find)) ? 'several' : 'unfit');
  }

  /** D-231: a karaoke video given by its link passes the gate as it is. */
  async vouched(videoId: string): Promise<boolean> {
    const video = await this.deps.search.video(videoId, null).then((lookup) => lookup.video, () => null);
    return (await this.deps.gate.judge())({ videoId, title: video?.title ?? '', channelId: video?.channelId ?? '', channelTitle: video?.channelTitle ?? '' }).state === 'pass';
  }

  /**
   * D-225 — the operator passed over what the song had: another video of the same song is looked for
   * at once, in every way that was not tried for it yet. busy: no searches are left today; none:
   * nothing else is there. The song goes before the others in either case.
   */
  async more(songVideoId: string, kind: 'dance' | 'mv'): Promise<'found' | 'busy' | 'none'> {
    const { db, finds } = this.deps;
    const now = this.deps.now();
    const useful = async () => (await finds.list()).find((song) => song.songVideoId === songVideoId)?.finds.filter((find) => find.kind === kind && isOpen(find) && !offBeat(find)).map((find) => find.danceVideoId) ?? [];
    const before = new Set(await useful());
    const better = async () => (await useful()).some((id) => !before.has(id));
    await db.query('UPDATE song_work SET priority = LEAST(priority, 2) WHERE song_video_id = $1', [songVideoId]);
    if (kind === 'mv') {
      const { busy } = await finds.findMusicVideo(songVideoId, true);
      return (await better()) ? 'found' : busy ? 'busy' : 'none';
    }
    // D-233: the known channels first.
    const listed = await this.dancesListed(songVideoId);
    if (listed === true && (await better())) return 'found';
    const tried = new Set((await db.query<{ step: string }>('SELECT step FROM dance_repairs WHERE song_video_id = $1 AND again_at > $2', [songVideoId, new Date(now).toISOString()])).map((row) => row.step));
    for (const way of REPAIR_WAYS.solo) {
      if (way === 'list' || tried.has(way)) continue;
      const { busy } = way === 'find' ? await finds.find(songVideoId) : await finds.findOther(songVideoId);
      const found = await better();
      // The first way is remembered by the song itself; these words would cost a search each time.
      if (!busy && (!found || way === 'find_words')) await this.remember(songVideoId, way, now, AGAIN_MS[way], false);
      if (found) return 'found';
      if (busy) return 'busy';
    }
    return 'none';
  }

  /** D-225 — the operator saw that it is no karaoke video: it is not used any more, and the song goes on with another one. */
  async notKaraoke(songVideoId: string): Promise<{ swapped: string | null; busy: boolean }> {
    const { db, finds, inbox } = this.deps;
    await db.query('UPDATE song_work SET priority = LEAST(priority, 2) WHERE song_video_id = $1', [songVideoId]);
    const listed = await this.karaokeListed(songVideoId);
    if (typeof listed === 'string' && listed !== 'busy') return { swapped: listed, busy: false };
    const first = await finds.wantStandard(songVideoId);
    if (first === 'busy') return { swapped: null, busy: true };
    if (first.swapped) return { swapped: first.swapped, busy: false };
    const row = (await db.query<{ title: string; channel_title: string }>('SELECT title, channel_title FROM dance_find_songs WHERE song_video_id = $1', [songVideoId]))[0];
    const other = row ? await inbox.playableSongOther(row.title, row.channel_title) : null;
    if (other === 'busy') return { swapped: null, busy: true };
    const swapped = other ? await finds.swap(songVideoId, other) : null;
    return { swapped: swapped === 'busy' ? null : swapped, busy: false };
  }

  /** Something is left that the server can do, now or once there are searches again: it must not fall asleep (D-175). */
  async pending(): Promise<boolean> {
    return (await this.deps.enabled()) && ((await this.videoPlan()).length > 0 || (await this.listPlan()).length > 0 || (await this.plan()).some((entry) => entry.step !== null));
  }

  /** The song still lacks what the server looks for. */
  private async lacks(songVideoId: string): Promise<boolean> {
    return (await this.deps.duties.of(songVideoId)).some((duty) => duty.who === 'server' && duty.step !== 'finish' && duty.step !== 'find_mv');
  }

  /**
   * The songs that lack something, with what is to be tried next (null: everything was). First those
   * the operator put in that wait for their turn; then those nearest to a whole set (D-200), as the
   * searches of a day are not enough for all: a karaoke video for dances that are there already takes
   * one search (D-170), a song somebody is known to dance to up to three; last, those without a sign
   * of a dance.
   */
  private async plan(): Promise<Planned[]> {
    const { db } = this.deps;
    const now = this.deps.now();
    const at = new Date(now).toISOString();
    const work = new Map(
      (await db.query<{ song_video_id: string; busy: boolean; chosen: boolean; from_channel: boolean }>("SELECT song_video_id, from_channel, status = 'doing' AND updated_at > $1 AS busy, status IN ('waiting', 'doing') AND priority <= 2 AS chosen FROM song_work WHERE song_video_id <> '' ORDER BY priority, id", [new Date(now - HANDS_OFF_MS).toISOString()])).map((row, order) => [row.song_video_id, { ...row, order }]),
    );
    const tried = new Map((await db.query<{ key: string; failed: boolean }>("SELECT song_video_id || ' ' || step AS key, failed FROM dance_repairs WHERE again_at > $1", [at])).map((row) => [row.key, row.failed]));
    const kinds = await this.deps.lists.kinds();
    const danced = (song: FindSong) => song.finds.some((find) => find.kind === 'dance');
    const plan: Array<Planned & { turn: readonly number[] }> = [];
    for (const entry of await this.deps.duties.read()) {
      const { song, own } = entry;
      const id = song.songVideoId;
      const need = needOf(entry);
      const job = work.get(id);
      // In the laptop's hands now.
      if (!need || job?.busy) continue;
      // What a person settled is not undone on the word of one visitor or for the channel's name.
      const settled = own.some((item) => item.state === 'shown') || song.finds.some((find) => find.verdict === 'use' && !find.byProgram);
      // Another version is changed all the same (D-194): visitors keep what they have until the new one is timed.
      if (need === 'karaoke' && song.ordinary && song.karaoke.state === 'pass' && settled && !this.deps.refused(id)) continue;
      // D-231: nothing is known of it yet: read again soon (`refresh`), not changed.
      if (need === 'karaoke' && song.karaoke.why === 'not_read') continue;
      const left = REPAIR_WAYS[need].filter((way) => !tried.has(`${id} ${way}`) && (way !== 'list' || kinds.has(need === 'karaoke' ? 'karaoke' : 'dance')));
      // D-200: looked for, and not even a short or a piece of a dance came up: most likely nobody dances to it, and the searches go to other songs.
      const noDance = need === 'dance' && !danced(song) && tried.get(`${id} find`) === false;
      const near = !danced(song) ? 3 : need === 'karaoke' ? 1 : 2;
      plan.push({ entry, song, need, step: noDance && left[0] !== 'list' ? null : (left[0] ?? null), // D-217: what the program took from a channel by itself comes after every song of the list.
        turn: [job?.chosen ? 0 : job?.from_channel ? 4 : near, left.reduce((sum, way) => sum + SEARCHES[way], 0), job?.order ?? Number.MAX_SAFE_INTEGER] });
    }
    return plan.sort((a, b) => a.turn[0]! - b.turn[0]! || a.turn[1]! - b.turn[1]! || a.turn[2]! - b.turn[2]!);
  }

  /** D-233: songs with no finished dance yet: the registered channels may have one person dancing it, better than what a search found. */
  private async listPlan(): Promise<Array<{ song: FindSong; step: RepairStep }>> {
    if (!(await this.deps.lists.kinds()).has('dance')) return [];
    const tried = new Set((await this.deps.db.query<{ id: string }>("SELECT song_video_id AS id FROM dance_repairs WHERE step IN ('list', 'list_solo') AND again_at > $1", [new Date(this.deps.now()).toISOString()])).map((row) => row.id));
    return (await this.deps.duties.read()).filter(({ song, own, duties }) => song.playable && song.ordinary && needOf({ song, own, duties } as SongDuties) === null && !own.some((item) => item.state === 'shown') && !tried.has(song.songVideoId)).map(({ song }) => ({ song, step: 'list_solo' }));
  }

  /** The song of a karaoke video on the list, by its title. */
  private async nameOf(songVideoId: string): Promise<{ title: string; artist: string; seconds: number | null } | null> {
    const row = (await this.deps.db.query<{ title: string; channel_title: string; duration_sec: number | null }>("SELECT COALESCE(NULLIF(s.title, ''), r.title, '') AS title, COALESCE(NULLIF(s.channel_title, ''), c.title, '') AS channel_title, s.duration_sec FROM dance_find_songs s LEFT JOIN review_videos r ON r.video_id = s.song_video_id LEFT JOIN review_channels c ON c.channel_id = r.channel_id WHERE s.song_video_id = $1", [songVideoId]))[0];
    const info = row ? parseSongInfo(row.title, row.channel_title) : null;
    return info?.songTitle && info.artist ? { title: info.songTitle, artist: info.artist, seconds: row!.duration_sec } : null;
  }

  /** D-233 — an ordinary karaoke video of the song by a known channel: its id once the song has it. */
  private async karaokeListed(songVideoId: string, ordinary = true): Promise<string | false | 'busy'> {
    const { finds, lists } = this.deps;
    const song = await this.nameOf(songVideoId);
    if (!song) return false;
    if (!(await lists.ready('karaoke'))) return 'busy';
    const videos = await lists.karaokeOf(song, new Set([songVideoId]));
    if (videos === 'busy') return videos;
    // The same channel's ordinary version runs alike: the start goes with it.
    const alike = ordinary ? null : await finds.toStandard(songVideoId);
    return alike ?? (videos[0] ? ((await finds.swap(songVideoId, videos[0].videoId)) ?? false) : false);
  }

  /** D-233 — the registered channels' dances of the song join it; whether there was a new one. */
  private async dancesListed(songVideoId: string): Promise<boolean | 'busy'> {
    const { finds, lists } = this.deps;
    const song = await this.nameOf(songVideoId);
    if (!song) return false;
    if (!(await lists.ready('dance'))) return 'busy';
    const videos = await lists.dancesOf(song, song.seconds);
    if (videos === 'busy') return videos;
    return videos.length > 0 && (await finds.addListed(songVideoId, videos)).added > 0;
  }

  /** D-193: songs visitors dance to whose music video was not looked for yet. */
  private async videoPlan(): Promise<Array<{ song: FindSong; step: RepairStep }>> {
    const tried = new Set((await this.deps.db.query<{ id: string }>("SELECT song_video_id AS id FROM dance_repairs WHERE step = 'find_mv' AND again_at > $1", [new Date(this.deps.now()).toISOString()])).map((row) => row.id));
    return (await this.deps.duties.read()).filter(({ song, duties }) => duties.some((duty) => duty.step === 'find_mv') && !tried.has(song.songVideoId)).map(({ song }) => ({ song, step: 'find_mv' }));
  }

  /**
   * D-243 — searches to keep for music videos. Going first is not enough: dances are finished all day
   * long, and by then the other work had used up the day. Besides those that wait now, as many as
   * will probably be finished before the last hours of the day, when what is left goes to all: at the
   * pace since yesterday began, but at least the songs the laptop has in hand.
   */
  private async setsToCome(waiting: number): Promise<number> {
    const now = this.deps.now();
    const hoursLeft = hoursToLastHours(now);
    if (hoursLeft === 0) return waiting;
    const today = quotaDay(now);
    const used = (await this.deps.apiUsage.byWork(2)).filter((row) => row.work === SET_WORK).reduce((sum, row) => sum + row.searches, 0);
    let hoursOfToday = 0;
    while (hoursOfToday < 24 && quotaDay(now - (hoursOfToday + 1) * 3_600_000) === today) hoursOfToday += 1;
    const pace = (used + waiting) / (24 + hoursOfToday);
    const inHand = (await this.deps.duties.read()).filter(({ song, duties }) => !song.mvLooked && duties.some((duty) => duty.who === 'laptop' && ['look', 'time', 'scan'].includes(duty.step))).length;
    return waiting + Math.max(inHand, pace * hoursLeft);
  }

  /** D-200: what the server tried for each song, and when it may try again: for the read-only report. */
  async tries(): Promise<Array<{ songVideoId: string; step: string; failed: boolean; at: string; againAt: string }>> {
    const rows = await this.deps.db.query<{ song_video_id: string; step: string; failed: boolean; tried_at: Date; again_at: Date }>('SELECT song_video_id, step, failed, tried_at, again_at FROM dance_repairs ORDER BY tried_at DESC, song_video_id, step LIMIT 1000');
    return rows.map((row) => ({ songVideoId: row.song_video_id, step: row.step, failed: row.failed, at: new Date(row.tried_at).toISOString(), againAt: new Date(row.again_at).toISOString() }));
  }

  /** The new karaoke video's id, whether it helped, or `busy` when there was no search left. */
  private async apply(song: FindSong, step: RepairStep, spare: boolean): Promise<string | boolean | 'busy'> {
    const { finds, inbox } = this.deps;
    const id = song.songVideoId;
    if (step === 'list_solo') {
      const found = await this.dancesListed(id);
      // Looked for once in a while, whatever came of it.
      return found === 'busy' ? found : false;
    }
    if (step === 'list') {
      if (!song.playable || !song.ordinary) return this.karaokeListed(id, song.ordinary);
      const found = await this.dancesListed(id);
      return found === true ? !(await this.lacks(id)) : found;
    }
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
    if (now && !(await this.lacks(id))) return true;
    return busy ? 'busy' : false;
  }

  private async remember(songVideoId: string, step: RepairStep, now: number, forMs: number, failed: boolean): Promise<void> {
    await this.deps.db.query(
      `INSERT INTO dance_repairs (song_video_id, step, failed, tried_at, again_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (song_video_id, step) DO UPDATE SET failed = EXCLUDED.failed, tried_at = EXCLUDED.tried_at, again_at = EXCLUDED.again_at`,
      [songVideoId, step, failed, new Date(now).toISOString(), new Date(now + forMs).toISOString()],
    );
  }

  /** Many songs nothing helps: perhaps the way itself is wrong, which only a change of the program puts right. D-212: which songs, and what each lacks. */
  private async tell(now: number): Promise<void> {
    const code = 'DANCE_REPAIR_STUCK';
    const told = await this.deps.db.query('SELECT 1 FROM error_log WHERE code = $1 AND at > $2 LIMIT 1', [code, new Date(now - DAY_MS).toISOString()]);
    if (told.length > 0) return;
    const { songs } = await this.stuck();
    const list = songs.map((song) => `${[song.artist, song.title].filter(Boolean).join(' - ')} (${LACKS[song.need]})`);
    await this.deps.errorLog.record({ source: 'server', level: 'warn', module: 'M12', code, message: `${songs.length} dance songs could not be put right by any of the automatic ways: ${list.join('; ')}`, context: { songs: songs.map(({ songVideoId, need }) => ({ songVideoId, need })) } });
  }

  startMaintenance(onError?: (error: unknown) => void): () => void {
    const timer = setInterval(() => {
      this.finishScanned().then(() => this.step()).then(() => this.deps.duties.watch()).catch((error: unknown) => {
        onError?.(error);
        void this.deps.errorLog.record({ source: 'server', level: 'warn', module: 'M12', code: 'DANCE_REPAIR_FAILED', message: error instanceof Error ? error.message : String(error) });
      });
    }, EVERY_MS);
    timer.unref();
    return () => clearInterval(timer);
  }
}
