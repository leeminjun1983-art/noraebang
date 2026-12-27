import { describe, expect, it } from 'vitest';
import { hashSection } from '../../apps/admin/src/lib/focus';
import type { DanceFind, FindSong } from '../../apps/admin/src/lib/learn/finds';
import type { LearnAttempt, LearnedSummary } from '../../apps/admin/src/lib/learn/types';
import type { WorkItem } from '../../apps/admin/src/lib/learn/work';
import { HOLDS, factoryLine, tankLevel } from '../../apps/admin/src/lib/board';
import { leftToDo } from '../../apps/admin/src/lib/learn/through';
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
  repairs: {},
  visitors: { dance: true, microphone: true, ads: false, skin: 'premium-dark' },
  running: [],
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
      work: { items: [item(1, { status: 'held', reason: 'no_moves' }), item(2)], later: [] },
      finds: [
        song('s2', [], { playable: false }),
        song('s3', [find('d3', { verdict: '', sound: 'drift' }), find('m3', { kind: 'mv', verdict: '', sound: 'parts' })]),
        song('s4', [find('d4', { solo: true })]),
        // Shown already: its spare videos are nobody's work.
        song('s5', [find('d5'), find('d6', { verdict: '', sound: 'guess' })]),
      ],
      attempts: [attempt],
    };
    expect(nodeOf(sources, 'work')).toMatchObject({ tone: 'warning', issues: [{ name: 'Work 1', href: '#/dance-videos/find' }] });
    expect(nodeOf(sources, 'karaoke')).toMatchObject({ tone: 'danger', issues: [{ name: 'Song s2', href: '#/dance-videos/check/s2/dance' }] });
    // D-187: a start the program is not sure of asks nobody for an O.
    expect([...nodeOf(sources, 'timing').issues, ...nodeOf(sources, 'mv').issues]).toEqual([]);
    expect(nodeOf(sources, 'read')).toMatchObject({ tone: 'danger', issues: [{ href: '#/dance/s4/d4' }] });
    // D-188 [F-M12-77]: the server looks for another video of it: nobody has to see to it.
    expect(nodeOf({ ...sources, repairs: { s4: 'queued' } }, 'read').issues).toEqual([]);
    expect(countIssues(buildMap(sources))).toEqual({ danger: 2, warning: 1 });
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
      hear: 'timing waiting #/dance-videos/check/hear/dance',
      time: 'timing waiting #/dance-videos/check/time/dance',
      scan: 'scan waiting #/dance/scan/s1',
      fail: 'scan stuck #/dance/fail/f1',
      // One of its videos could not be read, but the next one takes its turn by itself (D-187).
      two: 'scan waiting #/dance/two/w2',
      good: 'check waiting #/dance/good/g1',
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
    expect(line.stations.map((station) => station.tone)).toEqual(['danger', 'warning', 'primary', 'danger', 'primary']);
  });

  it('a machine runs only while a program says so; else it stands still and says why (D-166)', () => {
    const states = (from: MapSources) => factoryLine(from)!.stations.map((station) => station.state);
    // Songs have passed, nothing works: all stand still.
    expect(states(sources)).toEqual(['stopped', 'stopped', 'stopped', 'stopped', 'stopped']);
    expect(factoryLine(sources)!.stations.map((station) => station.sign![0].join(' '))).toEqual(['영상 1곡이 재생 안 됨', '1곡 안무 영상 못 찾음', '2곡 작업 시작 눌러야 함', '1곡 동작을 읽지 못함', '1곡 저절로 완료할 차례']);
    const timing = factoryLine({ ...sources, running: [{ step: 'timing', name: 'Song time' }] })!.stations;
    expect(timing.map((station) => station.state)).toEqual(['stopped', 'stopped', 'running', 'stopped', 'stopped']);
    expect(timing[2]).toMatchObject({ now: 'Song time', tone: 'success', sign: null });
    // The review of karaoke videos is no machine of this line.
    expect(states({ ...sources, running: [{ step: 'review', name: '' }] })).not.toContain('running');
    // Everything through: idle, not stopped. Not heard: never said to run or to stand still.
    expect(states({ ...sources, finds: [song('done', [find('d1', { solo: true })])], learned: [read('d1')], links: { d1: linked('done', true) }, attempts: [] })).toEqual(Array(5).fill('idle'));
    expect(states({ ...sources, running: null })).toEqual(Array(5).fill('unread'));
  });

  it('the sign counts the same songs as the bin under it, also when their reasons differ (D-166)', () => {
    const scan = factoryLine({ ...fine, finds: [song('a', [find('a1', { solo: true })]), song('b', [find('b1', { solo: true })])], learned: [{ ...read('b1'), quality: null }], links: { b1: linked('b', false) }, attempts: [tried('a1')] })!.stations[3]!;
    expect([scan.held.length, scan.sign![0].join(' ')]).toEqual([2, '2곡 다시 스캔해야 함']);
    const dance = factoryLine({ ...fine, finds: [song('new', []), song('next', [])], work: { items: [item(1, { songVideoId: 'next' })], later: [] } })!.stations[1]!;
    expect(dance.sign![0].join(' ')).toBe('2곡 기다림 이유 여러 가지');
  });

  it('a song without a dance says whether "Start" would take it up (D-166)', () => {
    const sign = (work: MapSources['work']) => factoryLine({ ...fine, finds: [song('new', [])], work })!.stations[1]!.sign![0].join(' ');
    expect(sign({ items: [], later: [] })).toBe('1곡이 작업 목록에 없음');
    expect(sign({ items: [item(1, { songVideoId: 'new' })], later: [] })).toBe('1곡 작업 시작 눌러야 함');
    expect(sign({ items: [], later: [{ songVideoId: 'new', title: '', videos: 1 }] })).toBe('1곡 작업 시작 눌러야 함');
    expect(sign({ items: [item(1, { songVideoId: 'new', status: 'held', reason: 'operator' })], later: [] })).toBe('1곡 직접 미뤄 둠');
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

describe('stuck songs that are put right by themselves (D-168) [F-M12-63]', () => {
  const sources: MapSources = { ...fine, finds: [song('a1', [], { playable: false }), song('a2', [], { playable: false }), song('a3', [], { playable: false }), song('b1', []), song('b2', [])], repairs: { a1: 'queued', a2: 'given_up', b1: 'queued', b2: 'given_up' } };
  it('one the server will change waits for its turn; only one it could not change is for the operator', () => {
    const [karaoke, dance] = factoryLine(sources)!.stations;
    expect(karaoke!.held.map((held) => [held.id, held.hold, held.why])).toEqual([['a3', 'stuck', 'unplayable'], ['a2', 'you', 'no_karaoke'], ['a1', 'waiting', 'changing']]);
    expect(dance!.held.map((held) => [held.id, held.hold, held.why])).toEqual([['b2', 'you', 'not_found'], ['b1', 'waiting', 'finding']]);
    // D-183: what only the operator can find is together on one list.
    expect([karaoke!.held[1]!.href, dance!.held[0]!.href, dance!.held[1]!.href]).toEqual(['#/dance-videos/find', '#/dance-videos/find', '#/dance-videos/check/b1/dance']);
    // D-170: the day's searches are used up: nobody is needed, and it says when it goes on.
    const later = factoryLine({ ...sources, repairs: { a1: 'no_searches', b1: 'no_searches' }, finds: [song('a1', [], { playable: false }), song('b1', [])] })!.stations;
    expect(later.slice(0, 2).map((station) => [station.held[0]!.hold, station.sign![0].join(' ')])).toEqual([['waiting', '1곡 오후 5시 뒤 이어서 함'], ['waiting', '1곡 오후 5시 뒤 이어서 함']]);
    expect(nodeOf(sources, 'karaoke').issues.map((issue) => [issue.name, issue.tone])).toEqual([['Song a2', 'warning'], ['Song a3', 'danger']]);
    expect(nodeOf({ ...sources, finds: [song('a1', [], { playable: false })] }, 'karaoke')).toMatchObject({ tone: 'primary', issues: [] });
  });
});

describe('one press for all stuck songs (D-168) [F-M12-63]', () => {
  const ONE = { solo: true } as const;
  it('takes what the screen can take further, the operator’s songs first; leaves out what is finished, waits for a person, is put off or has nothing left', () => {
    const songs = [
      song('silent', [find('a', ONE)], { playable: false }),
      song('toscan', [find('b', ONE)]),
      song('totime', [find('c', { ...ONE, verdict: '', sound: '' })]),
      song('guessed', [find('d', { ...ONE, verdict: '', sound: 'guess' })]),
      song('tolook', [find('e', { verdict: '', sound: '', look: null })]),
      song('nothing', [find('f', { verdict: '', sound: 'none', look: 'not_solo' })]),
      song('empty', []),
      song('putoff', [find('g', ONE)]),
      song('failed', [find('h', ONE)]),
      song('other', [find('i', ONE), find('j', { ...ONE, verdict: '', sound: '' })]),
    ];
    const attempt = (danceVideoId: string, songVideoId: string): LearnAttempt => ({ danceVideoId, songVideoId, title: '', status: 'review', reason: 'low_score', coverage: 0, triedAt: '' });
    const work = { items: [item(1, { songVideoId: 'guessed', status: 'held', reason: 'no_solo' }), item(2, { songVideoId: 'putoff', status: 'held', reason: 'operator' })], later: [] };
    expect(leftToDo(songs, { learned: [], links: {}, attempts: [attempt('h', 'failed'), attempt('i', 'other')], work })).toEqual(['guessed', 'toscan', 'totime', 'tolook', 'other']);
  });
});
