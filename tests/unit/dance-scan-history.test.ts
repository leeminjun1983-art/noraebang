import { LEARNED_READER, STANCE, learnedOutdated, neededScore, readLearnedQuality, type LearnedDance } from '@gk/dance-coach';
import { describe, expect, it } from 'vitest';
import type { DanceFind, FindSong, LearnAttempt, LearnedSummary, LearnOutcome, SongLinkView } from '@gk/dance-board';
import { scanRows } from '../../apps/admin/src/lib/learn/history';
import { renewAim } from '../../apps/admin/src/lib/learn/choose';
import { readDance } from '../../apps/admin/src/lib/learn/read';
import { stoppedAt } from '../../apps/admin/src/lib/learn/resume';
import type { ScanRun } from '../../apps/admin/src/lib/learn/scan-log';
import type { LearnSession } from '../../apps/admin/src/lib/learn/session';

const quality = (jitter: number) => ({ jitter, switchesPerMin: 0, unclear: 0, dropped: 0, grouped: 0, cutsPerMin: 0, reader: LEARNED_READER });
/** 12 a second back and forth takes the 20 points of a steady reading. */
const dance = (jitter: number): LearnedDance => ({ version: 1, fps: 30, startSec: 0, frames: Array.from({ length: 300 }, () => ({ ...STANCE })), sourceVideoId: 'dance', quality: quality(jitter) }) as unknown as LearnedDance;
const done = (jitter: number): LearnOutcome => ({ kind: 'done', dance: dance(jitter) });

describe('a scan that is stopped goes on where it was (D-189)', () => {
  it('[F-M12-78] keeps the whole readings and the place, once, and starts anew for another video', async () => {
    const calls: Array<{ maxRate?: number; from?: boolean }> = [];
    let answers: LearnOutcome[] = [];
    let on = true;
    const session = { learnVideo: (_id: string, _report: unknown, options: { maxRate?: number; from?: boolean }) => {
      calls.push({ maxRate: options.maxRate, from: options.from });
      const answer = answers.shift()!;
      if (answer.kind === 'stopped') on = false;
      return Promise.resolve(answer);
    } } as unknown as LearnSession;
    const again: Array<[number, number, number | null]> = [];
    const read = (id = 'dance') => {
      on = true;
      calls.length = 0;
      again.length = 0;
      return readDance(session, id, { mirrored: false }, { isOn: () => on, progress: () => undefined, pose: () => undefined, again: (...now) => void again.push(now) });
    };
    // The first reading scores too little, the second is stopped at 42 seconds.
    answers = [done(12), { kind: 'stopped', seconds: 42 }];
    expect(await read()).toMatchObject({ kind: 'stopped', best: { kind: 'done' } });
    expect(stoppedAt('dance')).toEqual({ pass: 2, seconds: 42 });
    expect(stoppedAt('other')).toBeNull();
    // Only the second one goes on.
    answers = [done(0)];
    expect(await read()).toMatchObject({ kind: 'done', dance: { quality: { jitter: 0 } } });
    expect(calls).toEqual([{ maxRate: 0.75, from: true }]);
    expect(again).toEqual([[0.75, 2, 80]]);
    expect(stoppedAt('dance')).toBeNull();
    // Stopped before anything was read: nothing to go on with.
    answers = [{ kind: 'stopped', seconds: 0 }];
    expect(await read('other')).toEqual({ kind: 'stopped', best: null });
    expect(stoppedAt('other')).toBeNull();
  });
});

describe('a finished dance scanned again does not lose what it had (D-220)', () => {
  const earlier = { ...quality(3), reader: LEARNED_READER - 1 };

  it('[F-M12-103] reads on, slower and with the readings combined, until it comes near the score before', async () => {
    const rates: Array<number | undefined> = [];
    const answers = [done(9), done(9)];
    const session = { learnVideo: (_id: string, _report: unknown, options: { maxRate?: number }) => (rates.push(options.maxRate), Promise.resolve(answers.shift()!)) } as unknown as LearnSession;
    const hooks = { isOn: () => true, progress: () => undefined, pose: () => undefined, again: () => undefined };
    // 87 is good enough for visitors, but they had 95.
    expect(await readDance(session, 'renewed', { mirrored: false, aim: renewAim(95, earlier) }, hooks)).toMatchObject({ kind: 'done', dance: { quality: { jitter: 0 } } });
    expect(rates).toEqual([undefined, 0.75]);
    rates.length = 0;
    answers.push(done(9));
    await readDance(session, 'renewed', { mirrored: false, aim: renewAim(88, earlier) }, hooks);
    expect(rates).toEqual([undefined]);
  });

  it('[F-M12-103] takes the place of the earlier one only when it scores at most three less; one that lost its score is outdated', () => {
    expect([neededScore(95, earlier, false), neededScore(86, earlier, false), neededScore(77, earlier, false), neededScore(null, null, false)]).toEqual([92, 85, 77, null]);
    // Read the way of now: only for the better. Asked for by a person: good enough for visitors.
    expect([neededScore(90, quality(3), false), neededScore(95, quality(3), true)]).toEqual([90, 85]);
    expect([renewAim(90, quality(3)), renewAim(null, null)]).toEqual([null, null]);
    const lost = { ...quality(7), best: 95 };
    expect(learnedOutdated(lost)).toBe(true);
    expect([renewAim(86, lost), neededScore(86, lost, false)]).toEqual([92, 85]);
    expect(readLearnedQuality(lost)?.best).toBe(95);
  });
});

