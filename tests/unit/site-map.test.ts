import { describe, expect, it } from 'vitest';
import { hashSection } from '../../apps/admin/src/lib/focus';
import type { DanceFind, FindSong } from '../../apps/admin/src/lib/learn/finds';
import type { LearnAttempt, LearnedSummary } from '../../apps/admin/src/lib/learn/types';
import type { WorkItem } from '../../apps/admin/src/lib/learn/work';
import { HOLDS, factoryLine, tankLevel } from '../../apps/admin/src/lib/board';
import { buildMap, countIssues, type MapSources } from '../../apps/admin/src/lib/map';

const find = (danceVideoId: string, extra: Partial<DanceFind> = {}): DanceFind => ({ danceVideoId, kind: 'dance', title: '', channelTitle: '', durationSec: 200, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 0, sections: [], sound: 'sure', verdict: 'use', byProgram: true, reasons: [], note: '', solo: null, look: '', checks: null, ...extra });
const song = (songVideoId: string, finds: DanceFind[], extra: Partial<FindSong> = {}): FindSong => ({ songVideoId, title: `Song ${songVideoId}`, durationSec: 200, mvLooked: true, playable: true, finds, ...extra });
const item = (id: number, extra: Partial<WorkItem> = {}): WorkItem => ({ id, songVideoId: `s${id}`, name: `Work ${id}`, sourceVideoId: '', priority: 2, status: 'waiting', reason: '', searched: true, scanned: false, done: false, ...extra });
const fine: MapSources = {
  status: { database: { ok: true }, errors: { lastHour: 0, last24h: 0 } },
  search: { configured: true, state: 'ready', unitsToday: 900, dailyUnitBudget: 9000 },
  review: { totals: { total: 10, verified: 10, unverified: 0 }, channels: [{ channelId: 'UC1', title: 'One', lastError: '', warning: false }] },
  pronunciation: { pendingSuggestions: 0 },
  rooms: { total: 0, enabled: true },
  work: { items: [], later: [] },
  finds: [song('s1', [find('d1')])],
  learned: [],
  links: {},
  attempts: [],
  visitors: { dance: true, microphone: true, ads: false, skin: 'premium-dark' },
};
const nodeOf = (sources: MapSources, id: string) => buildMap(sources).flatMap((lane) => lane.nodes).find((node) => node.id === id)!;

describe('the site map of the dashboard (D-148) [F-M14-07]', () => {
  it('nothing wrong: no issue', () => {
    expect(countIssues(buildMap(fine))).toEqual({ danger: 0, warning: 0 });
    expect(nodeOf(fine, 'server').tone).toBe('success');
    expect(nodeOf(fine, 'timing').tone).toBe('success');
  });

  it('each problem is on its step, and leads to the song it is about', () => {
    const attempt: LearnAttempt = { danceVideoId: 'd4', songVideoId: 's4', title: '', status: 'review', reason: 'unclear' as LearnAttempt['reason'], coverage: 0, triedAt: '' };
    const sources: MapSources = {
      ...fine,
      work: { items: [item(1, { status: 'held', reason: 'timing' }), item(2)], later: [] },
      finds: [
        song('s2', [], { playable: false }),
        song('s3', [find('d3', { verdict: '', sound: 'drift' }), find('m3', { kind: 'mv', verdict: '', sound: 'parts' })]),
        song('s4', [find('d4', { solo: true })]),
        // Shown already: its spare videos are nobody's work.
        song('s5', [find('d5'), find('d6', { verdict: '', sound: 'guess' })]),
      ],
      attempts: [attempt],
    };
    expect(nodeOf(sources, 'work')).toMatchObject({ tone: 'warning', issues: [{ name: 'Work 1', href: '#/dance-videos/check/s1/dance' }] });
    expect(nodeOf(sources, 'karaoke')).toMatchObject({ tone: 'danger', issues: [{ name: 'Song s2', href: '#/dance-videos/check/s2/dance' }] });
    expect(nodeOf(sources, 'timing').issues.map((issue) => issue.href)).toEqual(['#/dance-videos/check/s3/dance']);
    expect(nodeOf(sources, 'mv').issues.map((issue) => issue.href)).toEqual(['#/dance-videos/check/s3/mv']);
    expect(nodeOf(sources, 'read')).toMatchObject({ tone: 'danger', issues: [{ href: '#/dance/s4/d4' }] });
    expect(countIssues(buildMap(sources))).toEqual({ danger: 2, warning: 3 });
  });

  it('search budget, channels, database and errors', () => {
    expect(nodeOf({ ...fine, search: { ...fine.search!, state: 'quota_exceeded', unitsToday: 9000 } }, 'search').tone).toBe('danger');
    expect(nodeOf({ ...fine, search: { ...fine.search!, unitsToday: 8200 } }, 'search').tone).toBe('warning');
    expect(nodeOf({ ...fine, review: { ...fine.review!, channels: [{ channelId: 'UC1', title: 'One', lastError: 'x', warning: false }] } }, 'review')).toMatchObject({ tone: 'danger', issues: [{ href: '#/review/channels' }] });
    expect(nodeOf({ ...fine, status: { database: { ok: false }, errors: { lastHour: 2, last24h: 2 } } }, 'server').tone).toBe('danger');
    expect(nodeOf({ ...fine, status: { database: { ok: true }, errors: { lastHour: 0, last24h: 3 } } }, 'errors').tone).toBe('warning');
  });

  it('what could not be read says so, and is never shown as fine', () => {
    const none = Object.fromEntries(Object.keys(fine).map((key) => [key, null])) as unknown as MapSources;
    const nodes = buildMap(none).flatMap((lane) => lane.nodes);
    expect(nodes).toHaveLength(buildMap(fine).flatMap((lane) => lane.nodes).length);
    expect(nodes.every((node) => node.tone === 'neutral' && node.value[1] === 'Not read')).toBe(true);
  });

  it('an address with more behind the screen still opens the screen', () => {
    expect([hashSection('#/dance-videos/check/s1/mv'), hashSection('#/map'), hashSection('')]).toEqual(['dance-videos', 'map', '']);
  });
});

