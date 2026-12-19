'use client';

import { create } from 'zustand';
import {
  applyQueueCommand,
  createQueueState,
  sanitizeQueueState,
  type AdvanceReason,
  type QueueCommand,
  type QueueEntry,
  type QueueMember,
  type QueueResult,
  type QueueState,
  type QueueVideo,
} from '@gk/queue';
import { readJson, writeJson } from '@gk/user-prefs';
import { browserStore, usePrefs } from './prefs';
import { OPENED_TAB_KEY } from '@/shell/boot-script';

/**
 * The karaoke session of this page: the reservation queue of `@gk/queue`.
 *
 *  - Singing alone ("solo"): the queue lives in this browser and is kept in localStorage, so a
 *    reload continues where it was (work order §6).
 *  - In a room (M07 / M08): the queue is a copy of the server's. Commands are sent to the server,
 *    which decides the order for everyone; nothing is stored here and nothing is applied before
 *    the server said so.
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

/** Why a command was not even sent to the room. */
export const SESSION_ERRORS = {
  /** Not connected to the room right now. */
  ROOM_OFFLINE: 'ROOM_OFFLINE',
  /** The host has not allowed this to guests. */
  ROOM_FORBIDDEN: 'ROOM_FORBIDDEN',
} as const;
export type SessionErrorCode = (typeof SESSION_ERRORS)[keyof typeof SESSION_ERRORS];

/**
 * Result of a command. In a room an accepted result is what the server is expected to answer
 * (worked out on the copy of the queue); the queue on screen changes when the server's state
 * arrives, and `confirmed` says whether the server did accept the command.
 */
export type SessionResult = (QueueResult & { confirmed?: Promise<boolean> }) | { ok: false; state: QueueState; error: SessionErrorCode };

/**
 * Run `then` once a command has really gone through: at once when singing alone, after the
 * server's answer in a room (two people can ask for the same thing in the same moment, and only
 * one of them gets it).
 */
export function whenDone(result: SessionResult, then: () => void): void {
  if (!result.ok) return;
  if (!result.confirmed) then();
  else
    void result.confirmed.then((accepted) => {
      if (accepted) then();
    });
}

/** The room this page is in, as far as the queue needs to know it. Provided by `state/room.ts`. */
export interface RoomBridge {
  /** This browser's member of the room. */
  member(): QueueMember | null;
  /** Why this command cannot be sent now, or null when it can. */
  refusal(command: QueueCommand): SessionErrorCode | null;
  /** Send the command to the room; resolves with whether the server accepted it. */
  send(command: QueueCommand): Promise<boolean>;
}

let roomBridge: RoomBridge | null = null;

export function setRoomBridge(bridge: RoomBridge | null): void {
  roomBridge = bridge;
}

interface SessionState {
  queue: QueueState;
  /** `room`: the queue mirrors a room; this browser's own saved queue is neither read nor written. */
  mode: 'solo' | 'room';
  /** False until the saved session was read (the first render matches the server: an empty queue). */
  hydrated: boolean;
  /**
   * Read the queue saved in this browser. Does nothing in a room. `openedFresh`: the app was just
   * opened (not reloaded): the saved song waits on the home view instead of coming back in the
   * player (`parked`, D-097). Nothing saved changes.
   */
  hydrate: (options?: { openedFresh?: boolean }) => void;
  /**
   * The entry id of the saved song that is not put in the player until the visitor starts it (this
   * page only, D-097). It no longer applies once another song is current (`playingEntry`).
   */
  parked: string | null;
  /** Start the parked song: the player shows it (and plays it, the tap being the visitor's). */
  unpark: () => void;
  /** Apply one queue command; accepted changes are saved. Rejected commands change nothing. */
  dispatch: (command: QueueCommand) => SessionResult;
  /**
   * Switch to room mode. `keep`: leave the songs on screen until the server's state arrives (the
   * browser that opens a room brings its songs along, and the song on screen keeps playing).
   */
  enterRoom: (options?: { keep?: boolean }) => void;
  /** Room mode: the server's queue. */
  mirrorRoom: (queue: QueueState) => void;
  /**
   * Back to singing alone. With a queue, these songs become this browser's own queue (the room is
   * over and its songs stay on this screen); without, the saved queue is read again.
   */
  leaveRoom: (queue: QueueState | null) => void;
}

