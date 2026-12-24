import { PUBLISH_SCORE, scoreOf } from '@gk/dance-coach';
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

/** Read with too little of the dancer seen to be worth a person's look. */
export const MOTION_MIN_COVERAGE = 0.5;
