import { PUBLISH_SCORE, learnedOutdated, scoreOf, whoDances } from '@gk/dance-coach';
import { isOrdinaryTrack, mirroredTitle } from '@gk/search';
import { isUnfit, type DanceFind, type FindSong } from './finds';
import { scanGate } from './gate';
import type { LearnAttempt, LearnedSummary, SongLinkView } from './types';

/**
 * D-139 — a dance video sent on from 안무영상검수 and how far it is:
 *  read     its moves are to be read
 *  failed   it was read, but nothing usable came out
 *  check    read; a person looks whether the moves are right
 *  merged   its moves went into those of another video of the song
 *  shown    used by visitors (coach and score)
 */
export type MotionState = 'read' | 'failed' | 'check' | 'merged' | 'shown';
export interface MotionItem {
  key: string;
  song: FindSong;
  find: DanceFind;
  state: MotionState;
  learned: LearnedSummary | null;
  attempt: LearnAttempt | null;
  score: number | null;
  /** D-154: sent on from 안무영상검수; false for one that the automatic scan (or the earlier screen) read. */
  sent: boolean;
  /** Its noraebang video, once linked. */
  link: SongLinkView | null;
}

/** Nothing is left to do for it: visitors use its moves, by themselves or in another video's. */
export const motionDone = (item: MotionItem): boolean => item.state === 'shown' || item.state === 'merged';

const ORDER: readonly MotionState[] = ['check', 'read', 'failed', 'shown', 'merged'];

const isDance = (find: DanceFind): boolean => find.kind === 'dance' && (find.verdict === 'use' || !find.partial);
/** A video known only from its scan: nothing was said of it in 안무영상검수 yet. */
const scannedOnly = (danceVideoId: string, title: string, offsetSec: number): DanceFind => ({
  danceVideoId, kind: 'dance', title, channelTitle: '', durationSec: null, fit: 'unknown', mirrored: mirroredTitle(title), group: false, partial: false, duplicate: false, single: false,
  offsetSec, sections: [], sound: '', verdict: '', byProgram: false, reasons: [], note: '', solo: null, look: null, checks: null,
});

export function motionItems(songs: readonly FindSong[], learned: readonly LearnedSummary[], links: Readonly<Record<string, readonly SongLinkView[]>>, attempts: readonly LearnAttempt[]): MotionItem[] {
  const make = (song: FindSong, find: DanceFind, sent: boolean): MotionItem => {
    const id = find.danceVideoId;
    const summary = learned.find((entry) => entry.danceVideoId === id) ?? null;
    const attempt = attempts.find((entry) => entry.danceVideoId === id && entry.status === 'review') ?? null;
    const link = (links[id] ?? []).find((entry) => entry.songVideoId === song.songVideoId) ?? null;
    const state: MotionState = !summary ? (attempt ? 'failed' : 'read') : summary.mergedInto ? 'merged' : link?.timingConfirmed === true ? 'shown' : 'check';
    return { key: `${song.songVideoId}>${id}`, song, find, state, learned: summary, attempt, score: summary ? (scoreOf(summary.coverage, summary.quality)?.score ?? null) : null, sent, link };
  };
  const items = songs.flatMap((song) => song.finds.filter((find) => isDance(find) && find.solo === true && find.verdict !== 'drop').map((find) => make(song, find, true)));

  // D-154: what the automatic scan read, or could not, is on the same lists, sent on or not.
  const listed = new Set(items.map((item) => item.key));
  const known = new Set(items.map((item) => item.find.danceVideoId));
  const add = (danceVideoId: string, songVideoId: string, title: string, link?: SongLinkView) => {
    const song = songs.find((entry) => entry.songVideoId === songVideoId) ?? { songVideoId, title: link?.title ?? '', durationSec: null, mvLooked: true, playable: true, ordinary: isOrdinaryTrack(link?.title ?? ''), finds: [] };
    const item = make(song, song.finds.find((find) => find.danceVideoId === danceVideoId) ?? scannedOnly(danceVideoId, title, link?.offsetSec ?? 0), false);
    // Turned down in 안무영상검수: nothing is to be done with it, unless visitors have it.
    if (listed.has(item.key) || (item.find.verdict === 'drop' && item.state !== 'shown')) return;
    listed.add(item.key);
    known.add(danceVideoId);
    items.push(item);
  };
  for (const entry of learned) {
    if (entry.mergedInto) continue;
    const own = links[entry.danceVideoId] ?? [];
    for (const link of own.filter((one) => one.timingConfirmed === true)) add(entry.danceVideoId, link.songVideoId, entry.title, link);
    // Not used anywhere yet: once, for the first noraebang video it can be used with.
    for (const link of own) if (!known.has(entry.danceVideoId)) add(entry.danceVideoId, link.songVideoId, entry.title, link);
    if (own.length === 0 && !known.has(entry.danceVideoId)) add(entry.danceVideoId, '', entry.title);
  }
  const read = new Set(learned.map((entry) => entry.danceVideoId));
  for (const entry of attempts) if (entry.status === 'review' && !read.has(entry.danceVideoId) && !known.has(entry.danceVideoId)) add(entry.danceVideoId, entry.songVideoId, entry.title);
  return items.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
}

