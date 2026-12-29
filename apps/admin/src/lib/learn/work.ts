import { isAlone, isGuess, type FindIntake, type FindSong, type WorkBoard, type WorkItem } from '@gk/dance-board';

export type { WorkBoard, WorkItem } from '@gk/dance-board';

export interface WorkIntake {
  songs: number;
  again: number;
  unknown: number;
  unusable: number;
  channels: string[];
  /** D-158: titles of songs put in that have their dance already. */
  finished?: string[];
}
export interface WorkStep extends FindIntake {
  item: WorkItem | null;
  state: 'ready' | 'held' | 'busy' | 'empty';
  /** D-222: another window is at the song. */
  elsewhere?: true;
}

/** The board's lists. A song whose moves visitors use is done, whatever is still improved. */
export function workLists(board: WorkBoard) {
  const open = board.items.filter((item) => !item.done || item.status === 'doing' || item.status === 'waiting');
  const now = open.find((item) => item.status === 'doing') ?? open.find((item) => item.status === 'waiting') ?? null;
  return {
    now,
    // D-222: with several windows at work, more than one is being done.
    waiting: open.filter((item) => (item.status === 'waiting' || item.status === 'doing') && item !== now),
    held: open.filter((item) => item.status === 'held'),
    motion: open.filter((item) => item.status === 'motion'),
    done: board.items.filter((item) => !open.includes(item)),
  };
}

export type StepId = 'karaoke' | 'dance' | 'mv' | 'scan' | 'done';
/** D-165 — how far the song is: one karaoke video, one dance of one person, one music video, one scan, finished. */
export function workSteps(item: WorkItem, song: FindSong | null): Array<{ id: StepId; done: boolean }> {
  const shown = (song?.finds ?? []).filter((find) => find.verdict === 'use');
  return [
    { id: 'karaoke', done: item.songVideoId !== '' && (song?.playable ?? false) },
    { id: 'dance', done: item.done || shown.some((find) => find.kind === 'dance' && isAlone(find)) || (song?.finds ?? []).some(isGuess) },
    { id: 'mv', done: shown.some((find) => find.kind === 'mv') },
    { id: 'scan', done: item.done || (item.scanned && item.reason !== 'no_moves') },
    { id: 'done', done: item.done },
  ];
}

/** D-222: another window is at this song of the list. */
const isElsewhere = (board: WorkBoard, item: WorkItem): boolean => (board.elsewhere ?? []).includes(item.songVideoId || `#${item.id}`);

/** The next song the operator put on the list, not taken up in this run yet; songs from channels wait until nothing is left to do for these (D-217). */
export const nextWaiting = (board: WorkBoard, taken: ReadonlySet<number>): WorkItem | null => board.items.find((item) => item.status === 'waiting' && !taken.has(item.id) && !isElsewhere(board, item)) ?? null;

/** What 댄스모션검수 is to say when the work on a song opens it there. */
let handover: string | null = null;
export const handOver = (text: string): void => {
  handover = text;
};
export const takeHandover = (): string | null => {
  const text = handover;
  handover = null;
  return text;
};

/**
 * A first list of songs children dance along to, for the operator to change: this year's most used
 * on TikTok in Korea and in dance challenges (December 2026), then favourites of the years before.
 */
export const KIDS_DANCE_DRAFT = `CORTIS - REDRED
최예나 - Catch Catch
ATEEZ - BAD
ILLIT - It's Me
TWS - OVERDRIVE
리센느 - Pretty Girl
리센느 - LOVE ATTACK
HUNTR/X - Golden
Saja Boys - Soda Pop
로제 - APT.
제니 - like JENNIE
Hearts2Hearts - RUDE!
KiiiKiii - 404 (New Era)
IVE - BANG BANG
LE SSERAFIM - BOOMPALA
aespa - Lemonade
Stray Kids - RUN IT
방탄소년단 - SWIM
ILLIT - Magnetic
aespa - Whiplash
aespa - Supernova
IVE - REBEL HEART
IVE - I AM
IVE - LOVE DIVE
NewJeans - Super Shy
NewJeans - Hype Boy
NewJeans - Ditto
LE SSERAFIM - ANTIFRAGILE
LE SSERAFIM - Perfect Night
TWS - 첫 만남은 계획대로 되지 않아
BABYMONSTER - DRIP
KISS OF LIFE - Sticky
(여자)아이들 - 퀸카
ALLDAY PROJECT - FAMOUS
BLACKPINK - 뛰어(JUMP)
지코 - SPOT!
TWICE - Strategy
FIFTY FIFTY - Pookie
Hearts2Hearts - STYLE
방탄소년단 - Dynamite`;
