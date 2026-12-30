import { describe, expect, it } from 'vitest';
import { LEARNED_READER, type FindLook } from '@gk/dance-coach';
import { dutiesOf, factoryLine, good, liveFaults, LUCK, motionItems, songFaults, toScan, traceSong, type DanceFind, type FindSong, type LearnAttempt, type LearnedSummary, type SongLinkView } from '@gk/dance-board';
import { inLine, leftToDo, renewalsLeft, songsLeft, videosLeft } from '../../apps/admin/src/lib/learn/through';

const base: DanceFind = { danceVideoId: 'a', kind: 'dance', title: '', channelTitle: '', durationSec: 200, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 0, sections: [], sound: '', verdict: '', byProgram: false, reasons: [], note: '', solo: null, look: null, checks: null };
const alone = { pictures: 36, one: 1, many: 0, none: 0, dancers: 1, moving: true, body: 0.8, front: 0.8, sizeMedian: 0.6, sizeMin: 0.5, sizeMax: 0.7, sharp: 4, light: 120, tilt: 0, readSec: 12, cuts: 0 } as unknown as NonNullable<DanceFind['checks']>;
const read = (danceVideoId: string, extra: Partial<LearnedSummary> = {}): LearnedSummary => ({ danceVideoId, title: '', seconds: 200, coverage: 1, learnedAt: '', quality: { jitter: 2, switchesPerMin: 0, unclear: 0, dropped: 0, cutsPerMin: 0, reader: 99 } as unknown as LearnedSummary['quality'], ...extra });
const earlier = (danceVideoId: string) => read(danceVideoId, { quality: { ...read(danceVideoId).quality!, reader: 3 } });
const song = (finds: DanceFind[], more: Partial<FindSong> = {}): FindSong => ({ songVideoId: 's', title: 'Song', durationSec: 200, mvLooked: true, playable: true, ordinary: true, finds, ...more });
const link = (review: SongLinkView['review'] = '', timingConfirmed = false): SongLinkView => ({ songVideoId: 's', auto: true, title: '', timingConfirmed, review });
interface State { song: FindSong; learned: LearnedSummary[]; links: Record<string, SongLinkView[]>; attempts: LearnAttempt[] }
const state = (one: FindSong, more: Partial<Omit<State, 'song'>> = {}): State => ({ song: one, learned: [], links: {}, attempts: [], ...more });
const dutyOf = (now: State) => dutiesOf(now.song, motionItems([now.song], now.learned, now.links, now.attempts))[0];