/** D-181: the operator looked at it and wants another scan (`poor`: made, and not better). */
export const turnedDown = (item: MotionItem): boolean => item.link?.review === 'scan' || item.link?.review === 'poor';

/** D-167: its start is only what the sound guessed: a person hears it together with the moves, and finishing confirms both. */
export const startGuessed = (item: MotionItem): boolean => item.find.verdict === '' && item.find.sound === 'guess' && item.song.songVideoId !== '';

/** D-181, D-200: a dance of one person that is timed, or at least guessed by the sound, can go to visitors once it is scanned. The server checks the same before it gives it to them. */
export const canBeShown = (find: Pick<DanceFind, 'kind' | 'solo' | 'verdict' | 'sound'>): boolean => find.kind === 'dance' && find.solo !== false && (find.verdict === 'use' || (find.verdict === '' && find.sound === 'guess'));

/** Why the moves cannot be given to visitors yet (null: they can). */
export function motionBlock(item: MotionItem): 'score' | 'song' | 'timing' | null {
  if (item.score === null || item.score < PUBLISH_SCORE) return 'score';
  if (item.song.songVideoId === '') return 'song';
  return item.find.verdict === 'use' || startGuessed(item) ? null : 'timing';
}

/**
 * D-152 — the one thing to do now:
 *  scan    not scanned yet
 *  rescan  the scan gave nothing good enough
 *  song    scanned; its noraebang video is not known
 *  timing  scanned; its start against the song is to be confirmed in 안무영상검수
 *  finish  scanned and timed: a person looks whether the moves are right (D-167: and hears a guessed start)
 *  renew   in use, but scanned an earlier way (learnedOutdated): scanned again by itself (D-214)
 *  spare   scanned, but only one verse or a short (D-187), or said not to be one person's (D-200): not used
 *  none    nothing
 */
export type MotionNext = 'scan' | 'rescan' | 'song' | 'timing' | 'finish' | 'renew' | 'spare' | 'none';
export function motionNext(item: MotionItem): MotionNext {
  if (item.state === 'read') return 'scan';
  if (item.state === 'failed') return 'rescan';
  if (item.state === 'check') {
    // D-181: turned down by the operator: the same scan is not used again.
    if (turnedDown(item)) return 'rescan';
    const block = motionBlock(item);
    // D-200: a person said that it is not for the motion review; the song goes on with another one.
    if (item.find.solo === false && block !== 'song') return 'spare';
    // D-187: one verse or a short that the automatic scan read: spare, nobody has to time it.
    if (block === 'timing' && item.find.solo !== true && isUnfit(item.find)) return 'spare';
    // D-238: well read or not, the gate does not let it through: it is not given to visitors.
    if (block === null && scanGate(item.find).state === 'refused') return 'spare';
    return block === 'score' ? 'rescan' : (block ?? 'finish');
  }
  return item.state === 'shown' && learnedOutdated(item.learned?.quality) ? 'renew' : 'none';
}

/**
 * D-240 — a scan that was not good enough, and was made before it was known that one person dances: read
 * as a group because of a doll, or marked down for a dancer who "changed". It says little: read once
 * more, the right way, before another video is looked for.
 */
export function readAgain(item: MotionItem): boolean {
  const quality = item.learned?.quality;
  if (!item.learned || item.link?.review === 'poor') return false;
  return learnedOutdated(quality) || (!!quality && !quality.alone && whoDances(item.find) !== 'several' && ((quality.crowd ?? 0) > 0 || (!quality.picked && quality.switchesPerMin > 0)));
}

/** The four steps of a video: which are behind it, and the one it is at (null: all done). */
export function motionSteps(item: MotionItem): { done: readonly [scan: boolean, timing: boolean, moves: boolean, all: boolean]; now: number | null } {
  const all = motionDone(item);
  const next = motionNext(item);
  const done = [all || next === 'song' || next === 'timing' || next === 'finish', all || (item.find.verdict === 'use' && item.song.songVideoId !== ''), all, all] as const;
  const now = done.indexOf(false);
  return { done, now: now < 0 ? null : now };
}

/** Read with too little of the dancer seen to be worth a person's look. */
export const MOTION_MIN_COVERAGE = 0.5;
