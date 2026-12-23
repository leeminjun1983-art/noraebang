import type { FindLook, FindReason, FindVerdict, ScanChecks } from '@gk/dance-coach';

/** Same shapes as the server's dance finds service (apps/server/src/services/dance-finds.ts), D-138. */
export interface DanceFind {
  danceVideoId: string;
  /** D-139: a dance, or the song's music video. */
  kind: 'dance' | 'mv';
  title: string;
  channelTitle: string;
  durationSec: number | null;
  fit: 'fits' | 'short' | 'long' | 'unknown';
  mirrored: boolean;
  group: boolean;
  offsetSec: number;
  sound: '' | 'sure' | 'guess' | 'drift' | 'none';
  verdict: FindVerdict;
  /** D-139: confirmed by the program. */
  byProgram: boolean;
  reasons: FindReason[];
  /** D-139: true — sent to the dance motion review (one person dances). */
  solo: boolean | null;
  look: FindLook | null;
  checks: ScanChecks | null;
}
export interface FindSong {
  songVideoId: string;
  title: string;
  durationSec: number | null;
  finds: DanceFind[];
}
export interface FindIntake {
  added: number;
  known: number;
  unfit: number;
  unplayable: number;
}
export interface FindAutoStep extends FindIntake {
  songVideoId: string;
  state: 'more' | 'done' | 'busy';
}

/** Too short (a short, the first verse) or too long to be played beside the song, and not chosen all the same. */
export const isUnfit = (find: DanceFind): boolean => find.verdict !== 'use' && (find.fit === 'short' || find.fit === 'long');
/** Waiting for the operator. */
export const isOpen = (find: DanceFind): boolean => find.verdict === '' && !isUnfit(find);
/** Most promising first: shown to visitors, sound matched, waiting, left out. */
const rank = (find: DanceFind): number => (find.verdict === 'use' ? 0 : find.verdict === 'drop' ? 4 : find.sound === 'sure' ? 1 : find.sound === 'none' || find.sound === 'drift' ? 3 : 2);
export const inOrder = (finds: readonly DanceFind[]): DanceFind[] => finds.filter((find) => !isUnfit(find)).sort((a, b) => rank(a) - rank(b));

/** The next video of the song to decide on; null when none is left. */
export const nextOpen = (finds: readonly DanceFind[], after: string): string | null => inOrder(finds).find((find) => isOpen(find) && find.danceVideoId !== after)?.danceVideoId ?? null;

/** "3:28" */
export const minutes = (seconds: number | null): string => (seconds === null ? '-' : `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`);
