import { learnedOutdated } from '@gk/dance-coach';
import { canGoOn, crowdToScan, crowds, guessToScan, guessedVideo, hopelessCrowd, isAlone, isSeveral, isUnfit, isUnsent, mayBeAlone, nextForOne, nextVideo, toSettle, type DanceFind, type FindSong } from './finds';
import { motionNext, type MotionItem } from './motion';

/**
 * D-200 — what is next for a dance song, and who does it. This is the only place that decides it:
 * the server (searches, finishing), the program on the operator's screen (looking, timing, scanning)
 * and the live board all ask here. When each decided for itself, a song could be left out by all of
 * them while the board said that it goes on by itself.
 */

/** What a song lacks that the server can look for without the operator's laptop. */
export type RepairNeed = 'karaoke' | 'dance' | 'solo';
export type DutyStep =
  /** server: a karaoke video that plays, a dance, a dance of one person, the music video; a scanned dance is given to visitors. */
  | RepairNeed
  | 'find_mv'
  | 'finish'
  /** laptop: see how many dance in it, time it by its sound, read its moves, time the music video, hear a guessed start again; watch: time a dance of several, only to be watched. */
  | 'look'
  | 'time'
  | 'scan'
  | 'time_mv'
  | 'hear'
  | 'watch'
  /** laptop (D-214): scan a dance that visitors have once more, as scans have got better since; when nothing else waits. */
  | 'renew'
  /** person: put off, or taken back from visitors, by the operator. */
  | 'put_off'
  | 'back';
export interface Duty {
  who: 'server' | 'laptop' | 'person';
  step: DutyStep;
  /** The video it is about; '' for a search. */
  videoId: string;
}
export interface DutyFacts {
  /** The operator put the song off. */
  putOff?: boolean;
  /** Its scan was stopped half way and goes on from there (known only in the window that scanned). */
  halfRead?: (danceVideoId: string) => boolean;
}

/** Can be timed beside the song, as far as is known. */
export const usableDance = (find: DanceFind): boolean => find.kind === 'dance' && find.verdict !== 'drop' && !isUnfit(find);
/** D-187: its sound is not the song's, or runs away from it: heard, and no use. */
export const offBeat = (find: DanceFind): boolean => find.verdict === '' && (find.sound === 'none' || find.sound === 'drift');

/** Tried and not good enough, and scans have not got better since: another video is needed, not the same again. */
export const poorScan = (item: MotionItem, halfRead: (danceVideoId: string) => boolean = () => false): boolean =>
  motionNext(item) === 'rescan' && !halfRead(item.find.danceVideoId) && item.link?.review !== 'scan' && (item.link?.review === 'poor' || !(item.learned && learnedOutdated(item.learned.quality)));

/** Dances of the song that a scan gets no further with: read too badly, or gone into another one. */
export const spentDances = (own: readonly MotionItem[], halfRead?: DutyFacts['halfRead']): Set<string> => new Set(own.filter((item) => item.state === 'merged' || poorScan(item, halfRead)).map((item) => item.find.danceVideoId));

/**
 * What another search would have to bring; null: there is a dance that may do. One nobody looked at
 * yet may be of one person: the laptop looks first. `spent` (D-187): scanned, and no use.
 */
export function repairNeed(song: Pick<FindSong, 'playable' | 'ordinary' | 'finds'>, spent: ReadonlySet<string> = new Set()): RepairNeed | null {
  // D-194: one with the melody removed is as little use as one that does not play.
  if (!canGoOn(song)) return 'karaoke';
  const dances = song.finds.filter(usableDance);
  if (dances.length === 0) return 'dance';
  return dances.some((find) => !offBeat(find) && !spent.has(find.danceVideoId) && (isAlone(find) || (find.look === null && find.solo === null && !find.group))) || crowds(song, spent).length > 0 ? null : 'solo';
}

/**
 * The dances sent on to be scanned that can be scanned now, one person's first. D-235: one of several people waits until no
 * dance of one person is left to try. D-238: the only place that picks them, for the duties and for the scan itself.
 * `guess`: one whose start is only guessed, to be scanned all the same (D-167).
 */
