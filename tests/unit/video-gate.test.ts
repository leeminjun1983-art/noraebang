import { probeVerdict, whoDances, type FindLook, type ScanChecks } from '@gk/dance-coach';
import { dutiesOf, givenLeft, isAlone, isUnfit, judgeVideo, motionItems, needsLook, nextForOne, repairNeed, type DanceFind, type FindSong, type GateFacts } from '@gk/dance-board';
import { judgeKaraoke, officialUpload, ownSteps, parseSongInfo, partialTitle, scoreSongMatch } from '@gk/search';
import { describe, expect, it } from 'vitest';
import counts from '../fixtures/dancer-count.json';
import answers from '../fixtures/video-answers.json';

/**
 * D-231 — the answer sheet: the videos that were on the list on 29 December 2026, with what they
 * really are (looked up one by one). A change of the gate that lets a wrong one through, or turns a
 * real one down, fails here before it is deployed.
 */
const video = (extra: Partial<GateFacts>): GateFacts => ({ kind: 'dance', verdict: '', byProgram: true, solo: null, look: null, checks: null, group: false, ...extra });
const seen = (one: { look: string; checks: unknown; group: boolean }) => video({ look: one.look as FindLook, checks: one.checks as ScanChecks, group: one.group });

describe('the gate and the answer sheet (D-231) [F-M12-110]', () => {
  const karaoke = (one: { title: string; channel: string }, more: { registered?: boolean; spoiled?: boolean; said?: boolean | null } = {}) => judgeKaraoke({ title: one.title, channelTitle: one.channel, registered: false, spoiled: false, said: null, ...more });

  it('of 86 karaoke videos every real one passes by itself, none of the fifteen wrong ones, and the unsure ones are held', () => {
    expect(answers.karaoke).toHaveLength(86);
    const passed = answers.karaoke.filter((one) => karaoke(one).state === 'pass');
    expect(passed.filter((one) => one.is !== 'karaoke').map((one) => one.title)).toEqual([]);
    expect(answers.karaoke.filter((one) => one.is === 'karaoke' && karaoke(one).state !== 'pass').map((one) => [one.channel, one.title])).toEqual([]);
    expect(answers.karaoke.filter((one) => one.is === 'wrong')).toHaveLength(15);
  });

  it('the makers’ videos pass again, not only KY’s (D-244)', () => {
    for (const channel of ['금영 노래방 공식 유튜브 채널', 'JWPlay 노래방', '싱잇 Singit', 'ZZang KARAOKE', '여기MR 노래방 Karaoke music', 'ASSA KARAOKE MAGICSING', '라라노래방LaLa Karaoke', '원곡노래방', '은성 반주기 공식 유튜브 채널']) expect([channel, karaoke({ title: 'A - B', channel }).state]).toEqual([channel, 'pass']);
    expect(karaoke({ title: '[Karaoke] A - B', channel: 'Yeong' }).state).toBe('unseen');
  });

  it('a person’s word stands above the channel; a registered channel vouches until one of its videos was refused; names that only mention a company do not', () => {
    const fan = { title: '[KARAOKE] A - B', channel: 'twenarch' };
    expect([karaoke(fan), karaoke(fan, { said: true }), karaoke(fan, { registered: true }), karaoke(fan, { registered: true, spoiled: true })].map((gate) => gate.state)).toEqual(['unseen', 'pass', 'pass', 'unseen']);
    expect(karaoke({ title: 'A - B', channel: 'TJ노래방 공식 유튜브채널' }, { said: false })).toEqual({ state: 'refused', why: 'said_no' });
    expect(karaoke({ title: 'A - B', channel: '' })).toEqual({ state: 'unseen', why: 'not_read' });
    for (const channel of ['fans of TJ노래방', '일반인 노래방 라이브', 'Karaoke with me', '노래방']) expect([channel, karaoke({ title: 'A - B', channel }).state]).toEqual([channel, 'unseen']);
  });

  it('every dance of one person passes by its look, once who moves was counted; the dark stages minjun found scanned do not', () => {
    // As they were written down before (D-240): held until they are looked at again, never let through wrongly.
    expect(answers.dances.filter((one) => judgeVideo(seen(one)).state !== 'unseen' && (one.is === 'solo') !== (judgeVideo(seen(one)).state === 'pass')).map((one) => one.id)).toEqual([]);
    const again = (one: (typeof answers.dances)[number]) => judgeVideo(video({ look: one.look as FindLook, checks: { ...one.checks, moving: true } as ScanChecks }));
    expect(answers.dances.filter((one) => (one.is === 'solo') !== (again(one).state === 'pass')).map((one) => [one.id, one.is])).toEqual([]);
  });

  it('of 50 real videos the look tells the 30 of one person from the 18 of several; dolls and posters are nobody (D-240) [F-M12-107]', () => {
    const told = counts.map((one) => {
      const samples = one.counts.flatMap((stretch, i) => [...stretch].map((people) => ({ people: Number(people), landmarks: null, cut: false, stretch: i })));
      return [one.id, probeVerdict(samples).reason === 'not_solo' ? 'several' : 'one'];
    });
    // A mirror that shows a second one as large is told as two: not scanned, as one seen from behind is not either. A relay is known by its title (`partialTitle`).
    expect(told.filter((_, i) => counts[i]!.is !== 'relay')).toEqual(counts.flatMap((one) => (one.is === 'relay' ? [] : [[one.id, one.is === 'one' ? 'one' : 'several']])));
    expect(partialTitle('[릴레이댄스] 아이즈원(IZ*ONE) - 라비앙로즈(La Vie en Rose)')).toBe(true);
    expect([counts.filter((one) => one.is === 'one').length, counts.filter((one) => one.is === 'one' && one.shapes > 1).length]).toEqual([30, 11]);
  });

  it('nobody looked: it does not pass, whatever its title and sound; what a person chose does', () => {
    expect(judgeVideo(video({ verdict: 'use' }))).toEqual({ state: 'unseen', why: 'not_looked' });
    expect(judgeVideo(video({ verdict: 'use', byProgram: false })).state).toBe('pass');
    expect(judgeVideo(video({ look: 'no_dancer' })).state).toBe('refused');
    expect(judgeVideo(video({ look: 'unread' })).state).toBe('refused');
  });

  it('music videos: the singer’s and the label’s own pass; somebody else’s is looked at, and a still picture is refused', () => {
    const official = (one: { channel: string; song: string }) => officialUpload(one.channel, parseSongInfo(one.song, '').artist);
    // The film of a member on the channel of her group is not told by the name: it is looked at first.
    expect(answers.musicVideos.filter((one) => official(one) !== (one.is === 'official')).map((one) => [one.channel, one.song])).toEqual([]);
    const film = (look: FindLook | null, checks: Partial<ScanChecks> | null) => judgeVideo(video({ kind: 'mv', look, checks: checks && ({ pictures: 36, one: 0, many: 0, cutsPerMin: 0, ...checks } as ScanChecks) }));
    expect(film(null, null)).toEqual({ state: 'unseen', why: 'not_looked' });
    expect(film('camera_cuts', { one: 0.4, many: 0.2, cutsPerMin: 20 })).toEqual({ state: 'pass', why: 'film' });
    expect(film('no_dancer', { pictures: 36 })).toEqual({ state: 'refused', why: 'still' });
    expect(film('no_dancer', null)).toEqual({ state: 'refused', why: 'still' });
    expect(film('unread', null)).toEqual({ state: 'refused', why: 'unread' });
  });

  it('another song of the singer is not taken because its name is in the singer’s (Liar Liar became "Oh My")', () => {
    const match = (title: string, songTitle: string, artist: string) => scoreSongMatch(title, { songTitle, artist })?.title ?? null;
    expect(match('OH MY GIRL (오마이걸) - Liar Liar', 'Oh My', '오마이걸')).toBeNull();
    expect(match('오마이걸(OH MY GIRL) - Liar Liar dance cover', 'Oh My', '오마이걸(OH MY GIRL)')).toBeNull();
    expect(match('OH MY GIRL (오마이걸) - Liar Liar', 'Liar Liar', '오마이걸')).toBe(8);
    expect(match('오마이걸 Oh My 안무', 'Oh My', '오마이걸')).toBe(4);
    // Songs that carry the singer's name, or stand before the singer in brackets.
    expect([match('IZNA - IZNA dance cover', 'IZNA', 'IZNA'), match('JENNIE - like JENNIE dance', 'like JENNIE', '제니(JENNIE)'), match('SOLO (제니) - dance cover', 'SOLO', '제니')]).toEqual([4, 10, 4]);
  });

  const find = (id: string, look: FindLook | null, checks: Partial<ScanChecks> | null, more: Partial<DanceFind> = {}): DanceFind => ({
    danceVideoId: id, kind: 'dance', title: id, channelTitle: '', durationSec: 180, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 0, sections: [], sound: 'sure',
    verdict: 'use', byProgram: true, reasons: [], note: '', solo: true, said: false, look, checks: checks && ({ pictures: 36, one: 1, many: 0, none: 0, dancers: 1, moving: true, body: 0.9, height: 0.46, light: 137, cutsPerMin: 0, ...checks } as ScanChecks), ...more,
  });
  const DUO = find('XcxAAwJBct4', 'not_solo', { one: 0.21, many: 0.79, dancers: 2 }, { group: true });
  const songWith = (...finds: DanceFind[]): FindSong => ({ songVideoId: 'song', title: 'song', durationSec: 180, mvLooked: true, playable: true, ordinary: true, finds });
  const next = (song: FindSong) => dutiesOf(song, motionItems([song], [], {}, []))[0];

  it('a duo is several people, also after the program sent it on, scanned it or somebody chose it to be watched; only a person’s word sends it to be scanned (D-235, D-240) [F-M12-110]', () => {
    expect([isAlone(DUO), isAlone({ ...DUO, solo: null }), isAlone({ ...DUO, scanned: true }), isAlone({ ...DUO, byProgram: false }), isAlone({ ...DUO, said: true })]).toEqual([false, false, false, false, true]);
    expect(judgeVideo(DUO)).toEqual({ state: 'refused', why: 'several' });
    // Counted: a word in the title makes it no group.
    expect(isAlone(find('one', '', {}, { group: true }))).toBe(true);
    expect(isAlone(find('one', '', {}, { solo: false }))).toBe(false);
  });

  it('nothing but the duo: the server looks for another dance; one that nobody looked at yet goes first (D-240) [F-M12-110]', () => {
    const fresh = find('JzLzUaVwsUI', null, null, { solo: null, single: true, sound: '', verdict: '' });
    expect(next(songWith(DUO, fresh))).toEqual({ who: 'laptop', step: 'look', videoId: 'JzLzUaVwsUI' });
    expect([nextForOne(songWith(DUO)), repairNeed(songWith(DUO)), next(songWith(DUO))]).toEqual([null, 'solo', { who: 'server', step: 'solo', videoId: '' }]);
    expect(isUnfit({ ...DUO, verdict: '', solo: null })).toBe(true);
  });

  it('the teddy bear of SO BAD was the second person: what was counted that way is looked at again, not refused (D-240) [F-M12-107]', () => {
    const { moving: _new, ...counted } = find('5XUhv-r60Yg', 'not_solo', { one: 0.8, many: 0.2, dancers: 2 }).checks!;
    const bear = find('5XUhv-r60Yg', 'not_solo', null, { checks: counted, solo: null, verdict: '', sound: '' });
    expect([whoDances(bear), needsLook(bear), isUnfit(bear), next(songWith(bear))]).toEqual(['unknown', true, false, { who: 'laptop', step: 'look', videoId: '5XUhv-r60Yg' }]);
    expect(next(songWith({ ...bear, look: '', checks: { ...counted, one: 1, many: 0, dancers: 1, moving: true } }))).toMatchObject({ step: 'time' });
  });

  /** One person before a mirror, seen from behind. Scanned on 30 December for 뱅뱅뱅, which was finished already. */
  const MIRROR = find('u7qMTX2gj1E', '', { body: 0.875, height: 0.646, light: 95, front: 0, diagonal: 0.25, back: 0.75 }, { title: '[다이어트댄스]_뱅뱅뱅_(빅뱅BigBang)/편집/쉬운/힙합/이지/댄스/몸풀이/남부현쌤' });
  it('one person seen from behind is not scanned by itself, scanned before or not (D-236, D-240) [F-M12-110]', () => {
    expect(judgeVideo(MIRROR)).toEqual({ state: 'refused', why: 'back' });
    expect([isAlone({ ...MIRROR, scanned: true }), nextForOne(songWith({ ...MIRROR, solo: null, verdict: '', sound: '' })), judgeVideo({ ...MIRROR, said: true }).state]).toEqual([false, null, 'pass']);
    expect(ownSteps(MIRROR.title, '뱅뱅뱅 (Bang Bang Bang) - 빅뱅(BIGBANG)')).toBe(true);
  });

  it('a finished song is gone on with only for a dance the operator gave and nobody scanned yet (D-236) [F-M12-110]', () => {
    const other = { ...find('other', '', {}), scanned: false };
    expect([givenLeft(null), givenLeft(songWith(other)), givenLeft(songWith({ ...other, given: true })), givenLeft(songWith({ ...other, given: true, scanned: true })), givenLeft(songWith({ ...other, given: true, verdict: 'drop' }))]).toEqual([false, false, true, false, false]);
  });
});
