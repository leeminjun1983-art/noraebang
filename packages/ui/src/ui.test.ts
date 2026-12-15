import { afterEach, describe, expect, it, vi } from 'vitest';
import { cn } from './cn';
import { pickSpatialTarget, type Box } from './spatial';
import { toast } from './toast';

const box = (left: number, top: number, width = 100, height = 40): Box => ({ left, top, right: left + width, bottom: top + height });

describe('ui / cn', () => {
  it('joins truthy class names', () => {
    expect(cn('a', false, null, undefined, ['b', ['c', 0]], 'd')).toBe('a b c d');
  });
});

describe('M07 TV remote focus navigation [F-M07-05]', () => {
  //  [A] [B] [C]
  //  [D]     [E]
  //  [   F wide  ]
  const A = box(0, 0), B = box(120, 0), C = box(240, 0);
  const D = box(0, 60), E = box(240, 60);
  const F = box(0, 120, 340);
  const all = [A, B, C, D, E, F];
  const go = (from: Box, direction: Parameters<typeof pickSpatialTarget>[2]) => {
    const others = all.filter((b) => b !== from);
    const index = pickSpatialTarget(from, others, direction);
    return index < 0 ? null : others[index];
  };

  it('moves along a row', () => {
    expect(go(A, 'right')).toBe(B);
    expect(go(B, 'right')).toBe(C);
    expect(go(C, 'left')).toBe(B);
    expect(go(A, 'left')).toBeNull();
    expect(go(C, 'right')).toBeNull();
  });

  it('moves along a column and prefers aligned targets', () => {
    expect(go(A, 'down')).toBe(D);
    expect(go(C, 'down')).toBe(E);
    expect(go(D, 'up')).toBe(A);
    expect(go(E, 'up')).toBe(C);
    expect(go(A, 'up')).toBeNull();
  });

  it('falls back to the nearest element when nothing is aligned', () => {
    // B has nothing directly below in its column except the wide F.
    expect(go(B, 'down')).toBe(F);
    expect(go(F, 'up')).not.toBeNull();
    expect(go(D, 'right')).toBe(E);
  });

  it('never picks an element behind the travel direction', () => {
    expect(go(F, 'down')).toBeNull();
    expect(go(E, 'right')).toBeNull();
  });
});

describe('ui / messages with an undo button [F-M04-01]', () => {
  afterEach(() => {
    toast.clear();
    vi.useRealTimers();
  });

  it('a message with a button stays until it is closed; plain ones still go by themselves', () => {
    vi.useFakeTimers();
    const plain = toast.show('Saved');
    const undo = toast.show('Removed', { action: { label: 'Undo', onClick: () => undefined } });
    vi.advanceTimersByTime(4000);
    expect(toast.list().map((item) => item.id)).toEqual([undo]);
    expect(plain).not.toBe(undo);
    // A plain message does not wait for the pointer.
    const passing = toast.show('Reserved');
    toast.hold(passing);
    vi.advanceTimersByTime(3600);
    expect(toast.list().map((item) => item.id)).toEqual([undo]);
    // No clock: it is still there long after, and only closing it takes it away.
    vi.advanceTimersByTime(10 * 60_000);
    expect(toast.list().map((item) => item.id)).toEqual([undo]);
    toast.dismiss(undo);
    expect(toast.list()).toHaveLength(0);
  });

  it('a message with a button that is given a time waits while it is pointed at or focused', () => {
    vi.useFakeTimers();
    const undo = toast.show('Removed', { durationMs: 10_000, action: { label: 'Undo', onClick: () => undefined } });
    vi.advanceTimersByTime(7600);
    toast.hold(undo);
    vi.advanceTimersByTime(60_000);
    expect(toast.list().map((item) => item.id)).toEqual([undo]);
    toast.release(undo);
    // 7.6 s had gone when it was held: the rest (2.4 s) runs once it is let go.
    vi.advanceTimersByTime(2300);
    expect(toast.list()).toHaveLength(1);
    vi.advanceTimersByTime(200);
    expect(toast.list()).toHaveLength(0);
  });

  it('when too many messages come, plain ones make way before one with an undo button', () => {
    const undo = toast.show('Removed', { action: { label: 'Undo', onClick: () => undefined } });
    for (const message of ['a', 'b', 'c']) toast.show(message);
    expect(toast.list().map((item) => item.message)).toEqual(['Removed', 'b', 'c']);
    expect(toast.list()[0]!.id).toBe(undo);
  });
});
