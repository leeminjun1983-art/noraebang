import { dutiesOf, givenLeft, itemsOf, motionItems, poorScan as poor, type Duty, type FindSong, type LearnAttempt, type LearnedSummary, type MotionItem, type SongLinkView } from '@gk/dance-board';
import { stoppedAt } from './resume';
import { waitingItems, type WorkBoard } from './work';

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

/** A song whose turn comes: `id` on the work list, or null when nobody put it there yet. */
export interface Turn {
  id: number | null;
  songVideoId: string;
  name: string;
}
/**
 * D-238 — the order of the work, the same after every start: what the operator just put in, a scan
 * stopped half way, the songs nobody scanned yet, then those scanned before, the longest ago first.
 * It is read from what is stored: a window that starts anew has forgotten what it did, and began
 * each time with the same old songs, so that new ones never had their turn.
 */
export function inLine(songs: readonly FindSong[], read: Read, { taken, gone }: { taken: ReadonlySet<number>; gone: ReadonlySet<string> }): Turn[] {
  const last = new Map<string, string>();
  const scanned = (songVideoId: string, at: string) => {
    if (at >= (last.get(songVideoId) ?? '')) last.set(songVideoId, at);
  };
  for (const { danceVideoId, learnedAt } of read.learned) for (const link of read.links[danceVideoId] ?? []) scanned(link.songVideoId, learnedAt);
  for (const { songVideoId, triedAt } of read.attempts) scanned(songVideoId, triedAt);
  const half = new Set(songs.filter((song) => song.finds.some((find) => halfRead(find.danceVideoId))).map((song) => song.songVideoId));
  const given = new Set(songs.filter((song) => givenLeft(song)).map((song) => song.songVideoId));
  const waiting = waitingItems(read.work, taken);
  const own = new Set(waiting.map((item) => item.songVideoId));
  const turns = [
    ...waiting.map((item) => ({ id: item.id, songVideoId: item.songVideoId, name: item.name || item.songVideoId || item.sourceVideoId, asked: (item.priority < 3 && !item.searched) || item.asked === true || given.has(item.songVideoId) })),
    ...leftToDo(songs, read)
      .filter((id) => !gone.has(id) && !own.has(id))
      .map((id) => ({ id: null, songVideoId: id, name: songs.find((song) => song.songVideoId === id)?.title || id, asked: given.has(id) })),
  ];
  const rank = (turn: (typeof turns)[number]) => (turn.asked ? 0 : half.has(turn.songVideoId) ? 1 : last.has(turn.songVideoId) ? 3 : 2);
  const before = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return turns.sort((a, b) => rank(a) - rank(b) || (rank(a) === 3 ? before(last.get(a.songVideoId)!, last.get(b.songVideoId)!) : 0)).map(({ id, songVideoId, name }) => ({ id, songVideoId, name }));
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
