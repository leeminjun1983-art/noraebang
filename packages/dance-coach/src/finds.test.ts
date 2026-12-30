import { describe, expect, it } from 'vitest';
import type { ScanChecks } from './checks';
import { badItems, findAdvice, headcount, doubtfulLook, findAgreement, pictureFault, whoDances } from './finds';

const good: ScanChecks = { pictures: 36, one: 1, many: 0, none: 0, body: 1, height: 0.6, light: 130, contrast: 60, front: 0.9, diagonal: 0.1, side: 0, covered: 0, sharp: 1000, pixelsW: 1280, pixelsH: 720, cutsPerMin: 0, seconds: 12 };

describe('[F-M12-107] how many dance in a video, and why a group is not scanned (D-225)', () => {
  const seen = (look: Parameters<typeof whoDances>[0]['look'], more: Partial<ScanChecks> | null) => ({ look, checks: more && { ...good, dancers: 1, moving: true, ...more } });
  it('the look says how many dance, for everybody who asks (D-240)', () => {
    for (const look of ['', 'camera_cuts', 'body_hidden', 'dancer_size'] as const) expect(whoDances(seen(look, {}))).toBe('one');
    expect([whoDances(seen('not_solo', { dancers: 2 })), whoDances(seen('no_dancer', {})), whoDances(seen('unread', null)), whoDances({ look: null, checks: null })]).toEqual(['several', 'nobody', 'unknown', 'unknown']);
    // Nothing measured: not looked at for ever.
    expect([whoDances(seen('not_solo', null)), whoDances(seen('', null))]).toEqual(['several', 'nobody']);
  });
  it('counted before dolls and mirrors were told apart: one, or four and more, stands; two or three does not', () => {
    const old = (look: '' | 'not_solo', dancers: number | undefined, more: Partial<ScanChecks> = {}) => whoDances({ look, checks: { ...good, dancers, ...more } });
    expect([old('', 1), old('', 2), old('not_solo', 3), old('not_solo', 4), old('', 7), old('', undefined)]).toEqual(['one', 'unknown', 'unknown', 'several', 'several', 'unknown']);
    expect([old('not_solo', 1), old('', 1, { one: 0.7, many: 0.3 })]).toEqual(['unknown', 'unknown']);
  });
  it('says the number', () => {
    expect([headcount(seen('', {})), headcount(seen('not_solo', { dancers: 5 })), headcount(seen('not_solo', { dancers: 1 })), headcount({ look: null, checks: null })]).toEqual([1, 5, 2, null]);
  });
  it('a dark stage, a small dancer, a film with cuts, a back or an empty picture are told; a flash of light is not', () => {
    const fault = (more: Partial<ScanChecks>) => pictureFault({ ...good, ...more });
    expect([fault({}), fault({ light: 45 }), fault({ height: 0.2 }), fault({ cutsPerMin: 15 }), fault({ back: 0.75 }), fault({ one: 0.5, none: 0.5 }), fault({ height: 0.29, light: 118 }), fault({ cutsPerMin: 5 })]).toEqual([null, 'dark', 'small', 'cuts', 'back', 'unclear', null, null]);
  });
  it('[F-M12-47] [F-M12-76] a dance whose feet were missed is only taken later (D-187)', () => {
    expect([doubtfulLook('body_hidden'), doubtfulLook('dancer_size'), doubtfulLook(''), doubtfulLook('not_solo')]).toEqual([true, true, false, false]);
  });
});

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
