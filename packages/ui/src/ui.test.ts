import { describe, expect, it } from 'vitest';
import { cn } from './cn';
import { pickSpatialTarget, type Box } from './spatial';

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
