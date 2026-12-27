import { learnedOutdated } from '@gk/dance-coach';
import { canGoOn, guessedVideo, guessToHear, guessToScan, isUnsent, motionDone, motionItems, motionNext, nextForOne, nextVideo, type FindSong, type LearnAttempt, type LearnedSummary, type MotionItem, type SongLinkView } from '@gk/dance-board';
import { stoppedAt } from './resume';
import type { WorkBoard } from './work';

interface Read {
  learned: readonly LearnedSummary[];
  links: Readonly<Record<string, readonly SongLinkView[]>>;
  attempts: readonly LearnAttempt[];
  work: WorkBoard;
}

/** Tried and not good enough, and scans have not got better since: another video is needed, not the same again. */
export const poorScan = (item: MotionItem): boolean => motionNext(item) === 'rescan' && stoppedAt(item.find.danceVideoId) === null && item.link?.review !== 'scan' && !(item.learned && learnedOutdated(item.learned.quality));

/**
 * D-168 — the listed songs that the program on the operator's screen can take further (look, time,
 * scan), those the operator put in first. Left out: finished, waiting for a person's look, put off,
 * and those for which nothing is left to try here.
 */
export function leftToDo(songs: readonly FindSong[], read: Read): string[] {
  const items = motionItems(songs, read.learned, read.links, read.attempts);
  const order = new Map(read.work.items.map((item, index) => [item.songVideoId, item.reason === 'operator' ? -1 : index]));
  const place = (song: FindSong) => order.get(song.songVideoId) ?? Number.MAX_SAFE_INTEGER;
  const open = songs.filter((song) => {
    if (!canGoOn(song) || place(song) < 0) return false;
    const own = items.filter((item) => item.song.songVideoId === song.songVideoId);
    if (own.some((item) => motionDone(item) || motionNext(item) === 'finish')) return false;
    const scan = own.filter((item) => ['scan', 'rescan'].includes(motionNext(item)));
    const poor = scan.filter((item) => poorScan(item));
    const skip = new Set(poor.map((item) => item.find.danceVideoId));
    return scan.some((item) => !poor.includes(item) && item.sent && item.find.verdict === 'use') || song.finds.some((find) => isUnsent(find) && !skip.has(find.danceVideoId)) || guessToScan(song, skip) !== null || nextForOne(song, skip)?.find.kind === 'dance';
  });
  return open.sort((a, b) => place(a) - place(b)).map((song) => song.songVideoId);
}

/** D-193: songs visitors dance to already, whose music video can be timed now, or (D-199) whose dance has a guessed start to hear once more. */
export function videosLeft(songs: readonly FindSong[], read: Omit<Read, 'work'>): FindSong[] {
  const items = motionItems(songs, read.learned, read.links, read.attempts);
  return songs.filter((song) => {
    const shown = items.filter((item) => item.song.songVideoId === song.songVideoId && item.state === 'shown');
    return shown.length > 0 && (nextVideo(song) !== null || guessedVideo(song) !== null || (canGoOn(song) && shown.some((item) => guessToHear(item.find))));
  });
}

/** The songs one press of "작업 시작" goes through, by id: those that wait on the work list, and the listed ones that can be taken further. */
export const songsLeft = (songs: readonly FindSong[], read: Read): Set<string> =>
  new Set([...read.work.items.filter((item) => item.status === 'waiting' || item.status === 'doing').map((item) => item.songVideoId || String(item.id)), ...leftToDo(songs, read), ...videosLeft(songs, read).map((song) => song.songVideoId)]);
