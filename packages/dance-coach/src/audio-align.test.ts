import { describe, expect, it } from 'vitest';
import { ALIGN_HZ, alignTracks, alignWhole, goesOn, confirmAlignment, credibleStart, toTrack, type AudioSample, type AudioTrack } from './audio-align';

/** A small random generator, so the made-up songs are the same on every run. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/**
 * A made-up song: chords that change every half second (verses, then a chorus that comes back),
 * a melody on top and beats at 120 per minute with accents. `at(t)` gives what is heard at song time t.
 */
function song(seed: number, options: { loop?: number } = {}) {
  const rnd = random(seed);
  const chords = Array.from({ length: 400 }, () => [Math.floor(rnd() * 12), Math.floor(rnd() * 12), Math.floor(rnd() * 12)]);
  const melody = Array.from({ length: 1600 }, () => Math.floor(rnd() * 12));
  const accents = Array.from({ length: 800 }, () => 0.3 + rnd() * 0.7);
  const chorus = (t: number) => (t >= 60 && t < 80) || (t >= 120 && t < 140);
  return (t: number, parts: { voice: boolean; shift: number; noise: () => number }) => {
    let tt = options.loop ? t % options.loop : t;
    // The chorus is the same music each time it comes.
    if (!options.loop && chorus(t)) tt = 60 + ((t - 60) % 60);
    const chord = chords[Math.floor(tt * 2) % chords.length]!;
    const chroma = new Array<number>(12).fill(0);
    for (const note of chord) chroma[(note + parts.shift) % 12]! += 1;
    if (parts.voice) chroma[(melody[Math.floor(tt * 8) % melody.length]! + parts.shift) % 12]! += 0.8;
    for (let c = 0; c < 12; c += 1) chroma[c] = Math.max(0, chroma[c]! + 0.3 * parts.noise());
    const beat = tt * 2;
    const near = beat - Math.round(beat);
    const onset = Math.abs(near) < 0.03 ? accents[Math.round(beat) % accents.length]! * 3 : 0.1 * Math.abs(parts.noise());
    return { chroma, onset };
  };
}

/** Readings of video time [from, to): the video holds the song from `songStartsAt` (an intro before it). */
function listen(at: ReturnType<typeof song>, from: number, to: number, songStartsAt: number, parts: { voice: boolean; shift: number }, seed: number): AudioTrack {
  const rnd = random(seed);
  const noise = () => rnd() * 2 - 1;
  const samples: AudioSample[] = [];
  // About every 21 ms, as a sound card delivers them, not on the grid.
  for (let v = from; v < to; v += 0.0213) {
    const t = v - songStartsAt;
    samples.push({ videoSec: v, ...(t >= 0 ? at(t, { ...parts, noise }) : { chroma: new Array(12).fill(0.01), onset: 0 }) });
  }
  return toTrack(samples)!;
}