describe('the factory of the site map (D-164) [F-M14-07]', () => {
  const read = (danceVideoId: string): LearnedSummary => ({ danceVideoId, title: '', seconds: 180, coverage: 1, learnedAt: '', quality: { jitter: 2, switchesPerMin: 0, unclear: 0, dropped: 0, cutsPerMin: 0 } });
  const linked = (songVideoId: string, timingConfirmed: boolean) => [{ songVideoId, auto: true, title: '', timingConfirmed }];
  const tried = (danceVideoId: string): LearnAttempt => ({ danceVideoId, songVideoId: '', title: '', status: 'review', reason: 'no_dancer', coverage: 0, triedAt: '' });
  const sources: MapSources = {
    ...fine,
    work: { items: [item(1, { songVideoId: 'lost', status: 'held', reason: 'no_dance' })], later: [] },
    finds: [
      song('mute', [find('x1', { solo: true })], { playable: false }),
      song('lost', []),
      song('new', []),
      song('hear', [find('h1', { verdict: '', sound: 'drift' }), find('h2', { verdict: '', sound: '' })]),
      song('time', [find('t1', { verdict: '', sound: '' })]),
      song('scan', [find('s1', { solo: true })]),
      song('fail', [find('f1', { solo: true })]),
      song('two', [find('w1', { solo: true }), find('w2', { solo: true })]),
      song('good', [find('g1', { solo: true })]),
      song('done', [find('d1', { solo: true })]),
    ],
    learned: [read('g1'), read('d1')],
    links: { g1: linked('good', false), d1: linked('done', true) },
    attempts: [tried('f1'), tried('w1')],
  };

  it('each song is at one step only, with why and where it is dealt with', () => {
    const line = factoryLine(sources)!;
    const held = Object.fromEntries(line.stations.flatMap((station) => station.held.map((one) => [one.id, `${station.id} ${one.hold} ${one.href}`])));
    expect(held).toEqual({
      mute: 'karaoke stuck #/dance-videos/check/mute/dance',
      lost: 'dance you #/dance-videos/check/lost/dance',
      new: 'dance waiting #/dance-videos/check/new/dance',
      hear: 'timing you #/dance-videos/check/hear/dance',
      time: 'timing waiting #/dance-videos/check/time/dance',
      scan: 'scan waiting #/dance/scan/s1',
      fail: 'scan stuck #/dance/fail/f1',
      // One of its videos could not be read: a problem in the menu, so one here, also when another waits.
      two: 'scan stuck #/dance/two/w1',
      good: 'check you #/dance/good/g1',
    });
    expect(line.finished).toEqual(['Song done']);
  });

  it('the counts add up: what is through a step is what came in less what is held there', () => {
    const line = factoryLine(sources)!;
    let left = line.total;
    for (const station of line.stations) {
      left -= station.held.length;
      expect(station.passed).toBe(left);
      expect(station.held.map((one) => HOLDS.indexOf(one.hold))).toEqual(station.held.map((one) => HOLDS.indexOf(one.hold)).sort());
    }
    expect(left).toBe(line.finished.length);
    expect(line.stations.map((station) => station.tone)).toEqual(['danger', 'warning', 'warning', 'danger', 'warning']);
  });

  it('nothing on the list, or not read: no machine is shown as fine', () => {
    expect(factoryLine({ ...fine, finds: [] })!.stations.every((station) => station.tone === 'neutral')).toBe(true);
    for (const part of ['finds', 'learned', 'links', 'attempts']) expect(factoryLine({ ...sources, [part]: null })).toBeNull();
  });

  it('tanks: how much is left or done, and none for what is not counted or not read', () => {
    expect([tankLevel('search', fine), tankLevel('review', fine), tankLevel('mv', fine), tankLevel('pronunciation', fine), tankLevel('search', { ...fine, search: null })]).toEqual([0.9, 1, 0, null, null]);
  });

  it('switches of the visitors: on, off, and the skin by its name', () => {
    expect([nodeOf(fine, 'microphone').value[1], nodeOf(fine, 'ads').value[1], nodeOf(fine, 'ads').tone, nodeOf(fine, 'skins').value[1]]).toEqual(['On', 'Off', 'neutral', 'Premium Dark']);
  });
});
