'use client';

import { create } from 'zustand';
import {
  applyQueueCommand,
  createQueueState,
  sanitizeQueueState,
  type AdvanceReason,
  type QueueCommand,
  type QueueMember,
  type QueueResult,
  type QueueState,
  type QueueVideo,
} from '@gk/queue';
import { readJson, writeJson } from '@gk/user-prefs';
import { browserStore, usePrefs } from './prefs';

/**
 * The karaoke session of this browser (singing without a room): the reservation queue of
 * `@gk/queue`, kept in localStorage so a reload continues where it was (work order §6).
 * Rooms (M07/M08) use the same commands with the server as the authority.
 */
export const SESSION_KEY = 'gk.session.v1';
export const POSITION_KEY = 'gk.session.pos.v1';
/** A stored session older than this starts empty: an evening of karaoke, not last week's leftovers. */
export const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function readSession(now: number): QueueState {
  const raw = readJson(browserStore(), SESSION_KEY);
  if (!isRecord(raw) || raw.v !== 1) return createQueueState();
  const queue = sanitizeQueueState(raw.queue);
  const savedAt = typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) ? raw.savedAt : 0;
  // Too old: keep the user's queue settings, drop the songs.
  if (now - savedAt > SESSION_MAX_AGE_MS) return createQueueState(queue.settings);
  return queue;
}

function writeSession(queue: QueueState, now: number): void {
  writeJson(browserStore(), SESSION_KEY, { v: 1, savedAt: now, queue });
}

interface SessionState {
  queue: QueueState;
  /** False until the saved session was read (the first render matches the server: an empty queue). */
  hydrated: boolean;
  hydrate: () => void;
  /** Apply one queue command; accepted changes are saved. Rejected commands change nothing. */
  dispatch: (command: QueueCommand) => QueueResult;
}

export const useSession = create<SessionState>((set, get) => ({
  queue: createQueueState(),
  hydrated: false,
  hydrate: () => set({ queue: readSession(Date.now()), hydrated: true }),
  dispatch: (command) => {
    // Never overwrite a saved session with a command applied to the empty start state.
    if (!get().hydrated) get().hydrate();
    const before = get().queue;
    const result = applyQueueCommand(before, command);
    if (result.ok && result.state !== before) {
      set({ queue: result.state });
      writeSession(result.state, Date.now());
    }
    return result;
  },
}));

/** Who reserves songs in this browser. The name is the nickname from the settings (may be empty). */
export function localMember(): QueueMember {
  return { id: 'local', name: usePrefs.getState().prefs.nickname };
}

export type SongLike = Pick<QueueVideo, 'videoId' | 'title' | 'channelTitle' | 'durationSec' | 'kind' | 'songTitle' | 'artist'>;

export function toQueueVideo(song: SongLike): QueueVideo {
  return {
    videoId: song.videoId,
    title: song.title,
    channelTitle: song.channelTitle,
    durationSec: song.durationSec,
    kind: song.kind,
    songTitle: song.songTitle,
    artist: song.artist,
  };
}

export function playNow(song: SongLike): QueueResult {
  return useSession.getState().dispatch({ type: 'playNow', video: toQueueVideo(song), by: localMember(), at: Date.now() });
}

export function reserve(song: SongLike, position: 'end' | 'next' = 'end'): QueueResult {
  return useSession.getState().dispatch({ type: 'add', video: toQueueVideo(song), by: localMember(), at: Date.now(), position });
}

/**
 * Go to the next song. Pass the entry believed to be on screen so that a late "ended" event of a
 * song that was already replaced never skips another one.
 */
export function advance(reason: AdvanceReason, currentEntryId?: string | null): QueueResult {
  return useSession.getState().dispatch({ type: 'advance', reason, ...(currentEntryId !== undefined ? { currentEntryId } : {}) });
}

/** Keep several tabs of this browser on the same queue. Returns a cleanup function. */
export function syncSessionAcrossTabs(): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === SESSION_KEY) useSession.getState().hydrate();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

// ---- playback position (continue the song after a reload) -----------------------------------

/** Remember how far the current song has played. */
export function savePlaybackPosition(entryId: string, seconds: number): void {
  if (!Number.isFinite(seconds) || seconds < 0) return;
  writeJson(browserStore(), POSITION_KEY, { entryId, seconds: Math.floor(seconds) });
}

/**
 * Where to continue the given song, in seconds (0 = from the start). Positions close to the start
 * or the end are ignored, so a reload never lands on the last seconds of a song.
 */
export function readPlaybackPosition(entryId: string, durationSec: number | null): number {
  const raw = readJson(browserStore(), POSITION_KEY);
  if (!isRecord(raw) || raw.entryId !== entryId || typeof raw.seconds !== 'number' || !Number.isFinite(raw.seconds)) return 0;
  const seconds = Math.floor(raw.seconds);
  if (seconds < 5) return 0;
  if (durationSec !== null && seconds > durationSec - 10) return 0;
  return seconds;
}

export function clearPlaybackPosition(): void {
  browserStore().removeItem(POSITION_KEY);
}
