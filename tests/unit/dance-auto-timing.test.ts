import { LEARNED_READER, sectionOffset, type AudioSample, type ScanChecks } from '@gk/dance-coach';
import { describe, expect, it } from 'vitest';
import { hearSections, hearTiming, hearWhole, settleTogether, SongSound } from '../../apps/admin/src/lib/learn/align';
import { dutiesOf, crowds, crowdToScan, AUTO_PLAN, guessToScan, inOrder, isUnfit, motionBlock, motionItems, motionNext, motionSteps, nextForOne, nextToLook, nextToTime, startGuessed, type DanceFind, type FindSong, type LearnAttempt, type LearnedSummary, type SongLinkView } from '@gk/dance-board';
import { KIDS_DANCE_DRAFT, nextWaiting, workLists, workSteps, type WorkItem } from '../../apps/admin/src/lib/learn/work';
import type { LearnSession } from '../../apps/admin/src/lib/learn/session';

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** A made-up song: what is heard at song time t (chords every half second, beats at 120 a minute). */
function song(seed: number) {
  const rnd = random(seed);
  const chords = Array.from({ length: 600 }, () => [Math.floor(rnd() * 12), Math.floor(rnd() * 12), Math.floor(rnd() * 12)]);
  const accents = Array.from({ length: 600 }, () => 0.3 + rnd() * 0.7);
  return (t: number, noise: () => number) => {
    const chroma = new Array<number>(12).fill(0);
    for (const note of chords[Math.floor(t * 2) % chords.length]!) chroma[note]! += 1;
    const beat = t * 2;
    return { chroma: chroma.map((value) => Math.max(0, value + 0.3 * noise())), onset: Math.abs(beat - Math.round(beat)) < 0.03 ? accents[Math.round(beat) % accents.length]! * 3 : 0.1 * Math.abs(noise()) };
  };
}

/** A session whose videos sound like made-up songs: `songTime` says where in the song each video is. */
const sessionOf = (videos: Record<string, { at: ReturnType<typeof song>; songTime: (videoSec: number) => number }>) =>
  ({
    hasSound: true,
    player: () => ({ getAvailablePlaybackRates: () => [1, 2] }),
    listen: async (videoId: string, from: number, seconds: number): Promise<AudioSample[]> => {
      const rnd = random(Math.round(from * 100) + seconds);
      const noise = () => rnd() * 2 - 1;
      const { at, songTime } = videos[videoId]!;
      const out: AudioSample[] = [];
      for (let v = from; v < from + seconds; v += 0.0213) {
        const t = songTime(v);
        out.push({ videoSec: v, ...(t >= 0 ? at(t, noise) : { chroma: new Array<number>(12).fill(0.01), onset: 0 }) });
      }
      return out;
    },
  }) as unknown as LearnSession;

const hear = (session: LearnSession) => hearTiming(session, { danceVideoId: 'dance', songVideoId: 'song', danceSeconds: 200 }, () => undefined);

/** D-225: a group looked at, and its people counted. */
const counted = (dancers: number, more: Partial<ScanChecks> = {}): ScanChecks => ({ pictures: 36, one: 0.2, many: 0.8, none: 0, dancers, body: 1, height: 0.5, light: 120, contrast: 60, front: 0.9, diagonal: 0.1, side: 0, covered: 0, sharp: 1000, pixelsW: 1280, pixelsH: 720, cutsPerMin: 0, seconds: 12, ...more });

describe('D-139 timing without a person', () => {
  const at = song(21);
  // The karaoke video starts the song at 9 s, the dance video at 1.5 s: dance time = karaoke time − 7.5.
  const karaoke = { at, songTime: (v: number) => v - 9 };

  it('[F-M12-47] the same song all through is sure, with its start', async () => {
    const heard = await hear(sessionOf({ song: karaoke, dance: { at, songTime: (v) => v - 1.5 } }));
    expect(heard).toMatchObject({ kind: 'found', sure: true, drifts: false });
    expect(Math.abs((heard as { offsetSec: number }).offsetSec + 7.5)).toBeLessThanOrEqual(0.05);
  });

  it('[F-M12-47] a video with a scene put in later is right at first only: not sure, told as drifting', async () => {
    // Two more seconds from the 120th on, as a music video with a talking scene has.
    const heard = await hear(sessionOf({ song: karaoke, dance: { at, songTime: (v) => (v < 120 ? v - 1.5 : v - 3.5) } }));
    expect(heard).toMatchObject({ kind: 'found', sure: false, drifts: true });
    // A long scene, or another song from there on: not sure either.
    for (const later of [{ songTime: (v: number) => (v < 120 ? v - 1.5 : v - 31.5) }]) expect(await hear(sessionOf({ song: karaoke, dance: { at, ...later } }))).toMatchObject({ sure: false });
  });

  it('[F-M12-47] another song is never sure', async () => {
    for (const seed of [31, 32, 33, 34, 35]) {
      const heard = await hear(sessionOf({ song: karaoke, dance: { at: song(seed), songTime: (v) => v - 1.5 } }));
      expect(heard.kind === 'found' && heard.sure).toBe(false);
    }
  });
});