const find = (danceVideoId: string, extra: Partial<DanceFind> = {}): DanceFind => ({ danceVideoId, kind: 'dance', title: `Dance ${danceVideoId}`, channelTitle: '', durationSec: 200, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 0, sections: [], sound: 'guess', verdict: '', byProgram: false, reasons: [], note: '', solo: true, look: '', checks: null, ...extra });
const song = (songVideoId: string, finds: DanceFind[]): FindSong => ({ songVideoId, title: `Song ${songVideoId}`, durationSec: 200, mvLooked: true, playable: true, ordinary: true, finds });
const learned = (danceVideoId: string, jitter: number, learnedAt: string) => ({ danceVideoId, title: '', seconds: 200, coverage: 1, learnedAt, quality: quality(jitter), mergedInto: '' }) as unknown as LearnedSummary;
const run = (id: number, danceVideoId: string, result: ScanRun['result'], updatedAt: string, extra: Partial<ScanRun> = {}): ScanRun => ({ id, songVideoId: 's6', danceVideoId, title: '', songTitle: '', startedAt: updatedAt, updatedAt, result, score: null, reason: '', pass: 1, seconds: 75, scores: [], ...extra });

describe('what became of every scanned video (D-189)', () => {
  it('[F-M12-78] says of each why it is finished or not, the last one first, and does not lose one that was stopped', () => {
    const songs = [song('s1', [find('done')]), song('s2', [find('low')]), song('s3', [find('short', { solo: null, fit: 'short', sound: '' })]), song('s4', [find('bad')]), song('s5', [find('never')]), song('s6', [find('cut'), find('now'), find('closed')])];
    const link = (songVideoId: string, timingConfirmed = false): SongLinkView[] => [{ songVideoId, auto: false, title: '', offsetSec: 0, timingConfirmed, review: '' } as unknown as SongLinkView];
    const attempts = [{ danceVideoId: 'bad', songVideoId: 's4', title: '', status: 'review', reason: 'low_coverage', coverage: 0.2, triedAt: '2026-12-27T04:00:00.000Z', checks: null }] as unknown as LearnAttempt[];
    const rows = scanRows(
      songs,
      {
        learned: [learned('done', 0, '2026-12-27T01:00:00.000Z'), learned('low', 12, '2026-12-27T02:00:00.000Z'), learned('short', 0, '2026-12-27T03:00:00.000Z')],
        links: { done: link('s1', true), low: link('s2'), short: link('s3') },
        attempts,
        scans: [run(5, 'now', 'running', '2026-12-27T06:59:00.000Z'), run(4, 'closed', 'running', '2026-12-27T06:00:00.000Z', { pass: 2 }), run(3, 'cut', 'stopped', '2026-12-27T05:00:00.000Z'), run(2, 'low', 'stored', '2026-12-27T02:00:01.000Z', { score: 80 })],
      },
      Date.parse('2026-12-27T07:00:00.000Z'),
    );
    expect(rows.map((row) => [row.danceVideoId, row.end, row.score, row.cut])).toEqual([
      ['now', 'running', null, { pass: 1, seconds: 75 }],
      ['closed', 'stopped', null, { pass: 2, seconds: 75 }],
      ['cut', 'stopped', null, { pass: 1, seconds: 75 }],
      ['bad', 'failed', null, null],
      ['short', 'spare', 100, null],
      ['low', 'low', 80, null],
      ['done', 'done', 100, null],
    ]);
    expect(rows[2]).toMatchObject({ song: 'Song s6', songVideoId: 's6' });
  });
});
