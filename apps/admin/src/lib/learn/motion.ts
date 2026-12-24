import { PUBLISH_SCORE, learnedOutdated, scoreOf } from '@gk/dance-coach';
import type { DanceFind, FindSong } from './finds';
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
}

/** Nothing is left to do for it: visitors use its moves, by themselves or in another video's. */
export const motionDone = (item: MotionItem): boolean => item.state === 'shown' || item.state === 'merged';

const ORDER: readonly MotionState[] = ['check', 'read', 'failed', 'shown', 'merged'];

export function motionItems(songs: readonly FindSong[], learned: readonly LearnedSummary[], links: Readonly<Record<string, readonly SongLinkView[]>>, attempts: readonly LearnAttempt[]): MotionItem[] {
  const items = songs.flatMap((song) =>
    song.finds
      .filter((find) => find.kind === 'dance' && find.solo === true && find.verdict !== 'drop' && (find.verdict === 'use' || !find.partial))
      .map((find): MotionItem => {
        const summary = learned.find((entry) => entry.danceVideoId === find.danceVideoId) ?? null;
        const attempt = attempts.find((entry) => entry.danceVideoId === find.danceVideoId && entry.status === 'review') ?? null;
        const shown = (links[find.danceVideoId] ?? []).some((link) => link.songVideoId === song.songVideoId && link.timingConfirmed === true);
        const state: MotionState = !summary ? (attempt ? 'failed' : 'read') : summary.mergedInto ? 'merged' : shown ? 'shown' : 'check';
        return { key: `${song.songVideoId}>${find.danceVideoId}`, song, find, state, learned: summary, attempt, score: summary ? (scoreOf(summary.coverage, summary.quality)?.score ?? null) : null };
      }),
  );
  return items.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
}

/** Why the moves cannot be given to visitors yet (null: they can). */
export function motionBlock(item: MotionItem): 'score' | 'timing' | null {
  if (item.score === null || item.score < PUBLISH_SCORE) return 'score';
  return item.find.verdict === 'use' ? null : 'timing';
}

/**
 * D-152 — the one thing to do now:
 *  scan    not scanned yet
 *  rescan  the scan gave nothing good enough
 *  timing  scanned; its start against the song is to be confirmed in 안무영상검수
 *  finish  scanned and timed: a person says whether it is the same dance
 *  renew   in use, but scanned before D-151
 *  none    nothing
 */
export type MotionNext = 'scan' | 'rescan' | 'timing' | 'finish' | 'renew' | 'none';
export function motionNext(item: MotionItem): MotionNext {
  if (item.state === 'read') return 'scan';
  if (item.state === 'failed') return 'rescan';
  if (item.state === 'check') {
    const block = motionBlock(item);
    return block === 'score' ? 'rescan' : block === 'timing' ? 'timing' : 'finish';
  }
  return item.state === 'shown' && learnedOutdated(item.learned?.quality) ? 'renew' : 'none';
}

/** The four steps of a video: which are behind it, and the one it is at (null: all done). */
export function motionSteps(item: MotionItem): { done: readonly [scan: boolean, timing: boolean, same: boolean, all: boolean]; now: number | null } {
  const all = motionDone(item);
  const next = motionNext(item);
  const done = [all || next === 'timing' || next === 'finish', all || item.find.verdict === 'use', all, all] as const;
  const now = done.indexOf(false);
  return { done, now: now < 0 ? null : now };
}

/** Read with too little of the dancer seen to be worth a person's look. */
export const MOTION_MIN_COVERAGE = 0.5;
