import { describe, expect, it } from 'vitest';
import { hashSection } from '../../apps/admin/src/lib/focus';
import { factoryLine, factorySummary, faultCounts, type DanceFind, type FindSong, type LearnAttempt, type LearnedSummary } from '@gk/dance-board';
import type { WorkItem } from '../../apps/admin/src/lib/learn/work';
import { fittedText, SMALLEST, tankLevel } from '../../apps/admin/src/lib/board';
import { leftToDo, videosLeft } from '../../apps/admin/src/lib/learn/through';
import { buildMap, countIssues, type MapSources } from '../../apps/admin/src/lib/map';

/** D-231: looked at, one person dances. */
const ONE_SEEN: Partial<DanceFind> = { checks: { pictures: 36, one: 1, many: 0, none: 0, dancers: 1, moving: true, body: 1, height: 0.6, light: 130, contrast: 60, front: 0.9, diagonal: 0.1, side: 0, back: 0, covered: 0, sharp: 5, pixelsW: 1280, pixelsH: 720, cutsPerMin: 0, seconds: 12 } };
const find = (danceVideoId: string, extra: Partial<DanceFind> = {}): DanceFind => ({ danceVideoId, kind: 'dance', title: '', channelTitle: '', durationSec: 200, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 0, sections: [], sound: 'sure', verdict: 'use', byProgram: true, reasons: [], note: '', solo: null, look: '', checks: null, official: true, ...ONE_SEEN, ...extra });
const song = (songVideoId: string, finds: DanceFind[], extra: Partial<FindSong> = {}): FindSong => ({ songVideoId, title: `Song ${songVideoId}`, durationSec: 200, mvLooked: true, playable: true, ordinary: true, finds, ...extra });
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
  problems: [],
  visitors: { dance: true, microphone: true, ads: false, skin: 'premium-dark' },
  running: [],
};
const nodeOf = (sources: MapSources, id: string) => buildMap(sources).flatMap((lane) => lane.nodes).find((node) => node.id === id)!;

