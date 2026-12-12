import { createQueueState, type QueueVideo } from '@gk/queue';
import { describe, expect, it } from 'vitest';
import {
  ALL_RIGHTS,
  DEFAULT_GUEST_PERMISSIONS,
  ROOM_ERRORS,
  ROOM_LIMITS,
  addMember,
  adoptQueue,
  applyRoomCommand,
  authorize,
  buildInvitePath,
  cleanMemberName,
  createRoomRecord,
  formatRoomCode,
  normalizeRoomCode,
  parseInviteFragment,
  pruneOfflineGuests,
  readServerMessage,
  rightsOf,
  sanitizeRecord,
  sanitizeSnapshot,
  toClientQueueCommand,
  toQueueCommand,
  toSnapshot,
  touchMember,
  uniqueMemberName,
  type RoomActor,
  type RoomCommand,
  type RoomRecord,
} from './index';
import { ClientMessageSchema, JoinRoomSchema, parseClientMessage } from './server';

const video = (n: number): QueueVideo => ({
  videoId: `video${String(n).padStart(6, '0')}`,
  title: `Song ${n}`,
  channelTitle: 'Channel',
  durationSec: 200,
  kind: 'karaoke',
  songTitle: `Song ${n}`,
  artist: 'Artist',
});

const ROOM_ID = 'r_0123456789abcdef';
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const hash = (n: number) => String(n).repeat(64).slice(0, 64);
const memberId = (n: number) => `m_${String(n).padStart(12, '0')}`;

/** A room with a host screen (the TV), a host phone and two guests. */
function room(): { record: RoomRecord; tv: RoomActor; hostPhone: RoomActor; mina: RoomActor; ken: RoomActor } {
  let record = createRoomRecord({ id: ROOM_ID, now: 1000 });
  const join = (n: number, name: string, role: 'host' | 'guest', device: 'screen' | 'remote'): RoomActor => {
    const result = addMember(record, { id: memberId(n), name, role, device, keyHash: hash(n) }, 1000 + n, { maxMembers: 30, online: new Set() });
    if (!result.ok) throw new Error(result.error);
    record = result.record;
    return { id: result.member.id, name: result.member.name, role, device };
  };
  const tv = join(1, 'TV', 'host', 'screen');
  const hostPhone = join(2, 'Host', 'host', 'remote');
  const mina = join(3, 'Mina', 'guest', 'remote');
  const ken = join(4, 'Ken', 'guest', 'remote');
  return { record, tv, hostPhone, mina, ken };
}

/** Apply commands in order; every one must be accepted. */
function run(record: RoomRecord, ...steps: [RoomActor, RoomCommand][]): RoomRecord {
  let current = record;
  for (const [actor, command] of steps) {
    const result = applyRoomCommand(current, actor, command, 5000);
    if (!result.ok) throw new Error(`${command.type} was refused: ${result.error}`);
    current = result.record;
  }
  return current;
}

const add = (n: number, position?: 'next'): RoomCommand => ({ type: 'queue', command: { type: 'add', video: video(n), ...(position ? { position } : {}) } });

