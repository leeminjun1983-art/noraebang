import { describe, expect, it } from 'vitest';
import type { DanceReview, ReviewStretch } from '@gk/dance-coach';
import type { DanceFind, FindSong, LearnedSummary, MotionItem } from '@gk/dance-board';
import { ALL_PROBLEMS, findProblems, fixFor, lookedFor, nextDance, scannedOfSong, slowStretches } from '../../apps/admin/src/lib/learn/problems';
import { DANCE_PROBLEMS } from '../../apps/server/src/services/dance-problems';

const find = (danceVideoId: string, extra: Partial<DanceFind> = {}): DanceFind => ({ danceVideoId, kind: 'dance', title: danceVideoId, channelTitle: '', durationSec: 200, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 0, sections: [], sound: '', verdict: '', byProgram: false, reasons: [], note: '', solo: null, look: null, checks: null, ...extra });
const song = (title: string, finds: DanceFind[] = [], playable = true): FindSong => ({ songVideoId: 'song', title, durationSec: 200, mvLooked: true, playable, ordinary: true, finds });
const learned = (danceVideoId: string, extra: Partial<LearnedSummary> = {}): LearnedSummary => ({ danceVideoId, title: '', seconds: 60, coverage: 1, learnedAt: '2026-12-25T00:00:00Z', quality: null, ...extra }) as LearnedSummary;
const item = (one: DanceFind, of: FindSong, extra: Partial<MotionItem> = {}): MotionItem => ({ key: `${of.songVideoId}>${one.danceVideoId}`, song: of, find: one, state: 'check', learned: null, attempt: null, score: 90, sent: true, link: null, ...extra });
const stretch = (fromSec: number, extra: Partial<ReviewStretch> = {}): ReviewStretch => ({ fromSec, toSec: fromSec + 5, reasons: [], limbs: [], wrong: [], ...extra }) as ReviewStretch;
const review = (stretches: ReviewStretch[]): DanceReview => ({ stretches, compared: 0 }) as unknown as DanceReview;
const names = (one: MotionItem, look: DanceReview | null = null, refused = {}) => findProblems(one, look, refused).map((each) => each.problem);

describe('what is wrong in each of the four panels (D-157)', () => {
  it('knows the same problems as the server [F-M12-54]', () => {
    expect([...ALL_PROBLEMS].sort()).toEqual([...DANCE_PROBLEMS].sort());
    expect(lookedFor(review([])).every((problem) => ALL_PROBLEMS.includes(problem))).toBe(true);
  });

  it('finds a karaoke video in another version or that does not play, and a dance video that is no good [F-M12-54]', () => {
    expect(names(item(find('a'), song('체포하겠어 - 부른이 (멜로디제거)')))).toEqual(['song_no_melody']);
    expect(names(item(find('a'), song('Plain song', [], false)))).toEqual(['song_unplayable']);
    expect(names(item(find('a', { look: 'not_solo', sound: 'drift' }), song('Plain song')), null, { dance: true })).toEqual(['dance_unplayable', 'dance_many', 'dance_timing']);
    // Sent on by a person, and its start confirmed: the first look counts no more.
    expect(names(item(find('a', { look: 'not_solo', solo: true, said: true, sound: 'drift', verdict: 'use' }), song('Plain song')))).toEqual([]);
  });

  it('names the limb and the moments the moves are wrong at, one alone too; a limb only hard to see is not said (D-214) [F-M12-54]', () => {
    const many = Array.from({ length: 20 }, (_, i) => stretch(i * 5));
    const arm = { reasons: ['off'], limbs: ['armL'], wrong: ['armL'] } as unknown as Partial<ReviewStretch>;
    const look = review(many.map((one, i) => (i === 1 || i === 4 ? { ...one, ...arm } : i === 7 ? { ...one, reasons: ['shaky'] as ReviewStretch['reasons'] } : one)));
    expect(findProblems(item(find('a'), song('Plain song')), look)).toEqual([{ problem: 'motion_arm', at: [5, 20], limb: 'armL' }]);
    const one = review(many.map((each, i) => (i === 3 ? { ...each, ...arm } : { ...each, reasons: ['unsure'], limbs: ['armR', 'legL'] })));
    expect(findProblems(item(find('a'), song('Plain song')), one)).toEqual([{ problem: 'motion_arm', at: [15], limb: 'armL' }]);
  });

  it('scans again for wrong moves, and after two tries takes another dance video [F-M12-54]', () => {
    expect([fixFor('motion_arm', 0), fixFor('motion_arm', 2), fixFor('song_no_melody', 5), fixFor('dance_many', 0), fixFor('character_mirrored', 0)]).toEqual(['rescan', 'nextDance', 'standard', 'nextDance', 'mirror']);
    expect(slowStretches([{ fromSec: 40, toSec: 45 }], 12)).toEqual([{ fromSec: 7, toSec: 17 }, { fromSec: 40, toSec: 45 }]);
    expect(slowStretches([], 0)).toEqual([{ fromSec: 0, toSec: 3600 }]);
  });
});

describe('more than one video of a song (D-157)', () => {
  it('goes on to a video sent on already, then the most promising; channels often wrong last, scanned ones never [F-M12-55]', () => {
    const of = (finds: DanceFind[]) => song('Plain song', finds);
    const wrong = find('wrong', { single: true, avoid: true });
    expect(nextDance(of([wrong, find('plain'), find('sent', { solo: true })]), new Set())?.danceVideoId).toBe('sent');
    expect(nextDance(of([wrong, find('plain')]), new Set())?.danceVideoId).toBe('plain');
    expect(nextDance(of([wrong, find('plain')]), new Set(['plain']))?.danceVideoId).toBe('wrong');
    expect(nextDance(of([find('out', { solo: false }), find('no', { verdict: 'drop' }), find('mv', { kind: 'mv' }), find('many', { look: 'not_solo' })]), new Set())).toBeNull();
  });

  it('numbers the scanned videos in the order they were first scanned [F-M12-55]', () => {
    const of = song('Plain song');
    const items = [
      item(find('second'), of, { learned: learned('second', { firstLearnedAt: '2026-12-02T00:00:00Z' }) }),
      item(find('first'), of, { learned: learned('first', { firstLearnedAt: '2026-12-01T00:00:00Z', learnedAt: '2026-12-09T00:00:00Z' }) }),
      item(find('unread'), of),
    ];
    expect(scannedOfSong(items, 'song').map((one) => one.find.danceVideoId)).toEqual(['first', 'second']);
    expect(scannedOfSong(items, '')).toEqual([]);
  });
});
