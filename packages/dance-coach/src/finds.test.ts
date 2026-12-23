import { describe, expect, it } from 'vitest';
import type { ScanChecks } from './checks';
import { badItems, findAdvice, findAgreement, oneDancer } from './finds';

const good: ScanChecks = { pictures: 36, one: 1, many: 0, none: 0, body: 1, height: 0.6, light: 130, contrast: 60, front: 0.9, diagonal: 0.1, side: 0, covered: 0, sharp: 1000, pixelsW: 1280, pixelsH: 720, cutsPerMin: 0, seconds: 12 };

describe('D-138 what the look says of a dance video', () => {
  it('is good only when every rule is kept and nothing is bad', () => {
    expect(badItems(good)).toEqual([]);
    expect(findAdvice('', good)).toBe('good');
    expect(findAdvice('', { ...good, light: 2 })).toBe('look');
    expect(findAdvice('body_hidden', good)).toBe('look');
  });

  it('is poor for several people, nobody or nothing readable; camera cuts are left to a person', () => {
    expect(findAdvice('not_solo', good)).toBe('poor');
    expect(findAdvice('', { ...good, one: 0.3, many: 0.7 })).toBe('poor');
    expect(findAdvice('no_dancer', { ...good, one: 0, none: 1 })).toBe('poor');
    expect(findAdvice('unread', null)).toBe('poor');
    expect(findAdvice('camera_cuts', good)).toBe('look');
    expect(findAdvice('', null)).toBe('look');
  });

  it('[F-M12-47] one person is sent on by the program, also with cuts or poor light; several, nobody or a hidden body never', () => {
    expect(oneDancer('', good)).toBe(true);
    expect(oneDancer('camera_cuts', good)).toBe(true);
    expect(oneDancer('', { ...good, light: 2 })).toBe(true);
    expect(oneDancer('', { ...good, one: 0.8, many: 0.2 })).toBe(false);
    expect(oneDancer('', { ...good, one: 0.3, many: 0.7 })).toBe(false);
    for (const look of ['not_solo', 'no_dancer', 'body_hidden', 'dancer_size', 'unread'] as const) expect(oneDancer(look, good)).toBe(false);
    expect(oneDancer('', null)).toBe(false);
    expect(oneDancer(null, null)).toBe(false);
  });

  it('counts agreement only where the look was sure and the operator decided', () => {
    expect(
      findAgreement([
        { advice: 'good', solo: true },
        { advice: 'poor', solo: true },
        { advice: 'poor', solo: false },
        { advice: 'look', solo: false },
        { advice: 'good', solo: null },
        { advice: null, solo: true },
      ]),
    ).toEqual({ agree: 2, total: 3 });
  });
});