describe('M08 invitation codes and links [F-M08-07][F-M07-06]', () => {
  it('reads a code the way people type it, in the digits of their own keyboard', () => {
    expect(normalizeRoomCode('12345678')).toBe('12345678');
    expect(normalizeRoomCode(' 1234 5678 ')).toBe('12345678');
    expect(normalizeRoomCode('1234-5678')).toBe('12345678');
    expect(normalizeRoomCode('１２３４５６７８')).toBe('12345678'); // full-width
    expect(normalizeRoomCode('١٢٣٤٥٦٧٨')).toBe('12345678'); // Arabic-Indic
    expect(normalizeRoomCode('۱۲۳۴۵۶۷۸')).toBe('12345678'); // Persian
    expect(normalizeRoomCode('१२३४५६७८')).toBe('12345678'); // Devanagari
    expect(normalizeRoomCode('๑๒๓๔๕๖๗๘')).toBe('12345678'); // Thai
  });

  it('refuses everything that is not a complete code', () => {
    for (const bad of ['', '1234567', '123456789', '1234 567a', 'abcdefgh', '12345678; DROP', null, 12345678, undefined, '1'.repeat(100)]) {
      expect(normalizeRoomCode(bad)).toBeNull();
    }
  });

  it('shows a code in two groups', () => {
    expect(formatRoomCode('12345678')).toBe('1234 5678');
    expect(formatRoomCode('oops')).toBe('oops');
  });

  it('puts the token after "#" so it is never sent to a server, and reads it back', () => {
    const path = buildInvitePath({ kind: 'join', token: TOKEN });
    expect(path).toBe(`/j/#t=${TOKEN}`);
    expect(new URL(path, 'https://example.test').pathname).toBe('/j/');
    expect(new URL(path, 'https://example.test').search).toBe('');
    expect(parseInviteFragment(new URL(path, 'https://example.test').hash)).toEqual({ kind: 'join', token: TOKEN });
    expect(parseInviteFragment(`#h=${TOKEN}`)).toEqual({ kind: 'host', token: TOKEN });
  });

  it('does not accept a malformed link', () => {
    for (const bad of ['', '#', '#t=', '#t=short', `#x=${TOKEN}`, `#t=${TOKEN}extra`, `#t=${TOKEN.slice(0, 21)}!`, null, 42]) {
      expect(parseInviteFragment(bad)).toBeNull();
    }
  });
});

describe('M08 members and names [F-M08-01][F-M08-02]', () => {
  it('numbers members in the order they joined', () => {
    const { record } = room();
    expect(record.members.map((member) => [member.no, member.name, member.role, member.device])).toEqual([
      [1, 'TV', 'host', 'screen'],
      [2, 'Host', 'host', 'remote'],
      [3, 'Mina', 'guest', 'remote'],
      [4, 'Ken', 'guest', 'remote'],
    ]);
    expect(record.nextMemberNo).toBe(5);
  });

  it('cleans names: invisible characters, extra spaces and length', () => {
    expect(cleanMemberName('  Mina   Kim  ')).toBe('Mina Kim');
    expect(cleanMemberName('Mi​na‮')).toBe('Mi na');
    expect(cleanMemberName('\u0000\u0007')).toBe('');
    expect(Array.from(cleanMemberName('가'.repeat(50)))).toHaveLength(ROOM_LIMITS.name);
    expect(Array.from(cleanMemberName('😀'.repeat(50)))).toHaveLength(ROOM_LIMITS.name);
    expect(cleanMemberName(42)).toBe('');
  });

  it('gives the second person with the same name a number', () => {
    const { record } = room();
    expect(uniqueMemberName(record.members, 'mina')).toBe('mina 2');
    expect(uniqueMemberName(record.members, 'Ｍｉｎａ')).toBe('Ｍｉｎａ 2'); // same name in full-width letters
    expect(uniqueMemberName(record.members, 'Mina', memberId(3))).toBe('Mina'); // her own name
    const long = 'x'.repeat(ROOM_LIMITS.name);
    const members = [...record.members, { id: memberId(9), name: long }];
    const second = uniqueMemberName(members, long);
    expect(Array.from(second).length).toBeLessThanOrEqual(ROOM_LIMITS.name);
    expect(second.endsWith(' 2')).toBe(true);
  });

  it('refuses a member without a name, and a guest who wants to be the screen', () => {
    const { record } = room();
    const options = { maxMembers: 30, online: new Set<string>() };
    expect(addMember(record, { id: memberId(9), name: ' ​ ', role: 'guest', device: 'remote', keyHash: hash(9) }, 1, options)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_INVALID_NAME });
    expect(addMember(record, { id: memberId(9), name: 'Eve', role: 'guest', device: 'screen', keyHash: hash(9) }, 1, options)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
  });

  it('a full room lets the guest who has been away the longest go; connected people and hosts stay', () => {
    let { record } = room();
    record = touchMember(record, memberId(3), 9000); // Mina was seen later than Ken
    const full = { maxMembers: 4, online: new Set<string>() };
    const joined = addMember(record, { id: memberId(5), name: 'Yuna', role: 'guest', device: 'remote', keyHash: hash(5) }, 9500, full);
    expect(joined.ok && joined.evicted).toBe(memberId(4));
    expect(joined.ok && joined.record.members.map((member) => member.name)).toEqual(['TV', 'Host', 'Mina', 'Yuna']);

    const everyoneHere = { maxMembers: 4, online: new Set([memberId(3), memberId(4)]) };
    expect(addMember(record, { id: memberId(5), name: 'Yuna', role: 'guest', device: 'remote', keyHash: hash(5) }, 9500, everyoneHere)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_FULL });
  });

  it('forgets guests who have been away for a long time, never hosts or connected people', () => {
    const { record } = room();
    const later = 1004 + ROOM_LIMITS.offlineGuestMs + 1;
    const pruned = pruneOfflineGuests(record, new Set([memberId(3)]), later);
    expect(pruned.members.map((member) => member.name)).toEqual(['TV', 'Host', 'Mina']);
    expect(pruned.rev).toBe(record.rev + 1);
    expect(pruneOfflineGuests(record, new Set(), 2000)).toBe(record);
  });

  it('the snapshot for members holds no key hashes and says who is connected', () => {
    const { record } = room();
    const snapshot = toSnapshot(record, { code: '12345678', token: TOKEN }, new Set([memberId(1), memberId(3)]));
    expect(JSON.stringify(snapshot)).not.toContain('keyHash');
    expect(JSON.stringify(snapshot)).not.toContain(hash(1));
    expect(snapshot.members.map((member) => member.online)).toEqual([true, false, true, false]);
    expect(snapshot.invite).toEqual({ code: '12345678', token: TOKEN });
  });
});

