import { describe, expect, it } from 'vitest';
import { LEARNED_READER } from '@gk/dance-coach';
import { motionNext, type LearnedSummary, type MotionItem, type SongLinkView } from '@gk/dance-board';
import type { ProblemBoard } from '../../apps/admin/src/lib/learn/problems';
import { allTags, filterRows, songRows, type DoneSong } from '../../apps/admin/src/lib/learn/songs';
import { poorScan } from '../../apps/admin/src/lib/learn/through';

const song = (n: number, tags: string[] = []): DoneSong => ({ key: `singer${n}|song${n}`, title: `Song ${n}`, artist: `Singer ${n}`, songVideoIds: [`s${n}`], tags });
const learned = (id: string, extra: Partial<LearnedSummary> = {}, reader = LEARNED_READER) => ({ danceVideoId: id, quality: { reader }, scans: 2, ...extra }) as unknown as LearnedSummary;
const item = (one: LearnedSummary, songVideoId: string, extra: Partial<MotionItem> = {}) => ({ key: `${songVideoId}>${one.danceVideoId}`, song: { songVideoId }, find: { danceVideoId: one.danceVideoId, title: `Dance ${one.danceVideoId}` }, state: 'shown', learned: one, score: 80, ...extra }) as unknown as MotionItem;
const link = (songVideoId: string) => [{ songVideoId }] as unknown as SongLinkView[];

describe('[F-M12-56] the finished dance songs (D-158)', () => {
  const votes = (videos: number, pending = false) => ({ votes: { scanned: 3, videos, corrected: 0, split: 0, pending } }) as Partial<LearnedSummary>;
  const all = [learned('old', votes(3), 1), learned('wrong', votes(3)), learned('vote', votes(3, true)), learned('few'), learned('best', votes(3)), learned('best2'), learned('open')];
  const songs = [song(1, ['쉬움']), song(2, ['쉬움', '아이돌']), song(3), song(4), song(5), song(6)];
  const items = [item(all[0]!, 's1'), item(all[1]!, 's2'), item(all[2]!, 's3'), item(all[3]!, 's4'), item(all[5]!, 's5', { score: 60 }), item(all[4]!, 's5'), item(all[6]!, 's6', { state: 'check' })];
  const links = { old: link('s1'), wrong: link('s2'), vote: link('s3'), few: link('s4'), best: link('s5'), best2: link('s5'), open: link('s6') };
  const board = { open: ['old', 'wrong'].map((danceVideoId) => ({ songVideoId: '', danceVideoId, problem: 'motion_arm', by: 'program', tries: 0 })), kinds: [], avoided: [] } as ProblemBoard;
  const rows = songRows(songs, items, all, links, board);

  it('says one thing that would make each better, the most telling first, and shows the best dance of a song', () => {
    expect(rows.map((row) => [row.song.title, row.item.find.danceVideoId, row.upgrade])).toEqual([
      ['Song 1', 'old', 'rescan'],
      ['Song 2', 'wrong', 'problem'],
      ['Song 3', 'vote', 'vote'],
      ['Song 4', 'few', 'videos'],
      ['Song 5', 'best', 'none'],
    ]);
    expect(rows[1]).toMatchObject({ problem: 'motion_arm', scans: 2 });
    expect(rows[3]).toMatchObject({ videos: 1, alike: 1 });
  });

  it('is found by title, singer or dance, by state and by group', () => {
    const titles = (filter: Partial<Parameters<typeof filterRows>[1]>) => filterRows(rows, { text: '', show: 'all', tag: '', ...filter }).map((row) => row.song.title);
    expect(titles({ text: 'singer 2' })).toEqual(['Song 2']);
    expect(titles({ text: 'dance few' })).toEqual(['Song 4']);
    expect(titles({ show: 'latest' })).toEqual(['Song 5']);
    expect(titles({ show: 'upgrade', tag: '쉬움' })).toEqual(['Song 1', 'Song 2']);
    expect(titles({ tag: null })).toEqual(['Song 3', 'Song 4', 'Song 5']);
    expect(allTags(rows)).toEqual(['쉬움', '아이돌']);
  });

  it('those the program finished are to be looked at, also when a better dance was; a guessed start is said [F-M12-70]', () => {
    const wait = item(all[5]!, 's5', { score: 60, link: { songVideoId: 's5', auto: true, title: '', review: 'wait' } });
    const guessed = item(all[4]!, 's5', { find: { danceVideoId: 'best', title: '', byProgram: true, sound: 'guess' } as unknown as MotionItem['find'] });
    const now = songRows([song(5)], [wait, items[5]!], all, links, null);
    expect(now[0]).toMatchObject({ toReview: true, shownWith: ['s5'], item: { find: { danceVideoId: 'best2' } } });
    expect(filterRows([...rows, ...now], { text: '', show: 'review', tag: '' })).toEqual(now);
    expect(songRows([song(5)], [guessed], all, links, null)[0]).toMatchObject({ upgrade: 'start', toReview: false });
  });
});

describe('[F-M12-71] a finished dance turned down (D-181)', () => {
  const scored = { danceVideoId: 'a', quality: { reader: 99 } } as unknown as LearnedSummary;
  const down = (review: SongLinkView['review']) => item(scored, 's1', { state: 'check', score: 97, find: { danceVideoId: 'a', kind: 'dance', verdict: 'use', solo: true, look: null, checks: null } as unknown as MotionItem['find'], link: { songVideoId: 's1', auto: false, title: '', review } });
  it('is scanned again; when that was no better, another video is taken', () => {
    expect((['', 'back', 'scan', 'poor'] as const).map((review) => [motionNext(down(review)), poorScan(down(review))])).toEqual([['finish', false], ['finish', false], ['rescan', false], ['rescan', true]]);
  });
});
