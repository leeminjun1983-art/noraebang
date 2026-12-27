import { beforeEach, describe, expect, it } from 'vitest';
import type { DanceFind, FindSong } from '../../apps/admin/src/lib/learn/finds';
import { passSharing, runLog, takeSharing } from '../../apps/admin/src/lib/learn/run-log';
import { songsLeft } from '../../apps/admin/src/lib/learn/through';
import type { WorkBoard } from '../../apps/admin/src/lib/learn/work';

const find: DanceFind = { danceVideoId: 'a', kind: 'dance', title: '', channelTitle: '', durationSec: 200, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 0, sections: [], sound: '', verdict: '', byProgram: false, reasons: [], note: '', solo: null, look: null, checks: null };
const song = (songVideoId: string, finds: DanceFind[]): FindSong => ({ songVideoId, title: songVideoId, durationSec: 200, mvLooked: true, playable: true, ordinary: true, finds });

describe('what became of the songs of a run (D-188)', () => {
  beforeEach(() => runLog.begin());

  it('[F-M12-77] counts the songs, keeps how each ended and why this reading is another one', () => {
    runLog.song({ name: 'One', next: 'Two', after: 2 });
    expect(runLog.read().now).toEqual({ name: 'One', next: 'Two', index: 1, total: 3, pass: 1, before: null });
    runLog.pass(2, 89);
    expect(runLog.read().now).toMatchObject({ name: 'One', pass: 2, before: 89 });
    runLog.end({ name: 'One', end: 'held', text: '89' });
    runLog.pass(3, 89);
    expect(runLog.read().now).toBeNull();
    runLog.song({ name: 'Two', next: '', after: 0 });
    expect(runLog.read().now).toMatchObject({ index: 2, total: 2, pass: 1, before: null });
    // Stopped: what ended stays, the one that ran has no end.
    runLog.halt();
    expect(runLog.read()).toEqual({ now: null, ends: [{ name: 'One', end: 'held', text: '89' }] });
    runLog.begin();
    expect(runLog.read().ends).toEqual([]);
  });

  it('[F-M12-77] the shared tab goes to the other screen once, and only while it is shared', () => {
    const stream = (readyState: string) => ({ getVideoTracks: () => [{ readyState }] }) as unknown as MediaStream;
    const live = stream('live');
    passSharing(live);
    expect(takeSharing()).toBe(live);
    expect(takeSharing()).toBeNull();
    passSharing(stream('ended'));
    expect(takeSharing()).toBeNull();
  });

  it('[F-M12-77] a song that waits on the work list and can be taken further counts once', () => {
    const item = (id: number, songVideoId: string, status: string) => ({ id, songVideoId, status, reason: '' }) as unknown as WorkBoard['items'][number];
    const work: WorkBoard = { items: [item(1, 's1', 'waiting'), item(2, '', 'waiting'), item(3, 's3', 'done')], later: [] };
    expect([...songsLeft([song('s1', [find]), song('s2', [{ ...find, danceVideoId: 'b' }])], { learned: [], links: {}, attempts: [], work })]).toEqual(['s1', '2', 's2']);
  });
});
