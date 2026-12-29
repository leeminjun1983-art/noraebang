import type { FindLook, ScanChecks } from '@gk/dance-coach';
import { judgeVideo, type GateFacts } from '@gk/dance-board';
import { judgeKaraoke, officialUpload, parseSongInfo, scoreSongMatch } from '@gk/search';
import { describe, expect, it } from 'vitest';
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

  it('a person’s word stands above the channel; a registered channel vouches until one of its videos was refused; names that only mention a company do not', () => {
    const fan = { title: '[KARAOKE] A - B', channel: 'twenarch' };
    expect([karaoke(fan), karaoke(fan, { said: true }), karaoke(fan, { registered: true }), karaoke(fan, { registered: true, spoiled: true })].map((gate) => gate.state)).toEqual(['unseen', 'pass', 'pass', 'unseen']);
    expect(karaoke({ title: 'A - B', channel: 'TJ노래방 공식 유튜브채널' }, { said: false })).toEqual({ state: 'refused', why: 'said_no' });
    expect(karaoke({ title: 'A - B', channel: '' })).toEqual({ state: 'unseen', why: 'not_read' });
    for (const channel of ['fans of TJ노래방', '일반인 노래방 라이브', 'Karaoke with me', '노래방']) expect([channel, karaoke({ title: 'A - B', channel }).state]).toEqual([channel, 'unseen']);
  });

  it('every dance of one person passes by its look; the dark stages minjun found scanned do not', () => {
    const wrong = answers.dances.filter((one) => (one.is === 'solo') !== (judgeVideo(seen(one)).state === 'pass'));
    expect(wrong.map((one) => [one.id, one.is])).toEqual([]);
    for (const id of ['2nmrha81rjw', 'Mel_K7fjGLA']) expect(judgeVideo(seen(answers.dances.find((one) => one.id === id)!))).toEqual({ state: 'refused', why: 'dark' });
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
});
