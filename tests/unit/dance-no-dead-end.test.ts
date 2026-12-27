import { describe, expect, it } from 'vitest';
import type { FindLook } from '@gk/dance-coach';
import type { DanceFind, FindSong } from '../../apps/admin/src/lib/learn/finds';
import { motionDone, motionItems, motionNext } from '../../apps/admin/src/lib/learn/motion';
import { leftToDo } from '../../apps/admin/src/lib/learn/through';
import type { LearnAttempt } from '../../apps/admin/src/lib/learn/types';
import { repairNeed } from '../../apps/server/src/services/dance-repair';

const base: DanceFind = { danceVideoId: 'a', kind: 'dance', title: '', channelTitle: '', durationSec: 200, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 0, sections: [], sound: '', verdict: '', byProgram: false, reasons: [], note: '', solo: null, look: null, checks: null };
const checks = (one: number, many: number) => ({ pictures: 36, one, many, none: 0, body: 0.8, front: 0.8, sizeMedian: 0.6, sizeMin: 0.5, sizeMax: 0.7, sharp: 4, light: 120, tilt: 0, readSec: 12, cuts: 0 }) as unknown as NonNullable<DanceFind['checks']>;

/** Every state one dance video can be in: looked at, heard, answered, left out, scanned in vain. */
const states: Array<DanceFind & { failed: boolean }> = [];
for (const look of [null, '', 'camera_cuts', 'body_hidden', 'dancer_size', 'not_solo', 'no_dancer', 'unread'] as Array<FindLook | null>)
  for (const seen of look === null || look === 'unread' ? [null] : [checks(1, 0), checks(0.4, 0.6)])
    for (const sound of ['', 'sure', 'guess', 'none', 'drift'] as const)
      for (const verdict of ['', 'use', 'drop'] as const)
        for (const solo of [null, true, false])
          for (const more of [{}, { fit: 'short' as const }, { group: true }, { avoid: true }])
            for (const failed of [false, true]) states.push({ ...base, look, checks: seen, sound, verdict, solo, ...more, failed });

describe('a song always goes on by itself (D-187)', () => {
  it('[F-M12-76] whatever became of its videos, the program on the laptop, the server or a finished scan takes it further: no state waits for an O', () => {
    const lost: string[] = [];
    const check = (finds: Array<DanceFind & { failed: boolean }>) => {
      const song: FindSong = { songVideoId: 's', title: '', durationSec: 200, mvLooked: true, playable: true, ordinary: true, finds };
      const attempts = finds.filter((find) => find.failed).map((find): LearnAttempt => ({ danceVideoId: find.danceVideoId, songVideoId: 's', title: '', status: 'review', reason: 'low_score', coverage: 0, triedAt: '' }));
      const goes = leftToDo([song], { learned: [], links: {}, attempts, work: { items: [], later: [] } }).length > 0;
      const done = motionItems([song], [], {}, attempts).some((item) => motionDone(item) || motionNext(item) === 'finish');
      if (!goes && !done && repairNeed({ playable: true, ordinary: true, finds: finds.map((find) => ({ ...find, given: false, avoid: find.avoid ?? false })) }, new Set(attempts.map((one) => one.danceVideoId))) === null) lost.push(finds.map((find) => JSON.stringify([find.look, find.checks?.one, find.sound, find.verdict, find.solo, find.fit, find.group, find.failed])).join(' + '));
    };
    for (const state of states) check([state]);
    expect(states.length).toBeGreaterThan(5000);
    // Two of them, every pair of a sample.
    const some = states.filter((_, index) => index % 61 === 0);
    for (const one of some) for (const two of some) check([one, { ...two, danceVideoId: 'b' }]);
    expect(lost.slice(0, 20)).toEqual([]);
    expect(lost).toHaveLength(0);
  });
});
