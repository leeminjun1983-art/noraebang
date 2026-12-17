import { describe, expect, it } from 'vitest';
import {
  QUEUE_ERRORS,
  QUEUE_LIMITS,
  applyQueueCommand,
  createQueueState,
  queueStats,
  sanitizeQueueState,
  sanitizeQueueVideo,
  type QueueCommand,
  type QueueState,
  type QueueVideo,
} from './index';

const video = (n: number, extra: Partial<QueueVideo> = {}): QueueVideo => ({
  videoId: `video${String(n).padStart(6, '0')}`,
  title: `Song ${n}`,
  channelTitle: 'Channel',
  durationSec: 180 + n,
  kind: 'karaoke',
  songTitle: `Song ${n}`,
  artist: 'Artist',
  ...extra,
});
const me = { id: 'u1', name: 'Mina' };
const you = { id: 'u2', name: 'Ken' };

/** Apply commands in order; every one must be accepted. */
function run(state: QueueState, ...commands: QueueCommand[]): QueueState {
  let current = state;
  for (const command of commands) {
    const result = applyQueueCommand(current, command);
    if (!result.ok) throw new Error(`${command.type} was rejected: ${result.error}`);
    current = result.state;
  }
  return current;
}
const add = (n: number, by = me, position?: 'end' | 'next'): QueueCommand => ({ type: 'add', video: video(n), by, at: 1000 + n, position });
const titles = (state: QueueState) => state.items.map((item) => item.video.title);

describe('M04 reservations: add and cancel [F-M04-01]', () => {
  it('the first reservation starts playing; later ones wait in order', () => {
    const first = applyQueueCommand(createQueueState(), add(1));
    expect(first.ok && first.currentChanged).toBe(true);
    const state = run(first.state, add(2), add(3, you));
    expect(state.phase).toBe('playing');
    expect(state.current?.video.title).toBe('Song 1');
    expect(titles(state)).toEqual(['Song 2', 'Song 3']);
    expect(state.items[1]?.addedBy).toEqual(you);
    expect(state.items[1]?.addedAt).toBe(1003);
    expect(new Set([state.current!.id, ...state.items.map((i) => i.id)]).size).toBe(3);
  });

  it('cancels a waiting reservation and reports unknown ones', () => {
    const state = run(createQueueState(), add(1), add(2), add(3));
    const removed = applyQueueCommand(state, { type: 'remove', entryId: state.items[0]!.id });
    expect(removed.ok).toBe(true);
    expect(titles(removed.state)).toEqual(['Song 3']);
    const missing = applyQueueCommand(removed.state, { type: 'remove', entryId: 'nope' });
    expect(missing).toMatchObject({ ok: false, error: QUEUE_ERRORS.QUEUE_ITEM_NOT_FOUND });
    // The song on screen is not "cancelled" — it is skipped with advance.
    expect(applyQueueCommand(state, { type: 'remove', entryId: state.current!.id })).toMatchObject({ ok: false, error: QUEUE_ERRORS.QUEUE_ITEM_NOT_FOUND });
  });

  it('"play now" starts the song at once; the song on screen goes back to the front of the list, so a mistaken tap loses nothing', () => {
    const state = run(createQueueState(), add(1), add(2));
    const result = applyQueueCommand(state, { type: 'playNow', video: video(9), by: you, at: 5 });
    expect(result.ok && result.currentChanged).toBe(true);
    expect(result.state.current?.video.title).toBe('Song 9');
    expect(titles(result.state)).toEqual(['Song 1', 'Song 2']);
    // The same entry (who reserved it, when) is kept.
    expect(result.state.items[0]).toEqual(state.current);
    // "Undo": playing it again puts the other one back in front — the list is as before.
    const undone = applyQueueCommand(result.state, { type: 'playNow', video: video(1), by: me, at: 6 });
    expect(undone.state.current?.video.title).toBe('Song 1');
    expect(titles(undone.state)).toEqual(['Song 9', 'Song 2']);
  });

  it('"play now" with replace drops the song on screen (a refused video swapped for another)', () => {
    const state = run(createQueueState(), add(1), add(2));
    const result = applyQueueCommand(state, { type: 'playNow', video: video(9), by: you, at: 5, replace: true });
    expect(result.state.current?.video.title).toBe('Song 9');
    expect(titles(result.state)).toEqual(['Song 2']);
  });

  it('the interrupted song is not put back when the list is full, when it already waits without duplicates, or when the list had finished', () => {
    const full = run(createQueueState({ maxItems: 2 }), add(1), add(2), add(3));
    expect(titles(applyQueueCommand(full, { type: 'playNow', video: video(9), by: you, at: 5 }).state)).toEqual(['Song 2', 'Song 3']);
    const strict = run(createQueueState({ allowDuplicates: false }), add(1), add(2));
    const waiting = { ...strict, items: [...strict.items, { ...strict.current!, id: 'qcopy' }] };
    expect(titles(applyQueueCommand(waiting, { type: 'playNow', video: video(9), by: you, at: 5 }).state)).toEqual(['Song 2', 'Song 1']);
    const finished = applyQueueCommand(run(createQueueState(), add(1)), { type: 'advance', reason: 'ended' }).state;
    expect(finished.phase).toBe('finished');
    expect(titles(applyQueueCommand(finished, { type: 'playNow', video: video(9), by: you, at: 5 }).state)).toEqual([]);
  });

  it('rejects malformed videos without changing anything', () => {
    const state = run(createQueueState(), add(1));
    for (const bad of [{ ...video(2), videoId: 'no' }, { ...video(2), videoId: 'has space!!' }, null]) {
      const result = applyQueueCommand(state, { type: 'add', video: bad as QueueVideo, by: me, at: 1 });
      expect(result).toMatchObject({ ok: false, error: QUEUE_ERRORS.QUEUE_INVALID_VIDEO });
      expect(result.state).toBe(state);
    }
  });

  it('never mutates the state it was given', () => {
    const state = run(createQueueState(), add(1), add(2), add(3));
    const snapshot = JSON.stringify(state);
    applyQueueCommand(state, { type: 'move', entryId: state.items[1]!.id, toIndex: 0 });
    applyQueueCommand(state, { type: 'advance', reason: 'skip' });
    applyQueueCommand(state, { type: 'clear' });
    expect(JSON.stringify(state)).toBe(snapshot);
  });
});