describe('the site map of the dashboard (D-148) [F-M14-07]', () => {
  it('the factory writes nothing smaller than 12: a text too long loses its remark at the end, then is cut', () => {
    expect(fittedText('노래방 영상', 120, 19)).toMatchObject({ text: '노래방 영상', fontSize: 19 });
    expect(fittedText('쓸 수 있는 1인 안무 못 찾음, 링크 필요', 168, 14).text).toBe('쓸 수 있는 1인 안무 못 찾음');
    expect(fittedText('Rooms (TV, remotes and more)', 128, 16).text).toBe('Rooms');
    expect(fittedText('노래방영상검수에서채널을등록하세요', 100, 14).text).toMatch(/^노래방영.*…$/);
    for (const text of ['Rooms (TV, remotes)', 'no solo dance that does was found: paste a link', '일반 반주 못 찾음, 링크 필요']) expect(fittedText(text, 128, 16).fontSize, text).toBeGreaterThanOrEqual(SMALLEST);
  });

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
    const held = Object.fromEntries(line.stations.flatMap((station) => station.held.map((one) => [one.id, `${station.id} ${one.href}`])));
    expect(held).toEqual({
      new: 'dance #/dance-videos/check/new/dance',
      hear: 'timing #/dance-videos/check/hear/dance',
      time: 'timing #/dance-videos/check/time/dance',
      scan: 'scan #/dance/scan/s1',
      // One of its videos could not be read, but the next one takes its turn by itself (D-187).
      two: 'scan #/dance/two/w2',
      good: 'check #/dance/good/g1',
    });
    // D-193: what the program cannot go on with is in the review store, with what is missing.
    expect(line.review.map((one) => [one.id, one.faults[0]!.text[0], one.href])).toEqual([
      ['mute', '재생 안 됨', '#/dance-videos/check/mute/dance'],
      ['lost', '못 찾음', '#/dance-videos/check/lost/dance'],
      ['fail', '동작 못 읽음', '#/dance/fail/f1'],
    ]);
    // D-245: without a music video it is finished all the same, and says so.
    expect(line.products.map((one) => [one.id, one.parts.mv, one.film![0], one.href])).toEqual([['done', 'missing', '맞는 뮤직비디오 못 찾음', '#/dance-songs']]);
  });

  it('[F-M12-119] finished means checked: a dance that may be two people, or has two starts, is no finished set (D-237)', () => {
    const line = (quality: object, link: object, timed: object = {}) =>
      factoryLine({
        ...fine,
        work: { items: [], later: [] },
        finds: [song('done', [find('d1', { solo: true, sound: 'sure', byProgram: true, offsetSec: -0.85, ...timed }), find('m1', { kind: 'mv', sound: 'sure' })])],
        learned: [{ ...read('d1'), quality: { ...read('d1').quality!, ...quality } }],
        links: { d1: [{ songVideoId: 'done', auto: true, title: '', timingConfirmed: true, offsetSec: -0.8, review: 'wait', ...link }] },
        attempts: [],
      })!;
    const why = (...of: Parameters<typeof line>) => [line(...of).products.length, line(...of).review[0]?.faults[0]?.text[0]];
    expect(why({}, {})).toEqual([1, undefined]);
    expect(why({ crowd: 2, mixed: 0 }, {})).toEqual([1, undefined]);
    expect(why({ crowd: 2, mixed: 1 }, {})).toEqual([0, '춤이 한 사람의 것인지, 또렷한지 확인 안 됨']);
    expect(why({ crowd: 2 }, {})).toEqual([0, '춤이 한 사람의 것인지, 또렷한지 확인 안 됨']);
    expect(why({}, { offsetSec: 14.8 })).toEqual([0, '춤 시작 시간이 두 가지로 적혀 있음']);
    // A person looked at it and said that it is right.
    expect(why({}, { offsetSec: 14.8, review: '' })).toEqual([1, undefined]);
  });

  it('the counts add up: every song is on the line or in one of the stores', () => {
    const line = factoryLine(sources)!;
    const held = line.stations.reduce((sum, station) => sum + station.held.length, 0);
    expect(held + line.review.length + line.products.length).toBe(line.total);
    expect(line.stations.map((station) => station.passed)).toEqual([9, 7, 5, 2, 1, 0]);
    expect(line.stations.map((station) => station.tone)).toEqual(['neutral', 'primary', 'primary', 'primary', 'primary', 'neutral']);
  });

  it('told outside in numbers, with the same counts, signs and reasons (D-195) [F-M14-16]', () => {
    const running = [{ step: 'timing' as const, name: 'Song time' }];
    const line = factoryLine({ ...sources, running })!;
    const told = factorySummary(line, running);
    expect(told).toMatchObject({ running: true, working: [{ step: 'timing', song: 'Song time' }], songs: { total: 10, waiting: 6, products: 1, review: 3 } });
    expect(told.stations.map(({ id, state, passed, waiting }) => [id, state, passed, waiting])).toEqual([['karaoke', 'idle', 9, 0], ['dance', 'queued', 7, 1], ['timing', 'running', 5, 2], ['scan', 'queued', 2, 2], ['check', 'queued', 1, 1], ['mv', 'idle', 0, 0]]);
    expect(told.reviewReasons.map(({ text, songs }) => `${text} ${songs}`)).toEqual(['재생 안 됨 1', '못 찾음 1', '동작 못 읽음 1']);
    const still = factorySummary(factoryLine(sources)!, []);
    expect(still.running).toBe(false);
    expect(still.stations[2]).toMatchObject({ title: '시간 맞추기', state: 'stopped', song: '', reason: '2곡 전원 켜기를 기다림' });
  });

  it('a machine runs only while a program says so; else it stands still and says why (D-166)', () => {
    const states = (from: MapSources) => factoryLine(from)!.stations.map((station) => station.state);
    // Songs have passed, nothing works: all stand still.
    expect(states(sources)).toEqual(['idle', 'stopped', 'stopped', 'stopped', 'stopped', 'idle']);
    expect(factoryLine(sources)!.stations.map((station) => station.sign![0].join(' '))).toEqual(['들어온 노래 없음', '1곡이 작업 목록에 없음', '2곡 전원 켜기를 기다림', '2곡 전원 켜기를 기다림', '1곡 저절로 완료할 차례', '들어온 노래 없음']);
    const timing = factoryLine({ ...sources, running: [{ step: 'timing', name: 'Song time' }] })!.stations;
    // D-193: one window does everything in turn: the others wait for their turn.
    expect(timing.map((station) => station.state)).toEqual(['idle', 'queued', 'running', 'queued', 'queued', 'idle']);
    expect(timing[2]).toMatchObject({ now: 'Song time', tone: 'success', sign: null });
    // The review of karaoke videos is no machine of this line.
    expect(states({ ...sources, running: [{ step: 'review', name: '' }] })).not.toContain('running');
    // Everything through: idle, not stopped. Not heard: never said to run or to stand still.
    expect(states({ ...sources, finds: [song('done', [find('d1', { solo: true })])], learned: [read('d1')], links: { d1: linked('done', true) }, attempts: [] })).toEqual(Array(6).fill('idle'));
    expect(states({ ...sources, running: null })).toEqual(Array(6).fill('unread'));
  });

  it('the sign counts the same songs as the bin under it, also when their reasons differ (D-166)', () => {
    const dance = factoryLine({ ...fine, finds: [song('new', []), song('next', [])], work: { items: [item(1, { songVideoId: 'next' })], later: [] } })!.stations[1]!;
    expect([dance.held.length, dance.sign![0].join(' ')]).toEqual([2, '2곡 기다림 이유 여러 가지']);
  });

  it('a song without a dance says whether the power would take it up (D-166)', () => {
    const line = (work: MapSources['work']) => factoryLine({ ...fine, finds: [song('new', [])], work })!;
    const sign = (work: MapSources['work']) => line(work).stations[1]!.sign![0].join(' ');
    expect(sign({ items: [], later: [] })).toBe('1곡이 작업 목록에 없음');
    expect(sign({ items: [item(1, { songVideoId: 'new' })], later: [] })).toBe('1곡 전원 켜기를 기다림');
    expect(sign({ items: [], later: [{ songVideoId: 'new', title: '', videos: 1 }] })).toBe('1곡 전원 켜기를 기다림');
    expect(line({ items: [item(1, { songVideoId: 'new', status: 'held', reason: 'operator' })], later: [] }).review[0]!.faults[0]!.text[0]).toBe('직접 미뤄 둠');
  });

  it('a whole set is packed, with its music video or without; with another part missing or weak it goes to the review store (D-193, D-245) [F-M12-84]', () => {
    const mv = (extra: Partial<DanceFind> = {}) => find('m1', { kind: 'mv', look: null, ...extra });
    const line = (video: DanceFind[], { mvLooked = true, review = 'wait', dance = {}, problems = [] as NonNullable<MapSources['problems']> }: { mvLooked?: boolean; review?: 'wait' | ''; dance?: Partial<DanceFind>; problems?: NonNullable<MapSources['problems']> } = {}) =>
      factoryLine({ ...fine, finds: [song('one', [find('d1', { solo: true, ...dance }), ...video], { mvLooked })], learned: [{ ...read('d1'), quality: { ...read('d1').quality!, reader: 99 } }], links: { d1: [{ ...linked('one', true)[0]!, review }] }, problems })!;
    const where = (from: ReturnType<typeof line>) => (from.products[0] ? 'product' : from.review[0] ? `review: ${from.review[0].faults.map((fault) => fault.text[0]).join(', ')}` : `mv: ${from.stations[5]!.held[0]!.text[0]}`);
    expect(line([mv()]).products).toMatchObject([{ id: 'one', shown: true, faults: [], parts: { karaoke: 'ok', mv: 'ok', dance: 'ok' } }]);
    // D-245: whatever there is about the music video, the song is finished; what is open is said, and the program goes on with it where it can.
    const film = (from: ReturnType<typeof line>) => [where(from), from.waiting, from.products[0]?.parts.mv, from.products[0]?.film?.[0], from.stations[5]!.held.length];
    expect(film(line([mv()]))).toEqual(['product', 0, 'ok', undefined, 0]);
    expect(film(line([], { mvLooked: false }))).toEqual(['product', 0, 'missing', '뮤직비디오 찾을 차례', 1]);
    expect(film(line([mv({ verdict: '', sound: '' })]))).toEqual(['product', 0, 'missing', '뮤직비디오 맞출 차례', 1]);
    expect(film(line([mv({ sound: 'guess' })]))).toEqual(['product', 0, 'weak', '뮤직비디오 시작 시간을 다시 들을 차례', 1]);
    expect(film(line([]))).toEqual(['product', 0, 'missing', '맞는 뮤직비디오 못 찾음', 0]);
    expect(film(line([mv({ verdict: '', sound: 'none' })]))).toEqual(['product', 0, 'missing', '뮤직비디오 시간을 못 맞춤', 0]);
    expect(film(line([mv({ sound: 'guess', heardWhole: true })]))).toEqual(['product', 0, 'weak', '뮤직비디오 시작 시간이 짐작', 0]);
    // A dance whose start is still to be heard is not finished, also while its music video is timed first.
    const first = line([mv({ verdict: '', sound: '' })], { dance: { sound: 'guess' } });
    expect([first.products, first.review, first.waiting, first.stations[2]!.held.length, first.stations[5]!.held.length]).toEqual([[], [], 1, 1, 0]);
    expect(where(line([mv({ sound: 'guess', byProgram: false })]))).toBe('product');
    // The dance: doubtful until the operator said that it is right; what the operator found wrong stays.
    const wrong = (by: 'program' | 'person', problem: 'motion_arm' | 'dance_many' = 'motion_arm') => [{ songVideoId: 'one', danceVideoId: 'd1', problem, by, tries: 0 }];
    // D-199: joints read unsurely for a moment are in every scan, and counted in its score already.
    expect(where(line([mv()], { problems: wrong('program') }))).toBe('product');
    expect(where(line([mv()], { problems: wrong('program', 'dance_many') }))).toBe('review: 춤 영상이 의심됨, 확인 필요');
    expect(where(line([mv()], { problems: wrong('program', 'dance_many'), review: '' }))).toBe('product');
    expect(where(line([mv()], { problems: wrong('person'), review: '' }))).toBe('review: 춤에 문제가 있다고 표시됨');
    // D-199: a guessed start of the dance is heard once more before anybody is asked.
    const again = line([mv()], { dance: { sound: 'guess' } });
    expect([again.review, again.products, again.stations[2]!.held.map((one) => one.text[0])]).toEqual([[], [], ['춤 시작 시간을 다시 들을 차례']]);
    expect(where(line([mv()], { dance: { sound: 'guess', byProgram: false } }))).toBe('product');
    const both = line([mv({ sound: 'guess', heardWhole: true })], { dance: { sound: 'guess', heardWhole: true } });
    expect(both.review[0]).toMatchObject({ shown: true, parts: { karaoke: 'ok', mv: 'weak', dance: 'weak' } });
    expect(faultCounts(both.review).map((fault) => fault.songs)).toEqual([1]);
  });

  it('the run takes up the music video of a song that has its dance, once there is one to time (D-193) [F-M12-84]', () => {
    const video = (sound: DanceFind['sound'], verdict: DanceFind['verdict'] = '') => find(`m-${sound}-${verdict}`, { kind: 'mv', sound, verdict });
    const songs = [song('time', [find('a', { solo: true }), video('')]), song('guess', [find('b', { solo: true }), video('guess')]), song('has', [find('c', { solo: true }), video('sure', 'use')]), song('none', [find('d', { solo: true }), video('none')]), song('open', [find('e', { solo: true }), video('')])];
    const links = Object.fromEntries(['a', 'b', 'c', 'd'].map((id, i) => [id, linked(songs[i]!.songVideoId, true)]));
    expect(videosLeft(songs, { learned: ['a', 'b', 'c', 'd'].map(read), links, attempts: [] }).map((one) => one.songVideoId)).toEqual(['time', 'guess']);
    // D-199: the dance with a guessed start too, once.
    const doubted = (heardWhole: boolean) => videosLeft([song('dance', [find('a', { solo: true, sound: 'guess', heardWhole }), video('sure', 'use')])], { learned: [read('a')], links: { a: linked('dance', true) }, attempts: [] }).length;
    expect([doubted(false), doubted(true)]).toEqual([1, 0]);
  });

  it('nothing on the list, or not read: no machine is shown as fine', () => {
    expect(factoryLine({ ...fine, finds: [] })!.stations.every((station) => station.tone === 'neutral')).toBe(true);
    for (const part of ['finds', 'learned', 'links', 'attempts']) expect(factoryLine({ ...sources, [part]: null })).toBeNull();
  });

  it('tanks: how much is left or done, and none for what is not counted or not read', () => {
    expect([tankLevel('search', fine), tankLevel('review', fine), tankLevel('pronunciation', fine), tankLevel('search', { ...fine, search: null })]).toEqual([0.9, 1, null, null]);
  });

  it('switches of the visitors: on, off, and the skin by its name', () => {
    expect([nodeOf(fine, 'microphone').value[1], nodeOf(fine, 'ads').value[1], nodeOf(fine, 'ads').tone, nodeOf(fine, 'skins').value[1]]).toEqual(['On', 'Off', 'neutral', 'Premium Dark']);
  });

});