describe('finding the start of a dance in a noraebang video by its sound (D-120)', () => {
  it('[F-M12-34] finds the offset against a backing track in another key with a longer intro, sure and to a few hundredths', () => {
    const at = song(7);
    // The dance video has the song from 2.0 s, the noraebang video from 13.46 s (a title card first).
    const danceIntro = 2;
    const karaokeIntro = 13.46;
    const dance = listen(at, 40, 60, danceIntro, { voice: true, shift: 0 }, 1);
    const karaoke = listen(at, 10, 90, karaokeIntro, { voice: false, shift: 3 }, 2);
    const result = alignTracks(dance, karaoke)!;
    // dance time = karaoke time + offset → offset = danceIntro − karaokeIntro
    expect(result.offsetSec).toBeCloseTo(danceIntro - karaokeIntro, 1);
    expect(Math.abs(result.offsetSec - (danceIntro - karaokeIntro))).toBeLessThanOrEqual(0.04);
    expect(result.keyShift).toBe(3);
    expect(result.sure).toBe(true);
    expect(result.agreeing).toBe(3);
  });

  it('[F-M12-34] a check at normal speed around the rough answer confirms it; a check that disagrees makes it unsure', () => {
    const at = song(11);
    const dance = listen(at, 50, 70, 0, { voice: true, shift: 0 }, 3);
    const rough = alignTracks(dance, listen(at, 20, 100, 5.2, { voice: false, shift: 0 }, 4))!;
    const check = alignTracks(dance, listen(at, 52, 77, 5.2, { voice: false, shift: 0 }, 5), { min: rough.offsetSec - 1.5, max: rough.offsetSec + 1.5 });
    const confirmed = confirmAlignment(rough, check);
    expect(confirmed.sure).toBe(true);
    expect(Math.abs(confirmed.offsetSec - -5.2)).toBeLessThanOrEqual(0.04);
    expect(confirmAlignment(rough, check ? { ...check, offsetSec: check.offsetSec + 1 } : null).sure).toBe(false);
    expect(confirmAlignment(rough, null).sure).toBe(false);
  });

  it('[F-M12-34] music that repeats the same few seconds over and over, or another song, is not taken as sure', () => {
    const loop = song(5, { loop: 4 });
    const repeating = alignTracks(listen(loop, 30, 50, 0, { voice: false, shift: 0 }, 6), listen(loop, 0, 80, 3, { voice: false, shift: 0 }, 7))!;
    expect(repeating.sure).toBe(false);
    const other = alignTracks(listen(song(21), 30, 50, 0, { voice: true, shift: 0 }, 8), listen(song(22), 0, 80, 3, { voice: false, shift: 0 }, 9));
    expect(other?.sure ?? false).toBe(false);
  });

  it('[F-M12-76] the start another song seems to give is mostly told from a real one, which is always kept (D-187)', () => {
    let wrong = 0;
    for (let seed = 0; seed < 12; seed += 1) {
      const dance = listen(song(100 + seed), 30, 50, 0, { voice: true, shift: 0 }, seed);
      const same = alignTracks(dance, listen(song(100 + seed), 0, 80, 3, { voice: false, shift: 2 }, seed + 900))!;
      expect(credibleStart(same)).toBe(true);
      const other = alignTracks(dance, listen(song(300 + seed), 0, 80, 3, { voice: false, shift: 0 }, seed + 900));
      if (other && credibleStart(other)) wrong += 1;
    }
    expect(wrong).toBeLessThanOrEqual(3);
    // Not sure, but two of its three parts say the same.
    const doubtful = { offsetSec: 1, match: 0.2, margin: 0.01, onsets: 0, agreeing: 2, keyShift: 0, sure: false };
    expect([credibleStart(doubtful), credibleStart({ ...doubtful, agreeing: 1 })]).toEqual([true, false]);
  });

  it('[F-M12-34] readings are put on a fixed grid of the video time; too few give no track', () => {
    const samples: AudioSample[] = Array.from({ length: 120 }, (_, i) => ({ videoSec: 10 + i * 0.0213, chroma: new Array(12).fill(i), onset: i }));
    const track = toTrack(samples)!;
    expect(track.startSec).toBeCloseTo(10, 5);
    expect(track.onset.length).toBe(Math.floor((119 * 0.0213) * ALIGN_HZ) + 1);
    expect(toTrack(samples.slice(0, 10))).toBeNull();
    expect(alignTracks(toTrack(samples)!, toTrack(samples)!)).toBeNull();
  });

  it('[F-M12-117] another arrangement is never sure, wherever the scene was put in; titles, a farewell and a short video do no harm (D-237)', () => {
    const at = song(7);
    const rnd = random(3);
    const noise = () => rnd() * 2 - 1;
    // `where`: which second of the song is heard at a second of the video; null: something else.
    const whole = (seconds: number, where: (sec: number) => number | null, voice: boolean): AudioTrack => {
      const samples: AudioSample[] = [];
      for (let v = 0; v < seconds; v += 0.0427) {
        const t = where(v);
        samples.push({ videoSec: v, ...(t === null ? { chroma: new Array<number>(12).fill(0.01), onset: 0 } : at(t, { voice, shift: voice ? 0 : 3, noise })) });
      }
      return toTrack(samples)!;
    };
    const karaoke = whole(180, (t) => t, false);
    for (const put of [60, 120, 150]) {
      // Half a minute of other music from the same band, then the song goes on.
      const longer = alignWhole(whole(209, (t) => (t < put ? t : t < put + 30 ? 190 + t - put - 30 + 30 : t - 30), true), karaoke)!;
      expect([put, longer.sure, longer.drifts]).toEqual([put, false, true]);
    }
    expect(alignWhole(whole(178, (t) => t, true), karaoke)).toMatchObject({ sure: true, drifts: false });
    expect(alignWhole(whole(165, (t) => t + 5, true), karaoke)).toMatchObject({ sure: true, drifts: false });
    expect(alignWhole(whole(205, (t) => (t < 180 ? t : null), true), karaoke)).toMatchObject({ sure: true, drifts: false });
    expect(alignWhole(whole(170, (t) => t, true), whole(182, (t) => (t < 12 ? null : t - 12), false))).toMatchObject({ sure: true, drifts: false });
    expect([goesOn(209, 180, 0), goesOn(217, 199, 10), goesOn(180, 200, -5)]).toEqual([true, false, false]);
  });
});