describe('M04 reorder and priority play [F-M04-02]', () => {
  const base = () => run(createQueueState(), add(1), add(2), add(3), add(4));

  it('moves a waiting song to another position', () => {
    const state = base();
    const moved = applyQueueCommand(state, { type: 'move', entryId: state.items[2]!.id, toIndex: 0 });
    expect(moved.ok).toBe(true);
    expect(titles(moved.state)).toEqual(['Song 4', 'Song 2', 'Song 3']);
    const down = applyQueueCommand(moved.state, { type: 'move', entryId: moved.state.items[0]!.id, toIndex: 2 });
    expect(titles(down.state)).toEqual(['Song 2', 'Song 3', 'Song 4']);
  });

  it('rejects positions outside the list', () => {
    const state = base();
    for (const toIndex of [-1, 3, 1.5, Number.NaN]) {
      expect(applyQueueCommand(state, { type: 'move', entryId: state.items[0]!.id, toIndex })).toMatchObject({ ok: false, error: QUEUE_ERRORS.QUEUE_INVALID_MOVE });
    }
  });

  it('"play next" puts a waiting song at the front; reserving with position "next" does the same', () => {
    const state = base();
    const next = applyQueueCommand(state, { type: 'playNext', entryId: state.items[2]!.id });
    expect(titles(next.state)).toEqual(['Song 4', 'Song 2', 'Song 3']);
    const reserved = applyQueueCommand(state, add(7, me, 'next'));
    expect(titles(reserved.state)).toEqual(['Song 7', 'Song 2', 'Song 3', 'Song 4']);
  });

  it('jumping to a waiting song plays it now and removes it from the list', () => {
    const state = base();
    const jumped = applyQueueCommand(state, { type: 'jump', entryId: state.items[1]!.id });
    expect(jumped.ok && jumped.currentChanged).toBe(true);
    expect(jumped.state.current?.video.title).toBe('Song 3');
    // The song that was on screen waits first again.
    expect(titles(jumped.state)).toEqual(['Song 1', 'Song 2', 'Song 4']);
  });
});

