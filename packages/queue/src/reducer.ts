import { VIDEO_KINDS, clamp, isVideoId, type VideoKind } from '@gk/shared-types';
import { QUEUE_ERRORS, type QueueErrorCode } from './errors';
import type { QueueCommand, QueueEntry, QueueMember, QueueSettings, QueueState, QueueVideo } from './types';

export const QUEUE_LIMITS = {
  /** Hard ceiling for `settings.maxItems`. */
  maxItems: 300,
  defaultMaxItems: 100,
  title: 300,
  channelTitle: 200,
  name: 20,
  memberId: 64,
} as const;

export const DEFAULT_QUEUE_SETTINGS: QueueSettings = Object.freeze({ allowDuplicates: false, maxItems: QUEUE_LIMITS.defaultMaxItems });

export function createQueueState(settings: Partial<QueueSettings> = {}): QueueState {
  return { revision: 0, phase: 'idle', current: null, items: [], settings: sanitizeSettings({ ...DEFAULT_QUEUE_SETTINGS, ...settings }), nextSeq: 1 };
}

export type QueueResult =
  | { ok: true; state: QueueState; /** The entry the command created or started, when there is one. */ entry?: QueueEntry; /** True when the song on screen changed. */ currentChanged: boolean }
  | { ok: false; state: QueueState; error: QueueErrorCode };

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Accept only well-formed video data; returns null when it cannot be queued. */
export function sanitizeQueueVideo(raw: unknown): QueueVideo | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!isVideoId(r.videoId)) return null;
  const duration = typeof r.durationSec === 'number' && Number.isFinite(r.durationSec) && r.durationSec >= 0 ? Math.min(86_400, Math.floor(r.durationSec)) : null;
  return {
    videoId: r.videoId,
    title: text(r.title, QUEUE_LIMITS.title),
    channelTitle: text(r.channelTitle, QUEUE_LIMITS.channelTitle),
    durationSec: duration,
    kind: VIDEO_KINDS.includes(r.kind as VideoKind) ? (r.kind as VideoKind) : 'other',
    songTitle: text(r.songTitle, 200),
    artist: text(r.artist, 200),
  };
}

export function sanitizeQueueMember(raw: unknown): QueueMember {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return { id: text(r.id, QUEUE_LIMITS.memberId) || 'local', name: text(r.name, QUEUE_LIMITS.name) };
}

function sanitizeSettings(raw: unknown): QueueSettings {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    allowDuplicates: typeof r.allowDuplicates === 'boolean' ? r.allowDuplicates : DEFAULT_QUEUE_SETTINGS.allowDuplicates,
    maxItems: typeof r.maxItems === 'number' && Number.isFinite(r.maxItems) ? clamp(Math.floor(r.maxItems), 1, QUEUE_LIMITS.maxItems) : DEFAULT_QUEUE_SETTINGS.maxItems,
  };
}

function sanitizeEntry(raw: unknown): QueueEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const video = sanitizeQueueVideo(r.video);
  if (!video || typeof r.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(r.id)) return null;
  return { id: r.id, video, addedBy: sanitizeQueueMember(r.addedBy), addedAt: typeof r.addedAt === 'number' && Number.isFinite(r.addedAt) ? r.addedAt : 0 };
}

/**
 * Rebuild a queue from stored JSON (browser storage or the database). Anything malformed is
 * dropped instead of breaking the app; an unreadable value yields an empty queue.
 */
