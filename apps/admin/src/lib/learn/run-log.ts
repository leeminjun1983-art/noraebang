import { useSyncExternalStore } from 'react';

/** How the work on one song of this run ended. */
export interface RunEnd {
  name: string;
  /** done: visitors have it. held: on hold, or another video is needed. passed: left for later, or an error. */
  end: 'done' | 'held' | 'passed';
  /** The score, or why it did not get there. */
  text: string;
}
/** The song worked on now. */
export interface RunNow {
  name: string;
  /** Its place in the run, and how many songs the run has as far as known. */
  index: number;
  total: number;
  /** The song after it; '' when none is known yet. */
  next: string;
  /** Which reading of the video it is, and what the best one before it scored. */
  pass: number;
  before: number | null;
}
interface RunLog {
  now: RunNow | null;
  ends: readonly RunEnd[];
}

/**
 * D-188 — what became of the songs of this run, for both screens that scan (안무영상검수 and
 * 댄스모션검수): it outlives the change from one to the other, and is gone when the page is loaded anew.
 */
let log: RunLog = { now: null, ends: [] };
const heard = new Set<() => void>();
const set = (change: Partial<RunLog>) => {
  log = { ...log, ...change };
  for (const one of heard) one();
};

export const runLog = {
  /** A new press: what the run before did is not mixed in. */
  begin: () => set({ now: null, ends: [] }),
  song: (now: Pick<RunNow, 'name' | 'next'> & { /** Songs known to come after it. */ after: number }) => set({ now: { name: now.name, next: now.next, index: log.ends.length + 1, total: log.ends.length + 1 + now.after, pass: 1, before: null } }),
  /** A video is read from the start (`pass` 1), or once more. */
  pass: (pass: number, before: number | null) => {
    if (log.now) set({ now: { ...log.now, pass, before } });
  },
  end: (end: RunEnd) => set({ now: null, ends: [...log.ends, end] }),
  /** Stopped: the song worked on has no end. */
  halt: () => set({ now: null }),
  /** D-219: this window took up a new version between two songs: the run goes on. */
  goOn: (ends: readonly RunEnd[]) => set({ now: null, ends: [...ends] }),
  read: () => log,
};
export const useRunLog = (): RunLog =>
  useSyncExternalStore(
    (listener) => {
      heard.add(listener);
      return () => heard.delete(listener);
    },
    runLog.read,
    runLog.read,
  );

/** The shared tab, handed from one screen to the other, so that the work goes on without being asked again. */
let sharing: MediaStream | null = null;
/** Who goes on with it: 안무영상검수, or the factory screen when its power was switched on (D-196). */
export type SharedFor = 'videos' | 'factory';
let sharedFor: SharedFor = 'videos';
/** Heard by the screen that goes on, when it is open already. */
export const SHARING_EVENT = 'gk-admin-sharing';
export const passSharing = (stream: MediaStream, to: SharedFor = 'videos'): void => {
  sharing = stream;
  sharedFor = to;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SHARING_EVENT));
};
/** The power was switched on and nobody took the tab yet. */
export const factoryAsked = (): boolean => sharing !== null && sharedFor === 'factory';
export const takeSharing = (by: SharedFor = 'videos'): MediaStream | null => {
  if (by !== sharedFor) return null;
  const stream = sharing;
  sharing = null;
  return stream?.getVideoTracks()[0]?.readyState === 'live' ? stream : null;
};