describe('M04 clear all [F-M04-03]', () => {
  it('removes every waiting song but keeps the song on screen', () => {
    const state = run(createQueueState(), add(1), add(2), add(3));
    const cleared = applyQueueCommand(state, { type: 'clear' });
    expect(cleared.state.items).toEqual([]);
    expect(cleared.state.current?.video.title).toBe('Song 1');
    expect(cleared.state.phase).toBe('playing');
  });
});

describe('M04 queue details [F-M04-04]', () => {
  it('keeps title, artist, reserver, length and video id for every entry and totals the waiting time', () => {
    const state = run(createQueueState(), add(1), add(2, you), { type: 'add', video: video(3, { durationSec: null }), by: me, at: 3 });
    expect(state.items[0]).toMatchObject({ video: { videoId: 'video000002', title: 'Song 2', artist: 'Artist', durationSec: 182 }, addedBy: { name: 'Ken' } });
    expect(queueStats(state)).toEqual({ waiting: 2, totalDurationSec: 182, unknownDurations: 1 });
  });
});

describe('M04 duplicate policy [F-M04-05]', () => {
  it('by default the same video cannot be reserved while it is playing or waiting', () => {
    const state = run(createQueueState(), add(1), add(2));
    expect(applyQueueCommand(state, add(1))).toMatchObject({ ok: false, error: QUEUE_ERRORS.QUEUE_DUPLICATE });
    expect(applyQueueCommand(state, add(2, you))).toMatchObject({ ok: false, error: QUEUE_ERRORS.QUEUE_DUPLICATE });
  });

  it('when the setting allows duplicates the same video can be reserved again', () => {
    const state = run(createQueueState({ allowDuplicates: true }), add(1), add(1), add(1, you));
    expect(titles(state)).toEqual(['Song 1', 'Song 1']);
    const strict = applyQueueCommand(state, { type: 'updateSettings', settings: { allowDuplicates: false } });
    expect(applyQueueCommand(strict.state, add(1))).toMatchObject({ ok: false, error: QUEUE_ERRORS.QUEUE_DUPLICATE });
  });

  it('"play now" of a waiting song plays it instead of keeping two copies', () => {
    const state = run(createQueueState(), add(1), add(2), add(3));
    const result = applyQueueCommand(state, { type: 'playNow', video: video(3), by: me, at: 9 });
    expect(result.state.current?.video.title).toBe('Song 3');
    expect(titles(result.state)).toEqual(['Song 1', 'Song 2']);
  });

  it('the waiting list has an upper bound', () => {
    let state = createQueueState({ maxItems: 3 });
    state = run(state, add(1), add(2), add(3), add(4));
    expect(applyQueueCommand(state, add(5))).toMatchObject({ ok: false, error: QUEUE_ERRORS.QUEUE_FULL });
    expect(createQueueState({ maxItems: 99999 }).settings.maxItems).toBe(QUEUE_LIMITS.maxItems);
  });
});

describe('M04 restore after a reload [F-M04-06]', () => {
  it('a stored queue comes back exactly as it was', () => {
    const state = run(createQueueState({ allowDuplicates: true }), add(1), add(2), add(3, you));
    const restored = sanitizeQueueState(JSON.parse(JSON.stringify(state)));
    expect(restored).toEqual(state);
    // New reservations keep getting unique ids after a restore.
    const next = applyQueueCommand(restored, add(4));
    expect(next.ok && next.entry && !state.items.some((item) => item.id === next.entry!.id) && next.entry.id !== state.current!.id).toBe(true);
  });

  it('damaged stored data never breaks the queue', () => {
    expect(sanitizeQueueState(undefined)).toEqual(createQueueState());
    expect(sanitizeQueueState('garbage')).toEqual(createQueueState());
    expect(sanitizeQueueState({ items: 'nope', current: 5, settings: { maxItems: -4 } })).toMatchObject({ items: [], current: null, phase: 'idle', settings: { maxItems: 1 } });
    const partial = sanitizeQueueState({
      current: { id: 'q1', video: { videoId: '<script>' }, addedBy: {}, addedAt: 1 },
      items: [
        { id: 'q2', video: video(2), addedBy: { id: 'u1', name: 'A'.repeat(99) }, addedAt: 2 },
        { id: 'q2', video: video(3), addedBy: me, addedAt: 3 },
        { id: 'bad id!', video: video(4), addedBy: me, addedAt: 4 },
        null,
      ],
      nextSeq: 1,
    });
    // The broken "current" is dropped, so the first valid waiting song resumes.
    expect(partial.current?.video.title).toBe('Song 2');
    expect(partial.current?.addedBy.name).toHaveLength(QUEUE_LIMITS.name);
    expect(partial.items).toEqual([]);
    expect(partial.phase).toBe('playing');
    expect(partial.nextSeq).toBe(3);
  });

  it('cleans video data on the way in', () => {
    expect(sanitizeQueueVideo({ videoId: 'abcdefghijk', title: '  a \n b  ', durationSec: -5, kind: 'weird' })).toEqual({
      videoId: 'abcdefghijk', title: 'a b', channelTitle: '', durationSec: null, kind: 'other', songTitle: '', artist: '',
    });
  });
});

