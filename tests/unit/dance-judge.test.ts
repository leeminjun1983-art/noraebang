import type { ScanChecks } from '@gk/dance-coach';
import { describe, expect, it } from 'vitest';
import { nextForOne, type DanceFind, type FindSong } from '@gk/dance-board';
import { clockTenths, songCover, songMoment } from '../../apps/admin/src/lib/learn/cover';
import { judge, judgeSoFar } from '../../apps/admin/src/lib/learn/judge';

const good: ScanChecks = { pictures: 36, one: 1, many: 0, none: 0, dancers: 1, moving: true, body: 1, height: 0.6, light: 130, contrast: 60, front: 0.9, diagonal: 0.1, side: 0, back: 0, covered: 0, sharp: 5, pixelsW: 1280, pixelsH: 720, cutsPerMin: 0, seconds: 12 };
const behind: ScanChecks = { ...good, front: 0.1, diagonal: 0.1, back: 0.8 };
const find = (danceVideoId: string, extra: Partial<DanceFind> = {}): DanceFind => ({ danceVideoId, kind: 'dance', title: danceVideoId, channelTitle: '', durationSec: 180, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 0, sections: [], sound: '', verdict: '', byProgram: false, reasons: [], note: '', solo: null, look: null, checks: null, ...extra });
const song = (finds: DanceFind[]): FindSong => ({ songVideoId: 'song', title: 'song', durationSec: 180, mvLooked: true, playable: true, ordinary: true, finds });

describe('the verdict told beside the video that is chosen (D-190) [F-M12-79]', () => {
  it('says whether a video passes and why', () => {
    const level = (extra: Partial<DanceFind>) => judge(find('a', extra)).level;
    expect(level({})).toBe('open');
    expect(level({ look: '', checks: good })).toBe('pass');
    expect(level({ look: '', checks: good, sound: 'sure' })).toBe('pass');
    expect(level({ look: '', checks: good, sound: 'none' })).toBe('fail');
    expect(level({ look: 'not_solo', checks: { ...good, one: 0.3, many: 0.7 } })).toBe('fail');
    expect(level({ look: 'body_hidden', checks: good })).toBe('last');
    expect(level({ look: '', checks: behind })).toBe('fail');
    expect(judge(find('a', { look: '', checks: behind })).why[0]).toContain('뒷모습');
    // The operator's word goes before the look.
    expect(level({ look: 'not_solo', checks: { ...good, dancers: 9 }, solo: true, said: true })).toBe('pass');
    // The program marks what it scans the same way: that is nobody's word (D-231).
    expect(level({ look: 'not_solo', checks: { ...good, dancers: 9 }, solo: true })).toBe('fail');
    expect(level({ look: '', checks: good, verdict: 'drop' })).toBe('out');
    expect(judgeSoFar(find('a', { solo: true, sound: 'none' }), 'not_solo', good).level).toBe('fail');
  });

  it('[F-M12-107] says how many people dance, and what speaks against a group (D-225)', () => {
    const group = (extra: Partial<ScanChecks>) => judge(find('a', { look: 'not_solo', checks: { ...good, one: 0.3, many: 0.7, ...extra } }));
    expect(group({ dancers: 4 })).toMatchObject({ level: 'fail', why: ['4명이 춤춤, 한 명이 추는 영상만 씀', expect.anything()] });
    expect(judge(find('a', { look: '', checks: { ...good, light: 40 } }))).toMatchObject({ level: 'fail', why: ['조명이 어두움', expect.anything()] });
    // Counted before dolls and mirrors were told apart (D-240).
    expect(group({ dancers: 2, moving: undefined })).toMatchObject({ level: 'open', why: ['몇 명이 추는지 다시 볼 차례', expect.anything()] });
  });

  it('[F-M12-80] tells from the lengths whether the whole song is danced, and finds the moment of the song for one of the dance', () => {
    expect(songCover(180, 200, -0.2)).toEqual({ kind: 'whole', untilSec: 180 });
    expect(songCover(180, 72)).toMatchObject({ kind: 'verse', untilSec: 72 });
    expect(songCover(180, 145, 5)).toMatchObject({ kind: 'part', untilSec: 140 });
    expect(songCover(null, 72)).toBeNull();
    expect(songMoment(60, 180, 5)).toBe(55);
    expect(songMoment(2, 180, 5)).toBeNull();
    expect(songMoment(199, 180, 5)).toBeNull();
    // From 60 s of the song on, the video is 10 s further.
    const parts = [{ fromSec: 0, offsetSec: 0 }, { fromSec: 60, offsetSec: 10 }];
    expect(songMoment(50, 180, 0, parts)).toBe(50);
    expect(songMoment(90, 180, 0, parts)).toBe(80);
    expect(songMoment(65, 180, 0, parts)).toBeNull();
    expect(clockTenths(83.44)).toBe('1:23.4');
    expect(clockTenths(59.96)).toBe('1:00.0');
  });

  it('a video mostly seen from behind is not used (D-240); passing one over leads to the next', () => {
    const back = find('back', { look: '', checks: behind });
    expect(nextForOne(song([back, find('new')]))).toMatchObject({ step: 'look', find: { danceVideoId: 'new' } });
    expect(nextForOne(song([back]))).toBeNull();
    expect(nextForOne(song([find('a', { verdict: 'drop' }), find('b')]))).toMatchObject({ find: { danceVideoId: 'b' } });
  });
});
