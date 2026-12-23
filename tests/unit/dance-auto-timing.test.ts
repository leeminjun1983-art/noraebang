import type { AudioSample } from '@gk/dance-coach';
import { describe, expect, it } from 'vitest';
import { hearTiming } from '../../apps/admin/src/lib/learn/align';
import { motionBlock, motionItems } from '../../apps/admin/src/lib/learn/motion';
import type { DanceFind, FindSong } from '../../apps/admin/src/lib/learn/finds';
import type { LearnSession } from '../../apps/admin/src/lib/learn/session';
import type { LearnAttempt, LearnedSummary } from '../../apps/admin/src/lib/learn/types';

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

describe('D-139 what the dance motion review lists', () => {
  const find = (danceVideoId: string, extra: Partial<DanceFind> = {}): DanceFind => ({ danceVideoId, kind: 'dance', title: danceVideoId, channelTitle: '', durationSec: 200, fit: 'fits', mirrored: false, group: false, offsetSec: 1, sound: 'sure', verdict: 'use', byProgram: true, reasons: [], solo: true, look: '', checks: null, ...extra });
  const learned = (danceVideoId: string, extra: Partial<LearnedSummary> = {}): LearnedSummary => ({ danceVideoId, title: '', seconds: 200, coverage: 1, learnedAt: '', quality: { jitter: 2, switchesPerMin: 0, unclear: 0, dropped: 0, cutsPerMin: 0 }, ...extra });
  const songs: FindSong[] = [{ songVideoId: 'song', title: '', durationSec: 200, finds: [find('new'), find('group', { solo: false }), find('unsaid', { solo: null }), find('out', { verdict: 'drop' }), find('mv', { kind: 'mv' }), find('bad'), find('toCheck'), find('untimed', { verdict: '' }), find('weak'), find('shown'), find('merged')] }];
  const attempt = { danceVideoId: 'bad', songVideoId: 'song', title: '', status: 'review', reason: 'no_dancer', coverage: 0, triedAt: '' } satisfies LearnAttempt;
  const items = motionItems(
    songs,
    [learned('toCheck'), learned('untimed'), learned('weak', { coverage: 0.7 }), learned('shown'), learned('merged', { mergedInto: 'shown' })],
    { shown: [{ songVideoId: 'song', auto: false, title: '', timingConfirmed: true }], toCheck: [{ songVideoId: 'elsewhere', auto: false, title: '', timingConfirmed: true }] },
    [attempt],
  );

  it('[F-M12-48] only the one-person dances sent on, what needs a person first', () => {
    expect(items.map((item) => [item.find.danceVideoId, item.state])).toEqual([['toCheck', 'check'], ['untimed', 'check'], ['weak', 'check'], ['new', 'read'], ['bad', 'failed'], ['shown', 'shown'], ['merged', 'merged']]);
  });
  it('[F-M12-48] not to be used without its start confirmed, or read too poorly', () => {
    const block = (id: string) => motionBlock(items.find((item) => item.find.danceVideoId === id)!);
    expect([block('toCheck'), block('untimed'), block('weak')]).toEqual([null, 'timing', 'score']);
  });
});