describe('one judgement of what is next, and who does it (D-200) [F-M12-89]', () => {
  it('a dance that was scanned well but taken off the motion review belongs to nobody no longer: another one is taken, or searched for', () => {
    const scanned = { ...base, danceVideoId: 'eleven', verdict: 'use' as const, solo: false, look: '' as const, checks: alone };
    const only = state(song([scanned]), { learned: [read('eleven')], links: { eleven: [link('wait')] } });
    expect(dutyOf(only)).toEqual({ who: 'server', step: 'solo', videoId: '' });
    expect(dutyOf({ ...only, song: song([scanned, { ...base, danceVideoId: 'other' }]) })).toEqual({ who: 'laptop', step: 'look', videoId: 'other' });
    // Nobody said anything: it goes to visitors, as the scan followed one person.
    expect(dutyOf({ ...only, song: song([{ ...scanned, solo: null }]) })).toEqual({ who: 'server', step: 'finish', videoId: 'eleven' });
    // One that is given back to the operator, or gone into another dance, is not waited for.
    expect(dutyOf({ ...only, song: song([{ ...scanned, solo: true }]), links: { eleven: [link('back')] } })).toMatchObject({ who: 'person', step: 'back' });
    expect(dutyOf({ ...only, song: song([{ ...scanned, solo: true }]), learned: [read('eleven', { mergedInto: 'x' })] })).toMatchObject({ who: 'server', step: 'solo' });
  });

  it('what was laid aside as late is not waited for any more, whatever it was about', () => {
    const next = { ...base, danceVideoId: 'next' };
    for (const find of [{ ...base }, { ...base, look: '' as const, checks: alone }, { ...base, solo: true, verdict: 'use' as const }, { ...base, solo: true, sound: 'guess' as const }]) {
      expect(dutyOf(state(song([find, next])))?.videoId).toBe('a');
      expect(dutyOf(state(song([{ ...find, aside: true }, next])))?.videoId).toBe('next');
    }
    const finished = state(song([{ ...base, solo: true, verdict: 'use', aside: true }]), { learned: [read('a')], links: { a: [link()] } });
    expect(dutyOf(finished)).toMatchObject({ who: 'server', step: 'dance' });
    const film = { ...base, danceVideoId: 'film', kind: 'mv' as const };
    const shown = (mv: DanceFind) => state(song([{ ...base, solo: true, verdict: 'use' }, mv]), { learned: [read('a')], links: { a: [link('', true)] } });
    expect(dutyOf(shown(film))).toEqual({ who: 'laptop', step: 'time_mv', videoId: 'film' });
    expect(dutyOf(shown({ ...film, aside: true }))).toBeUndefined();
  });

  it('a dance visitors have that was scanned an earlier way is scanned again by itself, after its music video, and once only if it gets no better (D-214)', () => {
    const film = { ...base, danceVideoId: 'film', kind: 'mv' as const };
    const own = { ...base, solo: true, verdict: 'use' as const };
    const shown = (finds: DanceFind[], learned = earlier('a')) => state(song(finds), { learned: [learned], links: { a: [link('', true)] } });
    const renew = { who: 'laptop', step: 'renew', videoId: 'a' };
    expect(dutyOf(shown([own]))).toEqual(renew);
    expect(dutyOf(shown([own, film]))).toMatchObject({ step: 'time_mv' });
    expect(dutyOf(shown([{ ...own, aside: true }]))).toBeUndefined();
    expect(dutyOf(shown([own], read('a')))).toBeUndefined();
    const now = shown([own]);
    expect(renewalsLeft([now.song], now)).toEqual([{ duty: renew, item: expect.objectContaining({ key: 's>a' }) }]);
    // Not taken for a music video, but counted for "작업 시작".
    expect(videosLeft([now.song], now)).toEqual([]);
    expect([...songsLeft([now.song], { ...now, work: { items: [], later: [] } })]).toEqual(['s']);
  });

  it('the live board and the laptop say the same as it, for every state of a song; no song is without an owner; each reaches its end [F-M12-90]', () => {
    const videos: DanceFind[] = [];
    for (const look of [null, '', 'body_hidden', 'not_solo', 'no_dancer', 'unread'] as Array<FindLook | null>)
      for (const sound of ['', 'sure', 'guess', 'none'] as const)
        for (const verdict of ['', 'use', 'drop'] as const)
          for (const solo of [null, true, false]) for (const more of [{}, { fit: 'short' as const }, { group: true }, { aside: true }]) videos.push({ ...base, look, checks: look === null || look === 'unread' ? null : alone, sound, verdict, solo, ...more });
    const scans: Array<Partial<Omit<State, 'song'>>> = [
      {},
      { attempts: [{ danceVideoId: 'a', songVideoId: 's', title: '', status: 'review', reason: 'low_score', coverage: 0, triedAt: '' }] },
      { learned: [read('a')], links: { a: [link()] } },
      { learned: [read('a')] },
      { learned: [read('a', { coverage: 0.2 })], links: { a: [link()] } },
      { learned: [read('a')], links: { a: [link('scan')] } },
      { learned: [read('a')], links: { a: [link('poor')] } },
      { learned: [read('a')], links: { a: [link('back')] } },
      { learned: [read('a')], links: { a: [link('wait', true)] } },
      { learned: [earlier('a')], links: { a: [link('wait', true)] } },
      { learned: [read('a', { mergedInto: 'b' })], links: { a: [link()] } },
    ];
    const work = { items: [], later: [] };
    const wrong: string[] = [];
    let states = 0;
    for (const find of videos)
      for (const scan of scans)
        for (const other of [[], [{ ...base, danceVideoId: 'b' }]]) {
          states += 1;
          const now = state(song([find, ...other]), scan);
          const items = motionItems([now.song], now.learned, now.links, now.attempts);
          const duties = dutiesOf(now.song, items);
          const shown = items.some((item) => item.state === 'shown');
          const line = factoryLine({ work, finds: [now.song], learned: now.learned, links: now.links, attempts: now.attempts, repairs: duties[0]?.who === 'server' && duties[0].step !== 'finish' && !shown ? { s: 'queued' } : {}, problems: [], running: [] })!;
          const held = line.stations.flatMap((station) => station.held);
          const laptop = leftToDo([now.song], { ...now, work }).length + videosLeft([now.song], now).length + renewalsLeft([now.song], now).length > 0;
          const say = (text: string) => wrong.push(`${text}: ${JSON.stringify([find.look, find.sound, find.verdict, find.solo, find.fit, find.group, find.aside, scans.indexOf(scan), other.length])}`);
          if (duties.length === 0 && !shown) say('nobody has it');
          if (laptop !== duties.some((duty) => duty.who === 'laptop')) say('the laptop thinks otherwise');
          // On the line exactly while the server or the laptop has something to do. D-214: a dance that is scanned again stays in the store meanwhile.
          if ((held.length > 0) !== duties.some((duty) => duty.who !== 'person' && duty.step !== 'renew')) say('the live board says otherwise');
          if (held.some((one) => one.why === 'finish') !== (duties[0]?.step === 'finish')) say('finished by itself, or not');
          for (const luck of LUCK) {
            const { end, steps } = traceSong(now, luck);
            if (end === 'lost' || end === 'circle' || (luck === good && end !== 'done' && !(scan.links?.a?.[0]?.review === 'back'))) say(`${end} after ${steps.slice(-4).join(' > ')}`);
          }
        }
    expect(states).toBeGreaterThan(17_000);
    expect(wrong.slice(0, 15)).toEqual([]);
    expect(wrong).toHaveLength(0);
  });
});