export function sanitizeQueueState(raw: unknown): QueueState {
  const base = createQueueState();
  if (typeof raw !== 'object' || raw === null) return base;
  const r = raw as Record<string, unknown>;
  const settings = sanitizeSettings(r.settings);
  const seen = new Set<string>();
  const unique = (entry: QueueEntry | null): entry is QueueEntry => {
    if (!entry || seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  };
  const currentEntry = sanitizeEntry(r.current);
  const current = unique(currentEntry) ? currentEntry : null;
  const items = (Array.isArray(r.items) ? r.items : []).map(sanitizeEntry).filter(unique).slice(0, settings.maxItems);
  const highest = [...seen].reduce((max, id) => Math.max(max, Number(/^q(\d+)$/.exec(id)?.[1] ?? 0)), 0);
  const nextSeq = typeof r.nextSeq === 'number' && Number.isFinite(r.nextSeq) ? Math.max(Math.floor(r.nextSeq), highest + 1) : highest + 1;
  // A stored queue with waiting songs but nothing on screen resumes with the first one.
  const resumed = current ?? items.shift() ?? null;
  return {
    revision: typeof r.revision === 'number' && Number.isFinite(r.revision) && r.revision >= 0 ? Math.floor(r.revision) : 0,
    phase: resumed ? 'playing' : r.phase === 'finished' ? 'finished' : 'idle',
    current: resumed,
    items,
    settings,
    nextSeq,
  };
}

const fail = (state: QueueState, error: QueueErrorCode): QueueResult => ({ ok: false, state, error });

function done(state: QueueState, patch: Partial<QueueState>, extra: { entry?: QueueEntry; currentChanged?: boolean } = {}): QueueResult {
  return { ok: true, state: { ...state, ...patch, revision: state.revision + 1 }, entry: extra.entry, currentChanged: extra.currentChanged ?? false };
}

const isQueued = (state: QueueState, videoId: string): boolean => state.current?.video.videoId === videoId || state.items.some((item) => item.video.videoId === videoId);

/**
 * The reservation queue as a pure function (work order §6). The same code runs in the browser
 * when singing alone and on the server for rooms, where it is the single authority on order.
 * It never throws and never mutates its input: a rejected command returns the state unchanged.
 */
/**
 * The song that was on screen when another one was started: it goes back to the front of the
 * list (a mistaken "play now" loses nothing). Not when nothing was playing, when it is the very
 * song now started, when the list is full, or when the same video already waits and duplicates are off.
 */
function keepInterrupted(state: QueueState, items: QueueEntry[], startedVideoId: string): QueueEntry[] {
  const current = state.current;
  if (!current || state.phase === 'finished' || current.video.videoId === startedVideoId) return items;
  if (items.length >= state.settings.maxItems) return items;
  if (!state.settings.allowDuplicates && items.some((item) => item.video.videoId === current.video.videoId)) return items;
  return [current, ...items];
}

export function applyQueueCommand(state: QueueState, command: QueueCommand): QueueResult {
  switch (command.type) {
    case 'add': {
      const video = sanitizeQueueVideo(command.video);
      if (!video) return fail(state, QUEUE_ERRORS.QUEUE_INVALID_VIDEO);
      if (!state.settings.allowDuplicates && isQueued(state, video.videoId)) return fail(state, QUEUE_ERRORS.QUEUE_DUPLICATE);
      const entry: QueueEntry = { id: `q${state.nextSeq}`, video, addedBy: sanitizeQueueMember(command.by), addedAt: command.at };
      // Nothing on screen: the reservation starts right away.
      if (!state.current && state.items.length === 0) return done(state, { current: entry, phase: 'playing', nextSeq: state.nextSeq + 1 }, { entry, currentChanged: true });
      if (state.items.length >= state.settings.maxItems) return fail(state, QUEUE_ERRORS.QUEUE_FULL);
      const items = command.position === 'next' ? [entry, ...state.items] : [...state.items, entry];
      return done(state, { items, nextSeq: state.nextSeq + 1 }, { entry });
    }

    case 'playNow': {
      const video = sanitizeQueueVideo(command.video);
      if (!video) return fail(state, QUEUE_ERRORS.QUEUE_INVALID_VIDEO);
      const entry: QueueEntry = { id: `q${state.nextSeq}`, video, addedBy: sanitizeQueueMember(command.by), addedAt: command.at };
      // If the same video was waiting, it is played now instead of twice.
      const items = state.settings.allowDuplicates ? state.items : state.items.filter((item) => item.video.videoId !== video.videoId);
      const kept = command.replace ? items : keepInterrupted(state, items, video.videoId);
      return done(state, { current: entry, items: kept, phase: 'playing', nextSeq: state.nextSeq + 1 }, { entry, currentChanged: true });
    }

    case 'remove': {
      if (!state.items.some((item) => item.id === command.entryId)) return fail(state, QUEUE_ERRORS.QUEUE_ITEM_NOT_FOUND);
      return done(state, { items: state.items.filter((item) => item.id !== command.entryId) });
    }

    case 'move':
    case 'playNext': {
      const from = state.items.findIndex((item) => item.id === command.entryId);
      if (from < 0) return fail(state, QUEUE_ERRORS.QUEUE_ITEM_NOT_FOUND);
      const to = command.type === 'playNext' ? 0 : command.toIndex;
      if (!Number.isInteger(to) || to < 0 || to >= state.items.length) return fail(state, QUEUE_ERRORS.QUEUE_INVALID_MOVE);
      if (to === from) return { ok: true, state, currentChanged: false };
      const items = [...state.items];
      const [entry] = items.splice(from, 1);
      items.splice(to, 0, entry!);
      return done(state, { items }, { entry });
    }

    case 'jump': {
      const entry = state.items.find((item) => item.id === command.entryId);
      if (!entry) return fail(state, QUEUE_ERRORS.QUEUE_ITEM_NOT_FOUND);
      const items = keepInterrupted(state, state.items.filter((item) => item.id !== entry.id), entry.video.videoId);
      return done(state, { current: entry, items, phase: 'playing' }, { entry, currentChanged: true });
    }

    case 'advance': {
      if (command.currentEntryId !== undefined && command.currentEntryId !== (state.current?.id ?? null)) return fail(state, QUEUE_ERRORS.QUEUE_STALE);
      const [next, ...rest] = state.items;
      if (next) return done(state, { current: next, items: rest, phase: 'playing' }, { entry: next, currentChanged: true });
      if (!state.current) return { ok: true, state, currentChanged: false };
      return done(state, { current: null, phase: 'finished' }, { currentChanged: true });
    }

    case 'clear': {
      if (state.items.length === 0) return { ok: true, state, currentChanged: false };
      return done(state, { items: [] });
    }

    case 'updateSettings': {
      const settings = sanitizeSettings({ ...state.settings, ...command.settings });
      if (settings.allowDuplicates === state.settings.allowDuplicates && settings.maxItems === state.settings.maxItems) return { ok: true, state, currentChanged: false };
      return done(state, { settings });
    }

    case 'describe': {
      const title = text(command.title, QUEUE_LIMITS.title);
      if (!isVideoId(command.videoId) || !title) return fail(state, QUEUE_ERRORS.QUEUE_INVALID_VIDEO);
      let changed = false;
      const describe = (entry: QueueEntry): QueueEntry => {
        // Only fills gaps: a title that is already known is never overwritten.
        if (entry.video.videoId !== command.videoId || entry.video.title) return entry;
        changed = true;
        return {
          ...entry,
          video: {
            ...entry.video,
            title,
            channelTitle: entry.video.channelTitle || text(command.channelTitle, QUEUE_LIMITS.channelTitle),
            durationSec: entry.video.durationSec ?? (typeof command.durationSec === 'number' && command.durationSec > 0 ? Math.floor(command.durationSec) : null),
          },
        };
      };
      const current = state.current ? describe(state.current) : null;
      const items = state.items.map(describe);
      return changed ? done(state, { current, items }) : { ok: true, state, currentChanged: false };
    }
  }
}

export interface QueueStats {
  waiting: number;
  /** Sum of the known lengths of waiting songs, in seconds. */
  totalDurationSec: number;
  /** How many waiting songs have no known length (the total is then a lower bound). */
  unknownDurations: number;
}

export function queueStats(state: Pick<QueueState, 'items'>): QueueStats {
  let totalDurationSec = 0;
  let unknownDurations = 0;
  for (const item of state.items) {
    if (item.video.durationSec == null) unknownDurations += 1;
    else totalDurationSec += item.video.durationSec;
  }
  return { waiting: state.items.length, totalDurationSec, unknownDurations };
}