export const toScan = (own: readonly MotionItem[], spent: ReadonlySet<string>, guess?: string): MotionItem[] =>
  own
    .filter((item) => !item.find.aside && !spent.has(item.find.danceVideoId) && item.sent && (item.find.verdict === 'use' || item.find.danceVideoId === guess) && ['scan', 'rescan'].includes(motionNext(item)) && !hopelessCrowd(item.find) && (isAlone(item.find) || !isSeveral(item.find) || !mayBeAlone(item.song, spent)))
    .sort((a, b) => Number(isAlone(b.find)) - Number(isAlone(a.find)));

/** The scanned dance to give to visitors: one with a sure start first, then the best read. */
export const toFinish = (own: readonly MotionItem[]): MotionItem | null =>
  own.filter((item) => motionNext(item) === 'finish' && item.link?.review !== 'back' && !item.find.aside).sort((a, b) => Number(b.find.verdict === 'use') - Number(a.find.verdict === 'use') || (b.score ?? 0) - (a.score ?? 0))[0] ?? null;

/** What the program on the operator's screen does next for a song that has no finished dance yet. */
function onScreen(song: FindSong, own: readonly MotionItem[], spent: ReadonlySet<string>): Duty | null {
  const duty = (step: DutyStep, find: DanceFind): Duty => ({ who: 'laptop', step, videoId: find.danceVideoId });
  const scan = toScan(own, spent)[0]?.find ?? song.finds.find((find) => !find.aside && isUnsent(find) && !spent.has(find.danceVideoId)) ?? guessToScan(song, spent);
  if (scan) return duty('scan', scan);
  const crowd = crowdToScan(song, spent);
  if (crowd) return duty('scan', crowd);
  const next = nextForOne(song, spent);
  if (!next || next.find.kind !== 'dance') return null;
  return duty(next.step === 'look' ? 'look' : isAlone(next.find) || crowds(song, spent)[0] === next.find ? 'time' : 'watch', next.find);
}

/**
 * Everything that is to be done for the song now, the main thing first. Empty: visitors have its
 * dance, and there is nothing left to try. A song without a finished dance always has a duty: when
 * neither the laptop nor a scan can go on, the server looks for another dance.
 */
export function dutiesOf(song: FindSong, own: readonly MotionItem[], { putOff = false, halfRead }: DutyFacts = {}): Duty[] {
  const search = (step: RepairNeed | 'find_mv'): Duty => ({ who: 'server', step, videoId: '' });
  const shown = own.filter((item) => item.state === 'shown');
  if (putOff && shown.length === 0) return [{ who: 'person', step: 'put_off', videoId: '' }];
  if (!canGoOn(song)) return [search('karaoke')];
  if (shown.length > 0) {
    const film = nextVideo(song)?.find ?? guessedVideo(song);
    // D-216: together with the music video, once that is there.
    const doubt = film ? null : toSettle(song);
    const old = shown.find((item) => motionNext(item) === 'renew' && !item.find.aside);
    return [
      ...(film ? [{ who: 'laptop', step: 'time_mv', videoId: film.danceVideoId } as const] : []),
      ...(!film && !song.mvLooked && !song.finds.some((find) => find.kind === 'mv' && find.verdict === 'use') ? [search('find_mv')] : []),
      ...(doubt ? [{ who: 'laptop', step: 'hear', videoId: doubt.dance.danceVideoId } as const] : []),
      ...(old ? [{ who: 'laptop', step: 'renew', videoId: old.find.danceVideoId } as const] : []),
    ];
  }
  const ready = toFinish(own);
  if (ready) return [{ who: 'server', step: 'finish', videoId: ready.find.danceVideoId }];
  const back = own.find((item) => motionNext(item) === 'finish' && item.link?.review === 'back');
  if (back) return [{ who: 'person', step: 'back', videoId: back.find.danceVideoId }];
  const spent = spentDances(own, halfRead);
  const screen = onScreen(song, own, spent);
  if (screen && screen.step !== 'watch') return [screen];
  return [search(repairNeed(song, spent) ?? 'solo'), ...(screen ? [screen] : [])];
}

/** One song of `items` (`motionItems` of all songs). */
export const itemsOf = (items: readonly MotionItem[], songVideoId: string): MotionItem[] => items.filter((item) => item.song.songVideoId === songVideoId);