export const useSession = create<SessionState>((set, get) => ({
  queue: createQueueState(),
  mode: 'solo',
  hydrated: false,
  parked: null,
  hydrate: (options = {}) => {
    if (get().mode === 'room') return;
    const queue = readSession(Date.now());
    // Opened afresh: the saved song is parked. Read again later (another tab changed the queue): it
    // stays parked only while it is still the current song.
    const parked = options.openedFresh && queue.current ? queue.current.id : get().parked === queue.current?.id ? get().parked : null;
    set({ queue, hydrated: true, parked });
  },
  unpark: () => set({ parked: null }),
  dispatch: (command) => {
    if (get().mode === 'room') {
      const before = get().queue;
      const refusal = roomBridge ? roomBridge.refusal(command) : SESSION_ERRORS.ROOM_OFFLINE;
      if (refusal) return { ok: false, state: before, error: refusal };
      const expected = applyQueueCommand(before, command);
      if (!expected.ok || !roomBridge) return expected;
      return { ...expected, confirmed: roomBridge.send(command) };
    }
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
  enterRoom: (options = {}) => {
    const { mode, queue } = get();
    // The songs moved into the room; this browser's own saved queue keeps only its settings.
    if (mode === 'solo' && options.keep) writeSession(createQueueState(queue.settings), Date.now());
    set({ mode: 'room', hydrated: true, parked: null, queue: options.keep ? queue : createQueueState() });
  },
  mirrorRoom: (queue) => {
    if (get().mode === 'room') set({ queue });
  },
  leaveRoom: (queue) => {
    if (queue) {
      // The members of the room are gone; the songs belong to this browser again.
      const own = usePrefs.getState().prefs.nickname;
      const mine = { id: 'local', name: own };
      const adopt = (entry: QueueEntry): QueueEntry => ({ ...entry, addedBy: mine });
      const kept: QueueState = { ...queue, current: queue.current ? adopt(queue.current) : null, items: queue.items.map(adopt) };
      writeSession(kept, Date.now());
      set({ mode: 'solo', hydrated: true, parked: null, queue: kept });
      return;
    }
    set({ mode: 'solo', hydrated: true, parked: null, queue: readSession(Date.now()) });
  },
}));

/**
 * Who reserves songs from this page: the member of the room, or — singing alone — "local" with
 * the nickname from the settings (may be empty).
 */
export function localMember(): QueueMember {
  if (useSession.getState().mode === 'room') {
    const member = roomBridge?.member();
    if (member) return member;
  }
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

/** `replace`: the song on screen is dropped instead of going back to the front of the list. */
export function playNow(song: SongLike, options: { replace?: boolean } = {}): SessionResult {
  return useSession.getState().dispatch({ type: 'playNow', video: toQueueVideo(song), by: localMember(), at: Date.now(), ...(options.replace ? { replace: true } : {}) });
}

/** How long an undo waits for the room to send back the restored song before leaving it at the end. */
const RESTORE_WAIT_MS = 5000;

/**
 * Undo a removed reservation: reserve the same video again and move it back to where it was —
 * right after the song that was before it, wherever that song is now. Singing alone the song
 * keeps who reserved it; in a room the server records this member as the one who reserved it.
 * In a room the move needs the right to reorder; without it the song stays at the end.
 * The result is the one of reserving again (refused: the caller says why).
 */
export function restoreRemoved(entry: QueueEntry, index: number): SessionResult {
  const session = useSession.getState();
  const items = session.queue.items;
  // The song that was before it when it was removed (null: it was first). Taken now, before anything else moves.
  const anchor = index > 0 ? (items[index - 1]?.id ?? null) : null;
  const before = new Set(items.map((item) => item.id));
  const room = session.mode === 'room';
  const result = session.dispatch({ type: 'add', video: entry.video, by: room ? localMember() : entry.addedBy, at: Date.now(), position: 'end' });
  if (!result.ok) return result;
  const predicted = result.state.items.find((item) => !before.has(item.id) && item.video.videoId === entry.video.videoId)?.id ?? null;

  let placed = false;
  const place = (): boolean => {
    if (placed) return true;
    const queue = useSession.getState().queue.items;
    const added = (predicted ? queue.find((item) => item.id === predicted) : undefined) ?? queue.find((item) => !before.has(item.id) && item.video.videoId === entry.video.videoId);
    if (!added) return false;
    const at = anchor === null ? 0 : queue.findIndex((item) => item.id === anchor) + 1;
    const target = Math.min(at > 0 || anchor === null ? at : index, queue.length - 1);
    placed = true;
    if (queue.indexOf(added) === target) return true;
    const move = { type: 'move', entryId: added.id, toIndex: target } as const;
    // A guest without the right to reorder keeps the song at the end, without a refusal message.
    if (useSession.getState().mode === 'room' && roomBridge?.refusal(move)) return true;
    useSession.getState().dispatch(move);
    return true;
  };

  whenDone(result, () => {
    if (place()) return;
    // In a room the new entry arrives with the next state from the server.
    const stop = useSession.subscribe(() => {
      if (place()) done();
    });
    const timer = setTimeout(() => done(), RESTORE_WAIT_MS);
    function done() {
      stop();
      clearTimeout(timer);
    }
  });
  return result;
}

export function reserve(song: SongLike, position: 'end' | 'next' = 'end'): SessionResult {
  return useSession.getState().dispatch({ type: 'add', video: toQueueVideo(song), by: localMember(), at: Date.now(), position });
}

/**
 * Go to the next song. Pass the entry believed to be on screen so that a late "ended" event of a
 * song that was already replaced never skips another one.
 */
export function advance(reason: AdvanceReason, currentEntryId?: string | null): SessionResult {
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
 * The song in the player: the current song, unless it is parked on the home view by a fresh launch
 * (D-097). Panels that follow the playing song (lyrics, dance) use this, not `queue.current`.
 */
export function playingEntry(state: Pick<SessionState, 'queue' | 'parked'>): QueueEntry | null {
  const current = state.queue.current;
  return current && state.parked === current.id ? null : current;
}

/** The song parked on the home view, if any. */
export function parkedEntry(state: Pick<SessionState, 'queue' | 'parked'>): QueueEntry | null {
  const current = state.queue.current;
  return current && state.parked === current.id ? current : null;
}

/** Kept for the life of a browser tab: set once the app has been shown in it. */
const OPENED_KEY = OPENED_TAB_KEY;

/**
 * Is this the first time the app is shown in this browser tab (launched from its icon, opened in a
 * new tab, the address typed)? A reload or a language change keeps the tab, and with it the mark
 * left here, so the song on screen comes back (F-M04-06). Asked once per page.
 */
export function openedFresh(): boolean {
  try {
    if (window.sessionStorage.getItem(OPENED_KEY)) return false;
    window.sessionStorage.setItem(OPENED_KEY, '1');
    return true;
  } catch {
    // No tab storage (blocked): keep the old behaviour, the saved song comes back.
    return false;
  }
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