describe('D-141 less to listen to', () => {
  it('[F-M12-47] the karaoke video is heard once for all dance videos of the song, each still timed right', async () => {
    const at = song(21);
    const starts = [1.5, 4, 0.5, 8, 2.2];
    const videos = Object.fromEntries(starts.map((start, i) => [`dance${i}`, { at, songTime: (v: number) => v - start }]));
    const session = sessionOf({ song: { at, songTime: (v) => v - 9 }, ...videos });
    const played: Array<[string, number]> = [];
    const listen = session.listen.bind(session);
    session.listen = (id, from, seconds, rate) => {
      played.push([id, seconds / rate]);
      return listen(id, from, seconds, rate);
    };
    const sound = new SongSound(session, 'song');
    for (const [i, start] of starts.entries()) {
      const heard = await hearTiming(session, { danceVideoId: `dance${i}`, songVideoId: 'song', danceSeconds: 200 + i, songSeconds: 206 }, () => undefined, sound);
      expect(heard).toMatchObject({ kind: 'found', sure: true });
      expect(Math.abs((heard as { offsetSec: number }).offsetSec - (start - 9))).toBeLessThanOrEqual(0.05);
    }
    expect(played.filter(([id]) => id === 'song')).toHaveLength(2);
    // Before: 114 s for each video, 570 s for these five.
    expect(played.reduce((sum, [, seconds]) => sum + seconds, 0)).toBeLessThanOrEqual(260);
  });

  const noted = { sections: [], sure: false };
  const kept = (one: unknown): { offsetSec: number; sections: Array<{ fromSec: number; offsetSec: number }>; sound: string } => {
    if (!one || typeof one !== 'object') throw new Error(String(one));
    return one as ReturnType<typeof kept>;
  };

  it('[F-M12-88] a guessed start is settled by hearing all of both videos: kept, put right, or left a guess (D-199, D-216)', async () => {
    const at = song(21);
    const session = sessionOf({ song: { at, songTime: (v) => v - 9 }, dance: { at, songTime: (v) => v - 1.5 }, cut: { at, songTime: (v) => (v < 90 ? v - 1.5 : v - 21.5) }, other: { at: song(33), songTime: (v) => v - 1.5 } });
    const sound = new SongSound(session, 'song');
    const settle = async (videoId: string, offsetSec: number) => {
      const answer = await settleTogether(session, { songSeconds: 206, dance: { videoId, seconds: 200, offsetSec, ...noted }, film: null }, sound);
      if (typeof answer === 'string') throw new Error(answer);
      return answer.dance;
    };
    expect(await settle('dance', -7.45)).toEqual({ offsetSec: -7.45, sections: [], sound: 'sure' });
    // The guess was the next phrase (WANNABE: 15.7 s off): the right start is found.
    expect(Math.abs(kept(await settle('dance', 8.2)).offsetSec + 7.5)).toBeLessThanOrEqual(0.1);
    // Lengthened half way, or another song: no single start is right. The backing track alone is not enough to take it off (D-238).
    expect(await settle('cut', -7.45)).toBeNull();
    expect(await settle('other', -7.45)).toBeNull();
  }, 30_000);

  it('[F-M12-99] a music video with a story in it is settled against the dance, one of another recording is told apart (D-216)', async () => {
    const at = song(21);
    // A story of 40 s before the song, and a scene of 12 s in the middle of it.
    const story = (v: number) => (v < 40 ? -1 : v < 130 ? v - 40 : v < 142 ? -1 : v - 52);
    const session = sessionOf({ song: { at, songTime: (v) => v - 9 }, dance: { at, songTime: (v) => v - 1.5 }, film: { at, songTime: story }, remake: { at: song(33), songTime: (v) => v - 5 } });
    const played: string[] = [];
    const listen = session.listen.bind(session);
    session.listen = (id, ...rest) => {
      played.push(id);
      return listen(id, ...rest);
    };
    const sound = new SongSound(session, 'song');
    const dance = { videoId: 'dance', seconds: 200, offsetSec: 8.2, ...noted };
    const settled = await settleTogether(session, { songSeconds: 206, dance, film: { videoId: 'film', seconds: 252, offsetSec: -3, ...noted } }, sound);
    if (typeof settled === 'string') throw new Error(settled);
    const film = kept(settled.film);
    expect(film.sound).toBe('parts');
    // Video time = karaoke time + 31 before the scene, + 43 after it.
    expect(Math.abs(film.offsetSec + sectionOffset(film.sections, 60) - 31)).toBeLessThanOrEqual(0.4);
    expect(Math.abs(film.offsetSec + sectionOffset(film.sections, 150) - 43)).toBeLessThanOrEqual(0.4);
    // Each video was heard once.
    expect(played.sort()).toEqual(['dance', 'film', 'song']);
    const other = await settleTogether(session, { songSeconds: 206, dance, film: { videoId: 'remake', seconds: 200, offsetSec: -3, ...noted } }, sound);
    expect(other).toMatchObject({ dance: { sound: 'sure' }, film: 'other' });
  }, 60_000);

  it('[F-M12-117] a dance the backing track cannot settle is heard against the music video; only both together call it another arrangement (D-238)', async () => {
    const at = song(21);
    // The karaoke video's own end is another one: against it even the right dance seems to drift (ELEVEN, 30 December).
    const session = sessionOf({ song: { at, songTime: (v) => (v < 140 ? v - 9 : v - 29) }, dance: { at, songTime: (v) => v - 1.5 }, cut: { at, songTime: (v) => (v < 90 ? v - 1.5 : v - 21.5) }, film: { at, songTime: (v) => v - 5 } });
    const sound = new SongSound(session, 'song');
    const settle = async (videoId: string, withFilm: boolean) => {
      const answer = await settleTogether(session, { songSeconds: 206, dance: { videoId, seconds: 200, offsetSec: -7.45, ...noted }, film: withFilm ? { videoId: 'film', seconds: 205, offsetSec: -4, sections: [], sure: true } : null }, sound);
      if (typeof answer === 'string') throw new Error(answer);
      return answer.dance;
    };
    expect(await settle('dance', false)).toBeNull();
    expect(Math.abs(kept(await settle('dance', true)).offsetSec + 7.5)).toBeLessThanOrEqual(0.1);
    expect(await settle('cut', true)).toBe('other');
  }, 60_000);

  it('[F-M12-99] a start twenty seconds could not tell is found by hearing the whole, another song is not (D-216)', async () => {
    const at = song(21);
    const session = sessionOf({ song: { at, songTime: (v) => v - 9 }, dance: { at, songTime: (v) => v - 1.5 }, other: { at: song(35), songTime: (v) => v - 1.5 } });
    const sound = new SongSound(session, 'song');
    const whole = (videoId: string) => hearWhole(session, { videoId, videoSeconds: 200, songSeconds: 206, kind: 'dance' }, sound);
    const found = await whole('dance');
    expect(found.kind === 'found' && Math.abs(found.offsetSec + 7.5)).toBeLessThanOrEqual(0.1);
    expect((await whole('other')).kind).not.toBe('found');
  }, 30_000);

  it('[F-M12-47] a music video with a scene in the middle is matched in parts, another song is not (D-147)', async () => {
    const at = song(21);
    const karaoke = { at, songTime: (v: number) => v - 9 };
    const songTime = (v: number) => (v < 100 ? v - 20 : v < 115 ? -1 : v - 35);
    const session = sessionOf({ song: karaoke, dance: { at, songTime }, other: { at: song(33), songTime: (v) => v - 5 } });
    const sound = new SongSound(session, 'song');
    const heard = await hearSections(session, { videoId: 'dance', videoSeconds: 200, songSeconds: 170 }, sound);
    if (heard.kind !== 'found') throw new Error(heard.kind);
    // Video time = karaoke time + 11 before the scene, + 26 after it.
    expect(Math.abs(heard.offsetSec + sectionOffset(heard.sections, 50) - 11)).toBeLessThanOrEqual(0.3);
    expect(Math.abs(heard.offsetSec + sectionOffset(heard.sections, 130) - 26)).toBeLessThanOrEqual(0.3);
    expect(heard.sections[0]).toEqual({ fromSec: 0, offsetSec: 0 });
    expect(await hearSections(session, { videoId: 'other', videoSeconds: 200, songSeconds: 170 }, sound)).toEqual({ kind: 'unclear' });
  }, 30_000);

  const base: DanceFind = { danceVideoId: '', kind: 'dance', title: '', channelTitle: '', durationSec: 200, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 0, sections: [], sound: '', verdict: '', byProgram: false, reasons: [], note: '', solo: null, look: null, checks: null };
  const one: ScanChecks = { pictures: 36, one: 1, many: 0, none: 0, body: 1, height: 0.6, light: 130, contrast: 60, front: 0.9, diagonal: 0.1, side: 0, covered: 0, sharp: 1000, pixelsW: 1280, pixelsH: 720, cutsPerMin: 0, seconds: 12 };
  const songOf = (finds: Array<Partial<DanceFind>>): FindSong => ({ songVideoId: 's', title: '', durationSec: 200, mvLooked: true, playable: true, ordinary: true, finds: finds.map((find, i) => ({ ...base, danceVideoId: `v${i}`, ...find })) });

  it('[F-M12-47] pieces, angles, wrong lengths and videos without a person are neither looked at nor timed, unless a person chose them', () => {
    for (const bad of [{ partial: true }, { duplicate: true }, { fit: 'short' as const }, { fit: 'long' as const }, { look: 'no_dancer' as const }]) {
      expect(isUnfit({ ...base, ...bad })).toBe(true);
      expect(isUnfit({ ...base, ...bad, verdict: 'use' })).toBe(false);
      expect([nextToLook(songOf([bad])), nextToTime(songOf([bad]))]).toEqual([null, null]);
    }
  });

  it('[F-M12-47] one person dancing comes first on the list and is looked at first (D-142)', () => {
    const finds = songOf([{ verdict: 'use' }, { verdict: 'drop', solo: true }, { single: true }, { look: '', checks: one }, { look: 'not_solo', single: true }]).finds;
    expect(inOrder(finds, 200).map((find) => find.danceVideoId)).toEqual(['v3', 'v2', 'v0', 'v4', 'v1']);
    expect(nextToLook(songOf([{}, { mirrored: true, single: true }]))?.danceVideoId).toBe('v1');
  });

  it('[F-M12-64] of the dances, the one as long as the karaoke video is taken first, then the closest; not known: last (D-169)', () => {
    // The karaoke video is 200 s long.
    const looked = (finds: Array<Partial<DanceFind>>) => {
      const now = songOf(finds);
      const order: string[] = [];
      for (let next = nextForOne(now); next?.step === 'look'; next = nextForOne(now)) {
        order.push(next.find.danceVideoId);
        next.find.look = 'not_solo';
        next.find.checks = counted(3);
      }
      return order;
    };
    expect(looked([{ durationSec: null, fit: 'unknown' }, { durationSec: 240 }, { durationSec: 190 }, { durationSec: 204 }, { durationSec: 196 }])).toEqual(['v3', 'v4', 'v2', 'v1', 'v0']);
    // Still before it: one person by the title, the operator's own link; after it: a camera that moves, a channel often wrong.
    expect(looked([{}, { durationSec: 230, given: true }, { durationSec: 240, single: true }])).toEqual(['v2', 'v1', 'v0']);
    expect(looked([{ title: 'Song Performance Video' }, { avoid: true }, { durationSec: 230, title: 'Song Dance Practice' }])).toEqual(['v2', 'v0', 'v1']);
    const alone = songOf([{ solo: true, durationSec: 230 }, { solo: true, durationSec: 203 }, { durationSec: 200 }]);
    expect(nextForOne(alone)).toMatchObject({ step: 'time', find: { danceVideoId: 'v1' } });
    expect(inOrder(alone.finds, 200).map((find) => find.danceVideoId)).toEqual(['v1', 'v0', 'v2']);
  });

  it('[F-M12-47] nothing is looked at or timed for a karaoke video that does not play here (D-143)', () => {
    const silent = { ...songOf([{}, { look: '', checks: one }]), playable: false };
    expect([nextToLook(silent), nextToTime(silent)]).toEqual([null, null]);
    expect(nextToTime({ ...silent, playable: true })).not.toBeNull();
  });

  it('[F-M12-47] the quick look stops at three of one person or eight looked at (D-144); groups by title are looked at last (D-231)', () => {
    expect(nextToLook(songOf([{ mirrored: true }, { group: true }, {}]))?.danceVideoId).toBe('v2');
    expect(nextToLook(songOf([{ look: '', checks: one }, { look: '', checks: one }, { look: '', checks: one }, {}]))).toBeNull();
    expect(nextToLook(songOf([...Array.from({ length: AUTO_PLAN.looks }, () => ({ look: 'not_solo' as const, checks: counted(4) })), {}]))).toBeNull();
    expect(nextToLook(songOf([{ group: true }, { look: '', checks: one }]))).toBeNull();
    // D-231: with nothing else to time, they are: nobody looked at them, so they could not be used.
    expect(nextToLook(songOf([{ group: true }]))?.danceVideoId).toBe('v0');
    expect(nextToLook(songOf([{ kind: 'mv' as const }]))?.danceVideoId).toBe('v0');
    expect(nextToLook(songOf([{ kind: 'mv' as const, official: true }]))).toBeNull();
  });

  it('[F-M12-47] a song with eleven dances has three of one person, two others and one music video timed; misses are given up', () => {
    let now = songOf([...Array.from({ length: 7 }, () => ({ look: 'not_solo' as const, checks: counted(4) })), ...Array.from({ length: 4 }, () => ({ look: '' as const, checks: one })), { kind: 'mv' as const, official: true }, { kind: 'mv' as const, official: true }]);
    const run = (sound: 'sure' | 'guess') => {
      const timed: string[] = [];
      for (let next = nextToTime(now); next; next = nextToTime(now)) {
        timed.push(next.danceVideoId);
        const id = next.danceVideoId;
        now = { ...now, finds: now.finds.map((find) => (find.danceVideoId === id ? { ...find, sound, verdict: sound === 'sure' ? 'use' : '' } : find)) };
      }
      return timed;
    };
    const fresh = now;
    expect(run('sure')).toEqual(['v7', 'v8', 'v9', 'v0', 'v1', 'v11']);
    now = fresh;
    expect(run('guess')).toEqual(['v7', 'v8', 'v0', 'v1', 'v11', 'v12']);
    // One that does not play is passed over, not asked for again and again.
    expect(nextToTime(songOf([{ look: '', checks: one }, { look: '', checks: one }]), new Set(['v0']))?.danceVideoId).toBe('v1');
    expect(nextToTime(songOf([{}]), new Set(['v0']))).toBeNull();
  });
});

