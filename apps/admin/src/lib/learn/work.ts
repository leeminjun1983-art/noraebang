import { AUTO_PLAN, isUnfit, type FindIntake, type FindSong } from './finds';

/** Same shapes as the server's song work service (apps/server/src/services/song-work.ts), D-144. */
export interface WorkItem {
  id: number;
  songVideoId: string;
  name: string;
  sourceVideoId: string;
  priority: 1 | 2 | 3;
  status: 'waiting' | 'doing' | 'motion' | 'held';
  reason: '' | 'pick_song' | 'no_karaoke' | 'no_dance' | 'no_solo' | 'check' | 'timing' | 'operator';
  searched: boolean;
  done: boolean;
}
export interface WorkBoard {
  items: WorkItem[];
  later: Array<{ songVideoId: string; title: string; videos: number }>;
}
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
}

/** Everything the program can do is done: a person hears whether it fits and presses O. */
export const needsPress = (item: WorkItem): boolean => item.status === 'held' && (item.reason === 'check' || item.reason === 'timing');

/** The board's lists. A song whose moves visitors use is done, whatever is still improved. */
export function workLists(board: WorkBoard) {
  const open = board.items.filter((item) => !item.done || item.status === 'doing' || item.status === 'waiting');
  const now = open.find((item) => item.status === 'doing') ?? open.find((item) => item.status === 'waiting') ?? null;
  return {
    now,
    waiting: open.filter((item) => item.status === 'waiting' && item !== now),
    press: open.filter(needsPress),
    held: open.filter((item) => item.status === 'held' && !needsPress(item)),
    motion: open.filter((item) => item.status === 'motion'),
    done: board.items.filter((item) => !open.includes(item)),
  };
}

export type StepId = 'karaoke' | 'videos' | 'timing' | 'solo' | 'motion';
/** How far the song is: its five steps, with a count where one tells something. */
export function workSteps(item: WorkItem, song: FindSong | null): Array<{ id: StepId; done: boolean; count: number }> {
  const finds = (song?.finds ?? []).filter((find) => find.verdict !== 'drop' && !isUnfit(find));
  const timed = finds.filter((find) => find.verdict === 'use');
  const solo = timed.filter((find) => find.kind === 'dance' && find.solo === true).length;
  return [
    { id: 'karaoke', done: item.songVideoId !== '' && (song?.playable ?? false), count: 0 },
    { id: 'videos', done: item.searched && finds.length > 0, count: finds.length },
    { id: 'timing', done: timed.length > 0, count: timed.length },
    { id: 'solo', done: solo > 0, count: Math.min(solo, AUTO_PLAN.solo) },
    { id: 'motion', done: item.done, count: 0 },
  ];
}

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