describe('stuck songs that are put right by themselves (D-168) [F-M12-63]', () => {
  const sources: MapSources = { ...fine, finds: [song('a1', [], { playable: false }), song('a2', [], { playable: false }), song('a3', [], { playable: false }), song('b1', []), song('b2', [])], repairs: { a1: 'queued', a2: 'given_up', b1: 'queued', b2: 'given_up' } };
  it('one the server will change waits for its turn; only one it could not change is for the operator', () => {
    const line = factoryLine(sources)!;
    const [karaoke, dance] = line.stations;
    expect([karaoke!.held, dance!.held].map((held) => held.map((one) => [one.id, one.why]))).toEqual([[['a1', 'changing']], [['b1', 'finding']]]);
    // D-183: what only the operator can find is together on one list.
    expect(line.review.map((one) => [one.id, one.href])).toEqual([['a2', '#/dance-videos/find'], ['a3', '#/dance-videos/check/a3/dance'], ['b2', '#/dance-videos/find']]);
    // D-170: the day's searches are used up: nobody is needed, and it says when it goes on.
    const later = factoryLine({ ...sources, repairs: { a1: 'no_searches', b1: 'no_searches' }, finds: [song('a1', [], { playable: false }), song('b1', [])] })!.stations;
    expect(later.slice(0, 2).map((station) => station.sign![0].join(' '))).toEqual(['1곡 오후 5시 뒤 이어서 함', '1곡 오후 5시 뒤 이어서 함']);
    expect(nodeOf(sources, 'karaoke').issues.map((issue) => [issue.name, issue.tone])).toEqual([['Song a2', 'warning'], ['Song a3', 'danger']]);
    expect(nodeOf({ ...sources, finds: [song('a1', [], { playable: false })] }, 'karaoke')).toMatchObject({ tone: 'primary', issues: [] });
  });
});

