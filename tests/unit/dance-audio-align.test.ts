import { describe, expect, it } from 'vitest';
import { alignTracks, confirmAlignment, toTrack, type AudioSample } from '@gk/dance-coach';
import { AudioFeatureReader, videoClock } from '../../apps/admin/src/lib/learn/audio-features';

const RATE = 16_000;

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/**
 * A made-up song as sound: a chord every half second (three tones), a melody (the singer) and a
 * drum hit on every beat (120 a minute) with changing strength.
 */
function songSound(seed: number) {
  const rnd = random(seed);
  const chords = Array.from({ length: 400 }, () => [Math.floor(rnd() * 12), Math.floor(rnd() * 12), Math.floor(rnd() * 12)]);
  const melody = Array.from({ length: 1600 }, () => Math.floor(rnd() * 12));
  const accents = Array.from({ length: 800 }, () => 0.3 + rnd() * 0.7);
  const hz = (pitchClass: number, octave: number) => 440 * 2 ** ((pitchClass - 9) / 12 + (octave - 4));
  // `tone`: the clock of the tones (the sound card's at 2×, so the pitch stays as YouTube keeps it).
  return (t: number, parts: { voice: boolean; shift: number }, tone = t) => {
    if (t < 0) return 0;
    const chord = chords[Math.floor(t * 2) % chords.length]!;
    let v = 0;
    for (const note of chord) v += 0.2 * Math.sin(2 * Math.PI * hz((note + parts.shift) % 12, 4) * tone);
    if (parts.voice) v += 0.15 * Math.sin(2 * Math.PI * hz((melody[Math.floor(t * 8) % melody.length]! + parts.shift) % 12, 5) * tone);
    const sinceBeat = t * 2 - Math.floor(t * 2);
    const beatSec = sinceBeat / 2;
    if (beatSec < 0.05) v += accents[Math.floor(t * 2) % accents.length]! * Math.exp(-beatSec * 60) * Math.sin(2 * Math.PI * 60 * beatSec);
    return v;
  };
}

/** What the reader makes of video time [from, to) of a video holding the song from `songStartsAt`. */
function hear(sound: ReturnType<typeof songSound>, from: number, to: number, songStartsAt: number, parts: { voice: boolean; shift: number }, rate = 1, delay = 0): AudioSample[] {
  const reader = new AudioFeatureReader(RATE);
  const samples: AudioSample[] = [];
  const block = 128 * 8;
  // The sound card's clock starts at 100 s; the video started at `from` when it read 100.
  const audioZero = 100;
  // `rate`: the player's speed (the song's pitch kept, as YouTube does); `delay`: seconds the shared
  // sound arrives late, so the video time put on a reading is that much (× rate) too early.
  for (let start = 0; start < ((to - from) / rate) * RATE; start += block) {
    const pcm = new Float32Array(block);
    for (let i = 0; i < block; i += 1) {
      const real = (start + i) / RATE;
      // Pitch kept at 2×: the same tones, the song's events twice as fast.
      const songTime = from + real * rate - songStartsAt;
      pcm[i] = sound(songTime, parts, rate === 1 ? songTime : real);
    }
    for (const reading of reader.push(pcm, audioZero + start / RATE)) samples.push({ videoSec: from + (reading.audioSec - audioZero - delay) * rate, chroma: reading.chroma, onset: reading.onset });
  }
  return samples;
}

describe('the timing of a dance found from the sound of the two videos (D-120)', () => {
  it('[F-M12-34] the sound of a dance video and of a backing track two semitones up with a longer intro give their offset', () => {
    const sound = songSound(3);
    const dance = toTrack(hear(sound, 40, 60, 1.5, { voice: true, shift: 0 }))!;
    const karaoke = toTrack(hear(sound, 5, 85, 9.84, { voice: false, shift: 2 }))!;
    const result = alignTracks(dance, karaoke)!;
    expect(Math.abs(result.offsetSec - (1.5 - 9.84))).toBeLessThanOrEqual(0.05);
    expect(result.keyShift).toBe(2);
    expect(result.sure).toBe(true);
  });

  it('[F-M12-34] the noraebang video heard at 2× gives a rough answer; heard again at normal speed it gives the number, the late sound cancelling out', () => {
    const sound = songSound(9);
    const delay = 0.12;
    const dance = toTrack(hear(sound, 40, 60, 0.7, { voice: true, shift: 0 }, 1, delay))!;
    const rough = alignTracks(dance, toTrack(hear(sound, 10, 90, 12.3, { voice: false, shift: 0 }, 2, delay))!)!;
    // Off by the late sound counted at 2× on one side and 1× on the other: about `delay`.
    expect(Math.abs(rough.offsetSec - (0.7 - 12.3))).toBeLessThanOrEqual(delay + 0.1);
    const checkFrom = 40 - rough.offsetSec - 2;
    const check = alignTracks(dance, toTrack(hear(sound, checkFrom, checkFrom + 24, 12.3, { voice: false, shift: 0 }, 1, delay))!, { min: rough.offsetSec - 1.5, max: rough.offsetSec + 1.5 });
    const result = confirmAlignment(rough, check);
    expect(Math.abs(result.offsetSec - (0.7 - 12.3))).toBeLessThanOrEqual(0.05);
    expect(result.sure).toBe(true);
  });

  it('[F-M12-34] the video time is read from the player\'s rough clock: the median of many pairs, at the speed played', () => {
    // The player reports its time in steps of 0.25 s; the true line is video = 30 + 2 × (sound − 100).
    const pairs = Array.from({ length: 40 }, (_, i) => {
      const audioSec = 100 + i * 0.1;
      const truth = 30 + 2 * (audioSec - 100);
      return { audioSec, videoSec: Math.floor(truth * 4) / 4 };
    });
    const clock = videoClock(pairs, 2)!;
    expect(Math.abs(clock(102) - 34)).toBeLessThan(0.15);
    expect(videoClock(pairs.slice(0, 3), 2)).toBeNull();
  });
});
