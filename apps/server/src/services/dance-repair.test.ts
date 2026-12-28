import { describe, expect, it } from 'vitest';
import type { DanceFind } from './dance-finds';
import { repairNeed } from '@gk/dance-board';

const find = (more: Partial<DanceFind> = {}): DanceFind => ({
  danceVideoId: 'a', kind: 'dance', title: '', channelTitle: '', durationSec: 200, given: false, fit: 'fits', mirrored: false, avoid: false, group: false, partial: false, duplicate: false, single: false,
  offsetSec: 0, sections: [], sound: '', verdict: '', byProgram: false, reasons: [], note: '', solo: null, look: null, checks: null, ...more,
});
const need = (finds: DanceFind[], playable = true, ordinary = true) => repairNeed({ playable, ordinary, finds });

describe('what a stuck song lacks', () => {
  it('[F-M12-63] the karaoke video first, then a dance, then a dance of one person; what the laptop has still to look at is not searched for again', () => {
    expect(need([find()], false)).toBe('karaoke');
    // D-194: one with the melody removed is as little use.
    expect(need([find()], true, false)).toBe('karaoke');
    expect(need([])).toBe('dance');
    expect(need([find({ kind: 'mv' }), find({ verdict: 'drop' }), find({ fit: 'short' }), find({ partial: true }), find({ look: 'no_dancer' })])).toBe('dance');
    expect(need([find()])).toBeNull();
    // D-218: one dancer of several can be scanned, unless the camera moves about, it is out of time, or two were scanned in vain.
    expect(need([find({ look: 'not_solo' }), find({ group: true })])).toBeNull();
    expect(need([find({ look: 'not_solo', title: 'Dance Practice (Moving ver.)' }), find({ group: true, sound: 'none' }), find({ group: true, solo: false })])).toBe('solo');
    expect(repairNeed({ playable: true, ordinary: true, finds: [find({ danceVideoId: 'b', group: true, solo: true, verdict: 'use' }), find({ danceVideoId: 'c', group: true, solo: true, verdict: 'use' }), find({ danceVideoId: 'd', group: true })] }, new Set(['b', 'c']))).toBe('solo');
    expect(need([find({ look: 'not_solo' }), find({ solo: true, look: 'not_solo' })])).toBeNull();
  });
  it('[F-M12-76] only dances out of time or scanned too badly: another video is searched for, unless one is left to try (D-187)', () => {
    expect(need([find({ solo: true, sound: 'none' }), find({ solo: true, sound: 'drift' })])).toBe('solo');
    expect(need([find({ solo: true, sound: 'none' }), find()])).toBeNull();
    expect(need([find({ solo: true, sound: 'drift', verdict: 'use' })])).toBeNull();
    const scanned = { playable: true, ordinary: true, finds: [find({ danceVideoId: 'bad', solo: true, verdict: 'use' })] };
    expect(repairNeed(scanned, new Set(['bad']))).toBe('solo');
    expect(repairNeed({ ...scanned, finds: [...scanned.finds, find({ danceVideoId: 'next', solo: true })] }, new Set(['bad']))).toBeNull();
  });
});