describe('M04 next song and the end of the queue [F-M04-09][F-M04-07][F-M03-02]', () => {
  it('advancing plays the next waiting song, then finishes when nothing is left', () => {
    let state = run(createQueueState(), add(1), add(2));
    const next = applyQueueCommand(state, { type: 'advance', reason: 'ended', currentEntryId: state.current!.id });
    expect(next.ok && next.currentChanged).toBe(true);
    expect(next.state.current?.video.title).toBe('Song 2');
    state = next.state;
    const end = applyQueueCommand(state, { type: 'advance', reason: 'skip', currentEntryId: state.current!.id });
    expect(end.state).toMatchObject({ current: null, items: [], phase: 'finished' });
    // Reserving after the end starts playing again.
    const again = applyQueueCommand(end.state, add(3));
    expect(again.state).toMatchObject({ phase: 'playing', current: { video: { title: 'Song 3' } } });
  });

  it('a second "ended" report for the same song does not skip the next one', () => {
    const state = run(createQueueState(), add(1), add(2), add(3));
    const endedId = state.current!.id;
    const once = applyQueueCommand(state, { type: 'advance', reason: 'ended', currentEntryId: endedId });
    const twice = applyQueueCommand(once.state, { type: 'advance', reason: 'ended', currentEntryId: endedId });
    expect(twice).toMatchObject({ ok: false, error: QUEUE_ERRORS.QUEUE_STALE });
    expect(twice.state.current?.video.title).toBe('Song 2');
  });

  it('advancing an empty, idle queue changes nothing', () => {
    const state = createQueueState();
    const result = applyQueueCommand(state, { type: 'advance', reason: 'skip' });
    expect(result.ok).toBe(true);
    expect(result.state).toBe(state);
  });
});

describe('M04 titles learned later [F-M02-08]', () => {
  it('fills in the title of a link added without metadata, and never overwrites a known title', () => {
    const untitled = video(1, { title: '', channelTitle: '', durationSec: null });
    const state = run(createQueueState(), { type: 'add', video: untitled, by: me, at: 1 }, add(2));
    const described = applyQueueCommand(state, { type: 'describe', videoId: untitled.videoId, title: 'Real title', channelTitle: 'Real channel', durationSec: 201.7 });
    expect(described.state.current?.video).toMatchObject({ title: 'Real title', channelTitle: 'Real channel', durationSec: 201 });
    const again = applyQueueCommand(described.state, { type: 'describe', videoId: untitled.videoId, title: 'Other' });
    expect(again.state).toBe(described.state);
  });
});

describe('M04 revisions', () => {
  it('every accepted change increases the revision by one; rejected or empty commands do not', () => {
    const state = run(createQueueState(), add(1), add(2));
    expect(state.revision).toBe(2);
    expect(applyQueueCommand(state, add(1)).state.revision).toBe(2);
    expect(applyQueueCommand(state, { type: 'move', entryId: state.items[0]!.id, toIndex: 0 }).state.revision).toBe(2);
    expect(applyQueueCommand(state, { type: 'clear' }).state.revision).toBe(3);
  });
});