describe('M08 host and guest rights [F-M08-03]', () => {
  it('every member may reserve; the reservation carries the name the server knows, not one from the message', () => {
    const { record, mina, ken } = room();
    const next = run(record, [mina, add(1)], [ken, add(2)]);
    expect(next.queue.current?.addedBy).toEqual({ id: mina.id, name: 'Mina' });
    expect(next.queue.items.map((item) => item.addedBy.name)).toEqual(['Ken']);
    expect(next.queue.items[0]?.addedAt).toBe(5000);
  });

  it('a guest cancels their own reservation but not someone else’s', () => {
    const { record, mina, ken, hostPhone } = room();
    const next = run(record, [hostPhone, add(1)], [mina, add(2)], [ken, add(3)]);
    const [minas, kens] = next.queue.items;
    expect(applyRoomCommand(next, mina, { type: 'queue', command: { type: 'remove', entryId: kens!.id } }, 1)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
    const removed = applyRoomCommand(next, mina, { type: 'queue', command: { type: 'remove', entryId: minas!.id } }, 1);
    expect(removed.ok && removed.record.queue.items.map((item) => item.addedBy.name)).toEqual(['Ken']);
    // An unknown reservation is "not found", not "forbidden".
    expect(applyRoomCommand(next, mina, { type: 'queue', command: { type: 'remove', entryId: 'q999' } }, 1)).toEqual({ ok: false, error: 'QUEUE_ITEM_NOT_FOUND' });
  });

  it('by default a guest cannot change the order, play at once, jump the line or clear the list', () => {
    const { record, mina, hostPhone } = room();
    const next = run(record, [hostPhone, add(1)], [hostPhone, add(2)], [mina, add(3)]);
    const last = next.queue.items[1]!;
    const refused: RoomCommand[] = [
      { type: 'queue', command: { type: 'move', entryId: last.id, toIndex: 0 } },
      { type: 'queue', command: { type: 'playNext', entryId: last.id } },
      { type: 'queue', command: { type: 'jump', entryId: last.id } },
      { type: 'queue', command: { type: 'playNow', video: video(9) } },
      { type: 'queue', command: { type: 'clear' } },
      { type: 'queue', command: { type: 'updateSettings', settings: { allowDuplicates: true } } },
      add(9, 'next'),
    ];
    for (const command of refused) expect(applyRoomCommand(next, mina, command, 1)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
    for (const command of refused) expect(applyRoomCommand(next, hostPhone, command, 1).ok).toBe(true);
  });

  it('the host’s switches open playback, order and display to guests', () => {
    const { record, mina, hostPhone } = room();
    let next = run(record, [hostPhone, add(1)], [hostPhone, add(2)], [hostPhone, add(3)]);
    expect(rightsOf('guest', next.permissions)).toEqual({ playNow: false, reorder: false, removeAny: false, playback: true, display: true, manage: false });
    expect(rightsOf('host', next.permissions)).toBe(ALL_RIGHTS);

    next = run(next, [hostPhone, { type: 'permissions', patch: { queueOrder: true, playback: false, display: false } }]);
    expect(next.permissions).toEqual({ playback: false, queueOrder: true, display: false });
    expect(applyRoomCommand(next, mina, { type: 'queue', command: { type: 'playNext', entryId: next.queue.items[1]!.id } }, 1).ok).toBe(true);
    expect(applyRoomCommand(next, mina, { type: 'queue', command: { type: 'remove', entryId: next.queue.items[0]!.id } }, 1).ok).toBe(true);
    expect(applyRoomCommand(next, mina, { type: 'transport', action: 'pause' }, 1)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
    expect(applyRoomCommand(next, mina, { type: 'queue', command: { type: 'advance', reason: 'skip' } }, 1)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
    expect(applyRoomCommand(next, mina, { type: 'display', patch: { lyricsMode: 'original' } }, 1)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
    // Nothing a guest sends changes the switches.
    expect(applyRoomCommand(next, mina, { type: 'permissions', patch: { playback: true } }, 1)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
  });

  it('only a screen says "the song ended" or "the song failed"; anyone allowed to control playback may skip', () => {
    const { record, tv, hostPhone, mina } = room();
    const next = run(record, [mina, add(1)], [mina, add(2)]);
    const ended: RoomCommand = { type: 'queue', command: { type: 'advance', reason: 'ended', currentEntryId: next.queue.current!.id } };
    const failed: RoomCommand = { type: 'queue', command: { type: 'advance', reason: 'error', currentEntryId: next.queue.current!.id } };
    for (const actor of [mina, hostPhone]) {
      expect(authorize(actor, next, ended)).toBe(ROOM_ERRORS.ROOM_FORBIDDEN);
      expect(authorize(actor, next, failed)).toBe(ROOM_ERRORS.ROOM_FORBIDDEN);
    }
    expect(authorize(tv, next, ended)).toBeNull();
    expect(authorize(mina, next, { type: 'queue', command: { type: 'advance', reason: 'skip' } })).toBeNull();
    expect(authorize(mina, next, { type: 'queue', command: { type: 'describe', videoId: video(1).videoId, title: 'x' } })).toBe(ROOM_ERRORS.ROOM_FORBIDDEN);
    expect(authorize(tv, next, { type: 'queue', command: { type: 'describe', videoId: video(1).videoId, title: 'x' } })).toBeNull();
  });

  it('guests cannot remove members, change the invitation or end the room', () => {
    const { record, mina, ken } = room();
    for (const command of [{ type: 'kick', memberId: ken.id }, { type: 'rotateInvite' }, { type: 'end' }] as RoomCommand[]) {
      expect(applyRoomCommand(record, mina, command, 1)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
    }
  });
});

describe('M08 room commands [F-M08-04][F-M08-05]', () => {
  it('the host removes a guest; the guest’s waiting songs stay for the others', () => {
    const { record, hostPhone, mina, ken } = room();
    const next = run(record, [mina, add(1)], [ken, add(2)]);
    const result = applyRoomCommand(next, hostPhone, { type: 'kick', memberId: ken.id }, 1);
    expect(result.ok && result.effects).toEqual([{ type: 'memberRemoved', memberId: ken.id, reason: 'kicked' }]);
    expect(result.ok && result.record.members.map((member) => member.name)).toEqual(['TV', 'Host', 'Mina']);
    expect(result.ok && result.record.queue.items.map((item) => item.addedBy.name)).toEqual(['Ken']);
  });

  it('a host is not removed by another host; an unknown member is reported', () => {
    const { record, hostPhone, tv } = room();
    expect(applyRoomCommand(record, hostPhone, { type: 'kick', memberId: tv.id }, 1)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_FORBIDDEN });
    expect(applyRoomCommand(record, hostPhone, { type: 'kick', memberId: memberId(99) }, 1)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_MEMBER_NOT_FOUND });
  });

  it('members leave; the last host cannot (the room is ended instead)', () => {
    const { record, mina, hostPhone, tv } = room();
    const left = applyRoomCommand(record, mina, { type: 'leave' }, 1);
    expect(left.ok && left.effects).toEqual([{ type: 'memberRemoved', memberId: mina.id, reason: 'left' }]);
    const withoutPhone = run(record, [hostPhone, { type: 'leave' }]);
    expect(applyRoomCommand(withoutPhone, tv, { type: 'leave' }, 1)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_LAST_HOST });
  });

  it('ending the room and renewing the invitation are passed on to the server without changing the state', () => {
    const { record, hostPhone } = room();
    const ended = applyRoomCommand(record, hostPhone, { type: 'end' }, 1);
    expect(ended).toEqual({ ok: true, record, effects: [{ type: 'end' }] });
    expect(applyRoomCommand(record, hostPhone, { type: 'rotateInvite' }, 1)).toEqual({ ok: true, record, effects: [{ type: 'rotateInvite' }] });
  });

  it('renaming a member renames their reservations too, and keeps names apart', () => {
    const { record, mina, ken } = room();
    const next = run(record, [mina, add(1)], [mina, add(2)], [ken, add(3)]);
    const renamed = run(next, [mina, { type: 'rename', name: '  Mina K ' }]);
    expect(renamed.members.find((member) => member.id === mina.id)?.name).toBe('Mina K');
    expect(renamed.queue.current?.addedBy.name).toBe('Mina K');
    expect(renamed.queue.items.map((item) => item.addedBy.name)).toEqual(['Mina K', 'Ken']);
    const clash = run(next, [mina, { type: 'rename', name: 'ken' }]);
    expect(clash.members.find((member) => member.id === mina.id)?.name).toBe('ken 2');
    expect(applyRoomCommand(next, mina, { type: 'rename', name: ' ' }, 1)).toEqual({ ok: false, error: ROOM_ERRORS.ROOM_INVALID_NAME });
    expect(applyRoomCommand(next, mina, { type: 'rename', name: 'Mina' }, 1)).toEqual({ ok: true, record: next, effects: [] });
  });

  it('play / pause / seek are passed to the screen and are not part of the stored state', () => {
    const { record, mina } = room();
    expect(applyRoomCommand(record, mina, { type: 'transport', action: 'pause' }, 1)).toEqual({ ok: true, record, effects: [{ type: 'transport', action: 'pause' }] });
    expect(applyRoomCommand(record, mina, { type: 'transport', action: 'seek', positionSec: 42.5 }, 1)).toEqual({ ok: true, record, effects: [{ type: 'transport', action: 'seek', positionSec: 42.5 }] });
    const wild = applyRoomCommand(record, mina, { type: 'transport', action: 'seek', positionSec: Number.NaN }, 1);
    expect(wild.ok && wild.effects).toEqual([{ type: 'transport', action: 'seek', positionSec: 0 }]);
  });

  it('display changes keep valid values only', () => {
    const { record, mina } = room();
    const next = run(record, [mina, { type: 'display', patch: { lyricsMode: 'pronunciation', lyricsTarget: 'katakana', skin: 'neon-night' } }]);
    expect(next.display).toEqual({ lyricsMode: 'pronunciation', lyricsTarget: 'katakana', skin: 'neon-night', dance: false, danceDifficulty: 'easy', danceCharacter: null });
    const odd = run(next, [mina, { type: 'display', patch: { lyricsMode: 'loud' as never, lyricsTarget: 'runes' as never, skin: '../../etc' } }]);
    expect(odd).toBe(next);
    expect(run(next, [mina, { type: 'display', patch: { skin: null, lyricsTarget: null } }]).display).toEqual({ lyricsMode: 'pronunciation', lyricsTarget: null, skin: null, dance: false, danceDifficulty: 'easy', danceCharacter: null });
  });

  it('[F-M07-07] the dance coach of the screen is switched on and set from a remote', () => {
    const { record, mina } = room();
    const on = run(record, [mina, { type: 'display', patch: { dance: true, danceDifficulty: 'hard', danceCharacter: 'robot' } }]);
    expect(on.display).toMatchObject({ dance: true, danceDifficulty: 'hard', danceCharacter: 'robot', lyricsMode: record.display.lyricsMode });
    expect(on.rev).toBe(record.rev + 1);
    // values that make no sense change nothing
    expect(run(on, [mina, { type: 'display', patch: { dance: 'yes' as never, danceDifficulty: 'impossible' as never, danceCharacter: '../x' } }])).toBe(on);
    expect(run(on, [mina, { type: 'display', patch: { danceCharacter: null, dance: false } }]).display).toMatchObject({ dance: false, danceDifficulty: 'hard', danceCharacter: null });
  });

  it('counts every accepted change and never changes the record it was given', () => {
    const { record, mina } = room();
    const frozen = structuredClone(record);
    const next = run(record, [mina, add(1)], [mina, add(2)], [mina, { type: 'display', patch: { lyricsMode: 'hidden' } }]);
    expect(next.rev).toBe(record.rev + 3);
    expect(record).toEqual(frozen);
    // A rejected command (duplicate song) changes nothing.
    expect(applyRoomCommand(next, mina, add(1), 1)).toEqual({ ok: false, error: 'QUEUE_DUPLICATE' });
  });

  it('the same commands in the same order always give the same room [F-M08-08][F-M04-08]', () => {
    const { record, mina, ken, hostPhone } = room();
    const steps: [RoomActor, RoomCommand][] = [];
    for (let n = 1; n <= 30; n += 1) steps.push([[mina, ken, hostPhone][n % 3]!, add(n)]);
    const one = run(record, ...steps);
    const two = run(record, ...steps);
    expect(one).toEqual(two);
    expect(one.queue.items.map((item) => item.video.videoId)).toEqual(steps.slice(1).map(([, command]) => (command.type === 'queue' && command.command.type === 'add' ? command.command.video.videoId : '')));
  });
});

describe('M08 stored rooms and messages are read forgivingly [F-M08-06]', () => {
  it('a stored room comes back as it was', () => {
    const { record, mina, hostPhone } = room();
    const next = run(record, [mina, add(1)], [mina, add(2)], [hostPhone, { type: 'permissions', patch: { queueOrder: true } }]);
    expect(sanitizeRecord(JSON.parse(JSON.stringify(next)), ROOM_ID)).toEqual(next);
  });

  it('damaged parts are dropped or replaced by defaults instead of breaking the room', () => {
    const { record } = room();
    const damaged = {
      ...record,
      rev: 'many',
      members: [record.members[0], { ...record.members[1], keyHash: 'not-a-hash' }, { id: 'nobody' }, null, record.members[0], { ...record.members[2], name: '\u0000' }],
      queue: 'gone',
      display: { lyricsMode: 7, skin: {} },
      permissions: null,
      nextMemberNo: -3,
    };
    const read = sanitizeRecord(damaged, ROOM_ID)!;
    expect(read.members.map((member) => member.name)).toEqual(['TV']);
    expect(read.rev).toBe(0);
    expect(read.queue).toEqual(createQueueState());
    expect(read.display).toEqual({ lyricsMode: 'both', lyricsTarget: null, skin: null, dance: false, danceDifficulty: 'easy', danceCharacter: null });
    expect(read.permissions).toEqual(DEFAULT_GUEST_PERMISSIONS);
    expect(read.nextMemberNo).toBe(2);
    expect(sanitizeRecord(null, ROOM_ID)).toBeNull();
    expect(sanitizeRecord(record, 'bad id')).toBeNull();
  });

  it('a queue brought into a room is shown as reserved by the member who brought it', () => {
    const queue = createRoomRecord({ id: ROOM_ID, now: 1, queue: { current: { id: 'q1', video: video(1), addedBy: { id: 'local', name: '' }, addedAt: 5 }, items: [{ id: 'q2', video: video(2), addedBy: { id: 'local', name: 'x' }, addedAt: 6 }], nextSeq: 3 } }).queue;
    const adopted = adoptQueue(queue, { id: memberId(1), name: 'TV' });
    expect(adopted.current?.id).toBe('q1'); // the song on screen keeps its id, so it keeps playing
    expect([adopted.current!, ...adopted.items].map((entry) => entry.addedBy)).toEqual([{ id: memberId(1), name: 'TV' }, { id: memberId(1), name: 'TV' }]);
    expect(adopted.nextSeq).toBe(3);
  });

  it('browsers read the server’s messages without trusting their shape', () => {
    const { record } = room();
    const snapshot = toSnapshot(record, { code: '12345678', token: TOKEN }, new Set([memberId(1)]));
    expect(readServerMessage(JSON.stringify({ t: 'state', state: snapshot }))).toEqual({ t: 'state', state: snapshot });
    const welcome = readServerMessage(JSON.stringify({ t: 'welcome', you: { id: memberId(3), name: 'Mina', role: 'guest', device: 'remote' }, state: snapshot, playback: { entryId: 'q1', status: 'playing', positionSec: 12.5, rate: 1, ageMs: 40 } }));
    expect(welcome).toMatchObject({ t: 'welcome', you: { role: 'guest' }, playback: { status: 'playing', positionSec: 12.5, ageMs: 40 } });
    expect(readServerMessage(JSON.stringify({ t: 'ack', id: 3, ok: true, rev: 9 }))).toEqual({ t: 'ack', id: 3, ok: true, rev: 9 });
    expect(readServerMessage(JSON.stringify({ t: 'ack', id: 3, ok: false, error: 'ROOM_FORBIDDEN' }))).toEqual({ t: 'ack', id: 3, ok: false, error: 'ROOM_FORBIDDEN' });
    expect(readServerMessage(JSON.stringify({ t: 'bye', reason: 'kicked' }))).toEqual({ t: 'bye', reason: 'kicked' });
    expect(readServerMessage(JSON.stringify({ t: 'bye', reason: 'because' }))).toEqual({ t: 'bye', reason: 'invalid' });
    expect(readServerMessage(JSON.stringify({ t: 'transport', action: 'seek', positionSec: 30 }))).toEqual({ t: 'transport', action: 'seek', positionSec: 30 });
    expect(readServerMessage(JSON.stringify({ t: 'playback', playback: { status: 'flying' } }))).toEqual({ t: 'playback', playback: null });
    for (const bad of ['not json', '[]', '{}', JSON.stringify({ t: 'state', state: { id: 'x' } }), JSON.stringify({ t: 'transport', action: 'explode' }), JSON.stringify({ t: 'welcome', you: { id: 1 }, state: snapshot }), 42, null]) {
      expect(readServerMessage(bad)).toBeNull();
    }
    expect(sanitizeSnapshot({ ...snapshot, invite: { code: 'x', token: 1 } })?.invite).toEqual({ code: '', token: '' });
  });
});

describe('M07 messages of browsers are validated strictly [F-M18-06][F-M08-07]', () => {
  const hello = { t: 'hello', v: 1, room: ROOM_ID, member: memberId(3), key: TOKEN };

  it('accepts the messages of the protocol', () => {
    const messages = [
      hello,
      { t: 'ping' },
      { t: 'report', entryId: 'q1', status: 'playing', positionSec: 12.3, rate: 1 },
      { t: 'report', entryId: null, status: 'idle', positionSec: 0, rate: 1 },
      { t: 'cmd', id: 1, c: add(1) },
      { t: 'cmd', id: 2, c: { type: 'queue', command: { type: 'advance', reason: 'ended', currentEntryId: 'q1' } } },
      { t: 'cmd', id: 3, c: { type: 'transport', action: 'seek', positionSec: 10 } },
      { t: 'cmd', id: 4, c: { type: 'display', patch: { lyricsMode: 'both', skin: null } } },
      { t: 'cmd', id: 5, c: { type: 'kick', memberId: memberId(4) } },
      { t: 'cmd', id: 6, c: { type: 'end' } },
    ];
    for (const message of messages) expect(parseClientMessage(JSON.stringify(message)), JSON.stringify(message)).toEqual(message);
  });

  it('refuses everything else', () => {
    const bad: unknown[] = [
      'not json',
      '',
      '[]',
      { t: 'welcome' },
      { ...hello, room: "r_'; DROP TABLE rooms; --" },
      { ...hello, key: 'short' },
      { ...hello, member: 'admin' },
      { t: 'cmd', id: -1, c: { type: 'end' } },
      { t: 'cmd', id: 1, c: { type: 'grantMeHost' } },
      { t: 'cmd', id: 1, c: { type: 'kick', memberId: '../../x' } },
      { t: 'cmd', id: 1, c: { type: 'queue', command: { type: 'add', video: { ...video(1), title: 'x'.repeat(5000) } } } },
      { t: 'cmd', id: 1, c: { type: 'queue', command: { type: 'move', entryId: 'q1', toIndex: 1.5 } } },
      { t: 'cmd', id: 1, c: { type: 'transport', action: 'seek', positionSec: -5 } },
      { t: 'report', entryId: 'q1', status: 'playing', positionSec: 1e9, rate: 1 },
      { t: 'report', entryId: 'q1', status: 'dancing', positionSec: 1, rate: 1 },
    ];
    for (const message of bad) expect(parseClientMessage(typeof message === 'string' ? message : JSON.stringify(message)), JSON.stringify(message)).toBeNull();
    expect(ClientMessageSchema.safeParse(null).success).toBe(false);
  });

  it('a message never names who is acting: "by" and "at" are not part of what a browser sends', () => {
    const full = { type: 'add', video: video(1), by: { id: 'm_someoneelse', name: 'Host' }, at: 1 } as const;
    const sent = toClientQueueCommand(full);
    expect(sent).toEqual({ type: 'add', video: video(1) });
    expect(toQueueCommand(sent, { id: memberId(3), name: 'Mina' }, 77)).toEqual({ type: 'add', video: video(1), by: { id: memberId(3), name: 'Mina' }, at: 77 });
    expect(toClientQueueCommand({ type: 'playNow', video: video(2), by: { id: 'x', name: 'y' }, at: 2 })).toEqual({ type: 'playNow', video: video(2) });
    expect(toClientQueueCommand({ type: 'clear' })).toEqual({ type: 'clear' });
  });

  it('joining needs exactly one of code, guest link or host link', () => {
    expect(JoinRoomSchema.safeParse({ code: '1234 5678', name: 'Mina' }).success).toBe(true);
    expect(JoinRoomSchema.safeParse({ token: TOKEN, name: 'Mina' }).success).toBe(true);
    expect(JoinRoomSchema.safeParse({ hostToken: TOKEN, name: 'Mina', device: 'screen' }).success).toBe(true);
    expect(JoinRoomSchema.safeParse({ name: 'Mina' }).success).toBe(false);
    expect(JoinRoomSchema.safeParse({ code: '12345678', token: TOKEN, name: 'Mina' }).success).toBe(false);
    expect(JoinRoomSchema.safeParse({ token: 'nope', name: 'Mina' }).success).toBe(false);
  });
});
