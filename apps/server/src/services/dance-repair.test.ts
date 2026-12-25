import { describe, expect, it } from 'vitest';
import type { DanceFind } from './dance-finds';
import { repairNeed } from './dance-repair';

const find = (more: Partial<DanceFind> = {}): DanceFind => ({
  danceVideoId: 'a', kind: 'dance', title: '', channelTitle: '', durationSec: 200, given: false, fit: 'fits', mirrored: false, avoid: false, group: false, partial: false, duplicate: false, single: false,
  offsetSec: 0, sections: [], sound: '', verdict: '', byProgram: false, reasons: [], note: '', solo: null, look: null, checks: null, ...more,
});
const need = (finds: DanceFind[], playable = true) => repairNeed({ playable, finds });

describe('what a stuck song lacks', () => {
  it('[F-M12-63] the karaoke video first, then a dance, then a dance of one person; what the laptop has still to look at is not searched for again', () => {
    expect(need([find()], false)).toBe('karaoke');
    expect(need([])).toBe('dance');
    expect(need([find({ kind: 'mv' }), find({ verdict: 'drop' }), find({ fit: 'short' }), find({ partial: true }), find({ look: 'no_dancer' })])).toBe('dance');
    expect(need([find()])).toBeNull();
    expect(need([find({ look: 'not_solo' }), find({ group: true })])).toBe('solo');
    expect(need([find({ look: 'not_solo' }), find({ solo: true, look: 'not_solo' })])).toBeNull();
  });
});