describe('songs without the ordinary backing track (D-194) [F-M14-15]', () => {
  it('wait at the first machine to be changed, or say that none was found; they are not told to be fine', () => {
    const sources: MapSources = { ...fine, finds: [song('a1', [], { ordinary: false }), song('a2', [], { ordinary: false })], repairs: { a1: 'queued', a2: 'given_up' } };
    const line = factoryLine(sources)!;
    expect(line.stations[0]!.held.map((one) => [one.id, one.text[0]])).toEqual([['a1', '일반 반주로 바꿀 차례']]);
    expect(line.review.map((one) => [one.id, one.faults[0]!.text[0]])).toEqual([['a2', '일반 반주 못 찾음, 링크 필요']]);
    expect(nodeOf(sources, 'karaoke').issues.map((issue) => issue.text[0])).toEqual(['일반 반주를 못 찾음, 링크 필요']);
  });
});

describe('one press for all stuck songs (D-168) [F-M12-63]', () => {
  const ONE = { solo: true } as const;
  it('takes what the screen can take further, the operator’s songs first; leaves out what is finished, waits for a person, is put off or has nothing left', () => {
    const songs = [
      song('silent', [find('a', ONE)], { playable: false }),
      // D-194: the melody removed: not worked on until it has the ordinary backing track.
      song('nomelody', [find('k', ONE)], { ordinary: false }),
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
