import { dutiesOf, itemsOf, motionItems, poorScan as poor, type Duty, type FindSong, type LearnAttempt, type LearnedSummary, type MotionItem, type SongLinkView } from '@gk/dance-board';
import { stoppedAt } from './resume';
import type { WorkBoard } from './work';

interface Read {
  learned: readonly LearnedSummary[];
  links: Readonly<Record<string, readonly SongLinkView[]>>;
  attempts: readonly LearnAttempt[];
  work: WorkBoard;
}

/** D-189: a scan that was stopped half way in this window goes on from there. */
const halfRead = (danceVideoId: string): boolean => stoppedAt(danceVideoId) !== null;
/** Tried and not good enough: another video is needed, not the same again. */
export const poorScan = (item: MotionItem): boolean => poor(item, halfRead);

/**
 * D-168 — the listed songs that the program on the operator's screen can take further (look, time,
 * scan), those the operator put in first: the ones with a duty of the laptop (`dutiesOf`, D-200)
 * and no finished dance yet.
 */
export function leftToDo(songs: readonly FindSong[], read: Read): string[] {
  const items = motionItems(songs, read.learned, read.links, read.attempts);
  const order = new Map(read.work.items.map((item, index) => [item.songVideoId, item.reason === 'operator' ? -1 : index]));
  const place = (song: FindSong) => order.get(song.songVideoId) ?? Number.MAX_SAFE_INTEGER;
  const elsewhere = new Set(read.work.elsewhere);
  const open = songs.filter((song) => {
    // D-222: another window is at it.
    if (elsewhere.has(song.songVideoId)) return false;
    const own = itemsOf(items, song.songVideoId);
    return !own.some((item) => item.state === 'shown') && dutiesOf(song, own, { putOff: place(song) < 0, halfRead }).some((duty) => duty.who === 'laptop');
  });
  return open.sort((a, b) => place(a) - place(b)).map((song) => song.songVideoId);
}

/** D-193: songs visitors dance to already, whose music video can be timed now, or (D-199) whose dance has a guessed start to hear once more. */
export function videosLeft(songs: readonly FindSong[], read: Omit<Read, 'work'>): FindSong[] {
  const items = motionItems(songs, read.learned, read.links, read.attempts);
  return songs.filter((song) => {
    const own = itemsOf(items, song.songVideoId);
    return own.some((item) => item.state === 'shown') && dutiesOf(song, own).some((duty) => duty.who === 'laptop' && duty.step !== 'renew');
  });
}

/** D-214: dances visitors have that were scanned an earlier way: scanned once more when no other song waits. */
export function renewalsLeft(songs: readonly FindSong[], read: Omit<Read, 'work'>): Array<{ item: MotionItem; duty: Duty }> {
  const items = motionItems(songs, read.learned, read.links, read.attempts);
  return songs.flatMap((song) => {
    const own = itemsOf(items, song.songVideoId);
    const duty = dutiesOf(song, own).find((one) => one.step === 'renew');
    const item = duty && own.find((one) => one.find.danceVideoId === duty.videoId);
    return item ? [{ item, duty }] : [];
  });
}

/** Songs with something to do, without those that are only scanned once more. */
const unfinished = (songs: readonly FindSong[], read: Read): Set<string> =>
  new Set([...read.work.items.filter((item) => item.status === 'waiting' || item.status === 'doing').map((item) => item.songVideoId || String(item.id)), ...leftToDo(songs, read), ...videosLeft(songs, read).map((song) => song.songVideoId)]);

/** The songs one press of "작업 시작" goes through, by id: those that wait on the work list, the listed ones that can be taken further, and (D-214) finished ones to scan once more. */
export const songsLeft = (songs: readonly FindSong[], read: Read): Set<string> => new Set([...unfinished(songs, read), ...renewalsLeft(songs, read).map(({ item }) => item.song.songVideoId)]);

/** D-214: how many of them are finished songs, only scanned once more. */
export const againOnly = (songs: readonly FindSong[], read: Read): number => songsLeft(songs, read).size - unfinished(songs, read).size;