describe('the check of the real songs (D-201, D-203) [F-M12-94]', () => {
  it('a song that reaches its end has no fault; what the clock laid aside unseen and an old window have', () => {
    expect(songFaults(state(song([{ ...base, danceVideoId: 'one' }])))).toEqual([]);
    const songs = [song([{ ...base, danceVideoId: 'unseen' }, { ...base, danceVideoId: 'seen', look: 'not_solo' }])];
    expect(liveFaults(songs, [{ songVideoId: 's', danceVideoId: 'unseen', step: 'look' }, { songVideoId: 's', danceVideoId: 'seen', step: 'look' }], [])).toEqual([expect.stringContaining('unseen')]);
    expect(liveFaults([], [], [{ step: 'dance', name: '' }])).toEqual([]);
    expect(liveFaults([], [], [{ step: 'dance', name: '', old: true }])).toHaveLength(1);
    // D-219: that one takes up the new version by itself.
    expect(liveFaults([], [], [{ step: 'dance', name: '', old: true, renews: true }])).toEqual([]);
  });

  it('a video that the gate refuses is not scanned again, whatever scan it had, also when its song is opened anew; one person goes first (D-238)', () => {
    // 뱅뱅뱅 on 30 December: one person seen from behind, scanned before, and a duo that was to be scanned (D-240: neither is).
    const looked = (more: object) => ({ ...alone, one: 0.4, many: 0.6, dancers: 2, height: 0.6, cutsPerMin: 0, seconds: 0, ...more }) as unknown as NonNullable<DanceFind['checks']>;
    const several = { ...base, verdict: 'use' as const, byProgram: true, solo: true, said: false, look: 'not_solo' as const, scanned: true };
    const mirror = { ...several, danceVideoId: 'mirror', sound: 'sure' as const, look: '' as const, checks: looked({ one: 1, many: 0, dancers: 1, back: 0.75 }) };
    const duo = { ...several, danceVideoId: 'duo', sound: 'guess' as const, checks: looked({ back: 0 }) };
    const low = (id: string) => earlier(id);
    const now = state(song([mirror, duo]), { learned: [low('mirror'), low('duo')].map((one) => ({ ...one, coverage: 0.4 })), links: { mirror: [link()], duo: [link('wait')] } });
    const own = motionItems([now.song], now.learned, now.links, now.attempts);
    expect(toScan(own, new Set())).toEqual([]);
    expect(dutyOf(now)).toMatchObject({ who: 'server', step: 'solo' });
    // Read well, it is not given to visitors either.
    const well = { ...now, learned: [read('mirror'), low('duo')].map((one, index) => (index ? { ...one, coverage: 0.4 } : one)) };
    expect(dutyOf(well)).toMatchObject({ who: 'server', step: 'solo' });
    const single = { ...base, danceVideoId: 'single', verdict: 'use' as const, solo: true, look: '' as const, checks: alone, sound: 'sure' as const };
    const both = { ...now, song: song([duo, single]) };
    expect(toScan(motionItems([both.song], both.learned, both.links, both.attempts), new Set()).map((item) => item.find.danceVideoId)).toEqual(['single']);
  });

  it('a poor scan made before it was known that one person dances is read once more, the right way; no better, or of several: another video (D-240)', () => {
    // SO BAD: read as a group because of a teddy bear. Liar Liar: marked down for a dancer who "changed".
    const poor = (quality: object, find: Partial<DanceFind> = {}, review?: 'poor') => state(song([{ ...base, danceVideoId: 'a', verdict: 'use', byProgram: true, solo: true, sound: 'sure', look: '', checks: alone, ...find }]), { learned: [{ ...earlier('a'), coverage: 0.7, quality: { ...earlier('a').quality!, reader: LEARNED_READER, ...quality } }], links: { a: [link(review)] } });
    const crowd = { crowd: 2, mixed: 1, picked: 1 };
    for (const quality of [crowd, { switchesPerMin: 3.4 }]) expect(dutyOf(poor(quality))).toEqual({ who: 'laptop', step: 'scan', videoId: 'a' });
    // Counted while dolls were people: looked at first.
    expect(dutyOf(poor(crowd, { look: 'not_solo', checks: { ...alone, dancers: 2, moving: undefined } }))).toEqual({ who: 'laptop', step: 'look', videoId: 'a' });
    for (const spent of [poor({ switchesPerMin: 3.4, alone: 1 }), poor({ switchesPerMin: 0 }), poor(crowd, {}, 'poor'), poor(crowd, { look: 'not_solo' })]) expect(dutyOf(spent)).toMatchObject({ who: 'server', step: 'solo' });
  });

  it('songs that nobody scanned yet come before those scanned already, also in a window that starts anew; then the one scanned the longest ago; what the operator just put in is first (D-238)', () => {
    const named = (id: string, more: Partial<DanceFind> = {}): FindSong => ({ ...song([{ ...base, danceVideoId: `${id}-next`, ...more }]), songVideoId: id, title: id });
    const songs = ['old', 'older', 'failed', 'fresh', 'fresh2', 'asked'].map((id) => named(id));
    const to = (id: string): SongLinkView => ({ ...link(), songVideoId: id });
    const read1 = { learned: [read('x', { learnedAt: '2026-12-30T03:00:00Z' }), read('y', { learnedAt: '2026-12-30T01:00:00Z' })], links: { x: [to('old')], y: [to('older')] }, attempts: [{ danceVideoId: 'z', songVideoId: 'failed', title: '', status: 'review', reason: 'low_score', coverage: 0, triedAt: '2026-12-30T02:00:00Z' } as LearnAttempt] };
    const item = (id: number, songVideoId: string, more = {}) => ({ id, songVideoId, name: '', sourceVideoId: '', priority: 3 as const, status: 'waiting' as const, reason: '' as const, searched: true, scanned: true, done: false, ...more });
    const work = { items: [item(1, 'old'), item(2, 'failed'), item(3, 'older'), item(9, 'asked', { priority: 1, searched: false })], later: [] };
    const line = (more = {}, one = { taken: new Set<number>(), gone: new Set<string>() }) => inLine(songs, { ...read1, work: { ...work, ...more } }, one).map((turn) => `${turn.id ?? '-'} ${turn.songVideoId}`);
    expect(line()).toEqual(['9 asked', '- fresh', '- fresh2', '3 older', '2 failed', '1 old']);
    expect(line({}, { taken: new Set([9, 3]), gone: new Set(['asked', 'fresh', 'older']) })).toEqual(['- fresh2', '2 failed', '1 old']);
    // Another window is at it; and a link given for a song scanned before puts it first again.
    expect(line({ elsewhere: ['fresh', 'older'] })).toEqual(['9 asked', '- fresh2', '2 failed', '1 old']);
    expect(line({ items: [item(1, 'old', { asked: true }), item(3, 'older')] })[0]).toBe('1 old');
  });
});