describe('D-139 what the dance motion review lists', () => {
  const find = (danceVideoId: string, extra: Partial<DanceFind> = {}): DanceFind => ({ danceVideoId, kind: 'dance', title: danceVideoId, channelTitle: '', durationSec: 200, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 1, sections: [], sound: 'sure', verdict: 'use', byProgram: true, reasons: [], note: '', solo: true, look: '', checks: null, ...extra });
  const learned = (danceVideoId: string, extra: Partial<LearnedSummary> = {}): LearnedSummary => ({ danceVideoId, title: '', seconds: 200, coverage: 1, learnedAt: '', quality: { jitter: 2, switchesPerMin: 0, unclear: 0, dropped: 0, cutsPerMin: 0 }, ...extra });
  const songs: FindSong[] = [{ songVideoId: 'song', title: '', durationSec: 200, mvLooked: true, playable: true, ordinary: true, finds: [find('new'), find('group', { solo: false }), find('unsaid', { solo: null }), find('out', { verdict: 'drop' }), find('mv', { kind: 'mv' }), find('bad'), find('toCheck'), find('untimed', { verdict: '' }), find('weak'), find('shown'), find('merged')] }];
  const attempt = { danceVideoId: 'bad', songVideoId: 'song', title: '', status: 'review', reason: 'no_dancer', coverage: 0, triedAt: '' } satisfies LearnAttempt;
  const items = motionItems(
    songs,
    [learned('toCheck'), learned('untimed'), learned('weak', { coverage: 0.7 }), learned('shown'), learned('merged', { mergedInto: 'shown' })],
    { shown: [{ songVideoId: 'song', auto: false, title: '', timingConfirmed: true }], toCheck: [{ songVideoId: 'elsewhere', auto: false, title: '', timingConfirmed: true }] },
    [attempt],
  );

  it('[F-M12-48] only the one-person dances sent on, what needs a person first', () => {
    expect(items.map((item) => [item.find.danceVideoId, item.state])).toEqual([['toCheck', 'check'], ['untimed', 'check'], ['weak', 'check'], ['new', 'read'], ['bad', 'failed'], ['shown', 'shown'], ['toCheck', 'shown'], ['merged', 'merged']]);
  });
  it('[F-M12-48] not to be used without its start confirmed, or read too poorly', () => {
    const block = (id: string) => motionBlock(items.find((item) => item.find.danceVideoId === id)!);
    expect([block('toCheck'), block('untimed'), block('weak')]).toEqual([null, 'timing', 'score']);
  });
  it('[F-M12-50] says the one thing to do now, and which steps are behind (D-152)', () => {
    expect(items.map((item) => [item.find.danceVideoId, motionNext(item), motionSteps(item).now])).toEqual([['toCheck', 'finish', 2], ['untimed', 'timing', 1], ['weak', 'rescan', 0], ['new', 'scan', 0], ['bad', 'rescan', 0], ['shown', 'renew', null], ['toCheck', 'renew', null], ['merged', 'none', null]]);
    const shown = items.find((item) => item.state === 'shown')!;
    expect(motionNext({ ...shown, learned: { ...shown.learned!, quality: { ...shown.learned!.quality!, reader: LEARNED_READER } } })).toBe('none');
    // Timed before it is scanned: that step counts already.
    expect(motionSteps(items.find((item) => item.state === 'read')!).done).toEqual([false, true, false, false]);
  });

  it('[F-M12-52] what the automatic scan read is on the same lists, once, whether it was sent on or not (D-154)', () => {
    const link = (songVideoId: string, extra: Partial<SongLinkView> = {}): SongLinkView => ({ songVideoId, auto: true, title: `${songVideoId} title`, ...extra });
    const try_ = (danceVideoId: string, extra: Partial<LearnAttempt> = {}): LearnAttempt => ({ ...attempt, danceVideoId, ...extra });
    const all = motionItems(
      songs,
      [learned('auto', { title: 'AUTO 거울모드' }), learned('unlinked'), learned('used'), learned('source', { mergedInto: 'used' }), learned('unsaid'), learned('out'), learned('toCheck')],
      { auto: [link('a', { offsetSec: 2.5 }), link('b')], used: [link('a', { timingConfirmed: true }), link('b', { timingConfirmed: true }), link('c')], unsaid: [link('song')], out: [link('song')], toCheck: [link('song'), link('a')] },
      [try_('tried'), try_('left', { status: 'skipped' }), try_('auto')],
    );
    const extra = all.filter((item) => !item.sent);
    expect(extra.map((item) => [item.key, item.state, motionNext(item)])).toEqual([
      ['a>auto', 'check', 'timing'],
      ['>unlinked', 'check', 'song'],
      ['song>unsaid', 'check', 'finish'],
      ['song>tried', 'failed', 'rescan'],
      ['a>used', 'shown', 'renew'],
      ['b>used', 'shown', 'renew'],
    ]);
    expect(extra[0]!.find).toMatchObject({ offsetSec: 2.5, mirrored: true });
    expect(extra[0]!.song.title).toBe('a title');
    // D-188: one verse only is a spare one, neither in use nor somebody's work.
    expect(motionNext({ ...extra[0]!, find: { ...extra[0]!.find, solo: null, fit: 'short' } })).toBe('spare');
  });

  it('[F-M12-61] one song needs one dance of one person and one music video: the look and the timing take turns until both are there (D-165)', () => {
    const base: DanceFind = { danceVideoId: 'v', kind: 'dance', title: '', channelTitle: '', durationSec: 200, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 0, sections: [], sound: '', verdict: '', byProgram: false, reasons: [], note: '', solo: null, look: null, checks: null };
    const make = (...finds: Array<Partial<DanceFind>>): FindSong => ({ songVideoId: 's', title: '', durationSec: 200, mvLooked: true, playable: true, ordinary: true, finds: finds.map((find, i) => ({ ...base, danceVideoId: `v${i}`, ...find })) });
    const next = (song: FindSong, skip: string[] = []) => {
      const found = nextForOne(song, new Set(skip));
      return found && `${found.step} ${found.find.danceVideoId}`;
    };
    const mv = { danceVideoId: 'mv', kind: 'mv' as const, official: true };
    expect(next(make({}, {}, mv))).toBe('look v0');
    // Alone: timed at once, the others are not looked at.
    expect(next(make({ solo: true }, {}, mv))).toBe('time v0');
    // Its start is not sure: the next one is looked at; after three such the rest is left when a guessed one can go on (D-167); with nothing to go on, every one is looked at (D-187).
    expect(next(make({ solo: true, sound: 'guess' }, {}, mv))).toBe('look v1');
    expect(next(make({ solo: true, sound: 'none' }, { solo: true, sound: 'none' }, { solo: true, sound: 'drift' }, {}, mv))).toBe('look v3');
    expect(next(make({ solo: true, sound: 'none' }, { solo: true, sound: 'none' }, { solo: true, sound: 'drift' }, mv))).toBe(null);
    expect(next(make({ solo: true, sound: 'guess' }, { solo: true, sound: 'none' }, { solo: true, sound: 'drift' }, {}, mv))).toBe('time mv');
    // One dance is there: the music video, then nothing more.
    expect(next(make({ solo: true, verdict: 'use' }, {}, mv))).toBe('time mv');
    expect(next(make({ solo: true, verdict: 'use' }, {}, { ...mv, verdict: 'use' }))).toBe(null);
    // A song without a music video is not held up by it.
    expect(next(make({ solo: true, verdict: 'use' }, {}))).toBe(null);
    // Its scan was no good: another dance is looked for.
    expect(next(make({ solo: true, verdict: 'use' }, {}, { ...mv, verdict: 'use' }), ['v0'])).toBe('look v1');
    // Nobody dances alone: one dance for visitors to watch, and no more.
    expect(next(make({ look: 'not_solo', checks: counted(4) }, { group: true }))).toBe('time v0');
    expect(next(make({ look: 'not_solo', checks: counted(4), verdict: 'use' }, { group: true }))).toBe(null);
    expect(next({ ...make({}), playable: false })).toBe(null);
  });

  it('[F-M12-101] nobody dances alone in any video: one of several is timed and scanned, the camera that stands still first (D-218)', () => {
    const songOf = (...finds: DanceFind[]): FindSong => ({ ...songs[0]!, finds });
    const many = (id: string, extra: Partial<DanceFind> = {}) => find(id, { verdict: '', byProgram: false, sound: '', solo: null, look: 'not_solo', checks: counted(4), ...extra });
    const practice = many('p', { title: 'Dance Practice' });
    const street = many('s', { title: 'dance cover', verdict: 'use', sound: 'sure' });
    const moving = many('m', { title: 'Dance Practice (Moving ver.)', verdict: 'use', sound: 'sure' });
    expect(crowds(songOf(moving, street, practice)).map((one) => one.danceVideoId)).toEqual(['p', 's']);
    expect(nextForOne(songOf(moving, street, practice))).toMatchObject({ step: 'time', find: { danceVideoId: 'p' } });
    expect(crowdToScan(songOf(moving, street, practice))).toBeNull();
    // Timed, or guessed: scanned. Out of time, or scanned in vain: the next one.
    expect(crowdToScan(songOf(street, { ...practice, verdict: 'use', sound: 'sure' }))?.danceVideoId).toBe('p');
    expect(crowdToScan(songOf(street, { ...practice, sound: 'guess' }))?.danceVideoId).toBe('p');
    expect(crowdToScan(songOf(street, { ...practice, sound: 'none' }))?.danceVideoId).toBe('s');
    expect(crowdToScan(songOf(street, { ...practice, verdict: 'use', solo: true }), new Set(['p']))?.danceVideoId).toBe('s');
    // Two were tried: no third.
    expect(crowds(songOf(street, { ...practice, solo: true }, many('q', { solo: true })), new Set(['p', 'q']))).toEqual([]);
    // Two were sent on and are not scanned yet (D-235): those, and no third.
    expect(crowds(songOf(street, { ...practice, solo: true }, many('q', { solo: true }))).map((one) => one.danceVideoId)).toEqual(['p', 'q']);
    // Somebody may dance alone in another video: that one first.
    expect(crowdToScan(songOf(street, many('new', { look: null })))).toBeNull();
    expect(crowdToScan(songOf(street, many('one', { solo: true, look: null })))).toBeNull();
    expect(crowdToScan({ ...songOf(street), playable: false })).toBeNull();
    // The one shared judgement gives it to the laptop, without another search.
    expect(dutiesOf(songOf(street, practice), [])).toEqual([{ who: 'laptop', step: 'time', videoId: 'p' }]);
    expect(dutiesOf(songOf(street), [])).toEqual([{ who: 'laptop', step: 'scan', videoId: 's' }]);
    expect(dutiesOf(songOf(moving), [])[0]).toMatchObject({ who: 'server', step: 'solo' });
  });

  it('[F-M12-107] the people of a group are counted before it is timed or scanned; too many, too dark or passed over: another video of the song (D-225)', () => {
    const songOf = (...finds: DanceFind[]): FindSong => ({ ...songs[0]!, finds });
    const many = (id: string, extra: Partial<DanceFind> = {}) => find(id, { verdict: '', byProgram: false, sound: '', solo: null, look: 'not_solo', checks: counted(4), ...extra });
    // Known by its title only (Mark on Me), or looked at before people were counted: looked at first, also when it is timed.
    const title = many('t', { group: true, look: null, checks: null, verdict: 'use', byProgram: true, sound: 'sure' });
    const { dancers: _none, ...before } = counted(1);
    expect(nextForOne(songOf(title))).toMatchObject({ step: 'look', find: { danceVideoId: 't' } });
    expect(crowdToScan(songOf(title))).toBeNull();
    expect(nextForOne(songOf(many('o', { checks: before })))).toMatchObject({ step: 'look', find: { danceVideoId: 'o' } });
    // Twelve people, a dark stage, dancers as small as ants, a film with cuts: neither timed nor scanned.
    for (const checks of [counted(12), counted(4, { light: 45 }), counted(4, { height: 0.2 }), counted(4, { cutsPerMin: 15 })]) {
      const poor = many('x', { checks });
      expect(nextForOne(songOf(poor))).toBeNull();
      expect(crowdToScan(songOf({ ...poor, verdict: 'use', byProgram: true, sound: 'sure' }))).toBeNull();
      expect(nextForOne(songOf(poor, many('good')))).toMatchObject({ step: 'time', find: { danceVideoId: 'good' } });
    }
    // One change of the picture may be a flash of light.
    expect(nextForOne(songOf(many('flash', { checks: counted(4, { cutsPerMin: 5 }) })))).toMatchObject({ step: 'time' });
    // The fewest people first; those that could not be read are not looked at for ever.
    expect(crowds(songOf(many('six', { checks: counted(6) }), many('three', { checks: counted(3) }))).map((one) => one.danceVideoId)).toEqual(['three', 'six']);
    expect(crowds(songOf(many('u', { group: true, look: 'unread', checks: null })))).toEqual([]);
    // Passed over while it was scanned: it is no try, the next one of the song has its turn.
    const passed = many('p', { solo: true, verdict: 'drop' });
    expect(nextForOne(songOf(passed, { ...passed, danceVideoId: 'p2' }, many('next')))).toMatchObject({ step: 'time', find: { danceVideoId: 'next' } });
  });

  it('[F-M12-62] a guessed start is scanned when no sure one is left, a line dance only when nothing else is; both are confirmed at the end (D-167)', () => {
    const songOf = (...finds: DanceFind[]): FindSong => ({ ...songs[0]!, finds });
    const open = (id: string, extra: Partial<DanceFind> = {}) => find(id, { verdict: '', byProgram: false, sound: '', solo: null, look: null, ...extra });
    const guess = open('g', { solo: true, sound: 'guess' });
    const line = open('line', { solo: true, sound: 'guess', avoid: true });
    expect(guessToScan(songOf(line, guess))?.danceVideoId).toBe('g');
    expect(guessToScan(songOf(line))?.danceVideoId).toBe('line');
    expect(guessToScan(songOf(line, guess), new Set(['g']))?.danceVideoId).toBe('line');
    // A sure one is there; the sound does not fit; several people: nothing to guess with.
    for (const other of [[guess, find('sure')], [open('n', { solo: true, sound: 'none' })], [open('d', { solo: true, sound: 'drift' })], [open('m', { look: 'not_solo', sound: 'guess' })]]) expect(guessToScan(songOf(...other))).toBeNull();
    expect(guessToScan({ ...songOf(guess), playable: false })).toBeNull();
    // The others are looked at before a line dance is timed or settled for.
    expect(nextForOne(songOf(open('line', { solo: true, avoid: true }), open('x')))).toMatchObject({ step: 'look', find: { danceVideoId: 'x' } });
    expect(nextForOne(songOf(line, open('x')))).toMatchObject({ step: 'look', find: { danceVideoId: 'x' } });
    expect(nextForOne(songOf(open('line', { solo: true, avoid: true }), guess))).toBeNull();

    const [item] = motionItems([songOf(guess)], [learned('g')], {}, []);
    expect([startGuessed(item!), motionNext(item!), motionSteps(item!).done]).toEqual([true, 'finish', [true, false, false, false]]);
    const [drifts] = motionItems([songOf(open('d', { solo: true, sound: 'drift' }))], [learned('d')], {}, []);
    expect(motionNext(drifts!)).toBe('timing');
  });

  it('[F-M12-47] the board shows one song now, what is on hold and what is done; its steps follow the videos (D-144)', () => {
    const item = (id: number, change: Partial<WorkItem> = {}): WorkItem => ({ id, songVideoId: `song${id}`, name: '', sourceVideoId: '', priority: 2, status: 'waiting', reason: '', searched: false, scanned: false, done: false, ...change });
    const lists = workLists({ items: [item(1, { status: 'held' }), item(2), item(3, { status: 'doing' }), item(4, { status: 'motion' }), item(5, { status: 'motion', done: true })], later: [] });
    expect([lists.now?.id, ...[lists.waiting, lists.held, lists.motion, lists.done].map((list) => list.map((one) => one.id))]).toEqual([3, [2], [1], [4], [5]]);
    const found: DanceFind = { danceVideoId: 'v', kind: 'dance', title: '', channelTitle: '', durationSec: 200, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 0, sections: [], sound: '', verdict: '', byProgram: false, reasons: [], note: '', solo: null, look: null, checks: null };
    const steps = (work: WorkItem, song: FindSong | null) => workSteps(work, song).map((step) => [step.id, step.done]);
    expect(steps(item(1, { songVideoId: '' }), null).map((step) => step[1])).toEqual([false, false, false, false, false]);
    expect(steps(item(1, { searched: true }), { songVideoId: 's', title: '', durationSec: 200, mvLooked: true, playable: true, ordinary: true, finds: [{ ...found, verdict: 'use', solo: true }, found] })).toEqual([['karaoke', true], ['dance', true], ['mv', false], ['scan', false], ['done', false]]);
    // D-165: a scan that was not good enough is not a step done; a finished song has all of it behind it.
    expect(steps(item(1, { scanned: true }), null)[3]).toEqual(['scan', true]);
    expect(steps(item(1, { scanned: true, status: 'held', reason: 'no_moves' }), null)[3]).toEqual(['scan', false]);
    // Only what the operator put on the list comes next by itself, each song once a run.
    const board = { items: [item(1, { status: 'held' }), item(2), item(3)], later: [{ songVideoId: 'c', title: 'C', videos: 1 }] };
    expect([nextWaiting(board, new Set())?.id, nextWaiting(board, new Set([2]))?.id, nextWaiting(board, new Set([2, 3]))]).toEqual([2, 3, null]);
    const draft = KIDS_DANCE_DRAFT.split('\n');
    expect(new Set(draft).size).toBe(40);
    expect(draft.every((line) => / - \S/.test(line))).toBe(true);
  });
});
