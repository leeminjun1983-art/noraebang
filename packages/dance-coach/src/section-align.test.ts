import { describe, expect, it } from 'vitest';
import { toTrack, type AudioSample, type AudioTrack } from './audio-align';
import { alignSections, readSections, sectionOffset } from './section-align';

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const SCALE = [0, 2, 4, 5, 7, 9, 11];

/**
 * A made-up pop song of 180 s, 120 beats a minute: every part (verse, chorus, bridge) goes round
 * its own four chords of the same scale, two seconds each, with a melody on top; parts come back.
 */
function song(seed: number) {
  const rnd = random(seed);
  const parts = Array.from({ length: 4 }, () => ({
    chords: Array.from({ length: 4 }, () => Math.floor(rnd() * 7)),
    melody: Array.from({ length: 80 }, () => SCALE[Math.floor(rnd() * 7)]!),
  }));
  const order = [0, 1, 2, 0, 1, 2, 3, 2, 2];
  return (t: number): { chord: number[]; melody: number } | null => {
    if (t < 0 || t >= 180) return null;
    const part = parts[order[Math.floor(t / 20)]!]!;
    const degree = part.chords[Math.floor(t / 2) % 4]!;
    return { chord: [0, 2, 4].map((step) => SCALE[(degree + step) % 7]!), melody: part.melody[Math.floor((t % 20) * 4)]! };
  };
}

/** What is heard of a video: `songAt(video time)` is the song's time there, or null (a scene without the song). */
function hear(at: ReturnType<typeof song>, seconds: number, songAt: (v: number) => number | null, options: { voice: boolean; shift?: number; noise?: number }, seed: number): AudioTrack {
  const rnd = random(seed);
  const samples: AudioSample[] = [];
  for (let v = 0; v < seconds; v += 0.0427) {
    const t = songAt(v);
    const now = t === null ? null : at(t);
    const chroma = Array.from({ length: 12 }, () => rnd() * (options.noise ?? 0.6));
    if (now) {
      for (const note of now.chord) chroma[(note + (options.shift ?? 0)) % 12]! += 1;
      if (options.voice) chroma[(now.melody + (options.shift ?? 0)) % 12]! += 0.8;
    }
    samples.push({ videoSec: v, chroma, onset: 0 });
  }
  return toTrack(samples)!;
}

describe('a music video matched section by section (D-147) [F-M12-47]', () => {
  const at = song(7);
  // The karaoke video: a title card of 8 s, then the song without the singer.
  const karaoke = hear(at, 188, (v) => v - 8, { voice: false }, 1);
  /** Largest error in seconds, a few seconds around each cut left out. */
  const errors = (result: ReturnType<typeof alignSections>, truth: (songSec: number) => number, cuts: number[] = []) => {
    let worst = 0;
    for (let s = 5; s < 175; s += 0.5) {
      if (cuts.some((cut) => Math.abs(cut - s) < 4)) continue;
      worst = Math.max(worst, Math.abs(sectionOffset(result!.sections, s + 8) - (truth(s) - (s + 8))));
    }
    return worst;
  };

  it('a story before the song and a scene in the middle', () => {
    // 30 s of story, the song, 25 s of scene after 95 s of it, then the rest.
    const mv = hear(at, 240, (v) => (v < 125 ? v - 30 : v < 150 ? null : v - 55), { voice: true, shift: 0 }, 2);
    const result = alignSections(mv, karaoke)!;
    expect(result).toMatchObject({ clear: true, cuts: 1 });
    expect(errors(result, (s) => (s < 95 ? s + 30 : s + 55), [95])).toBeLessThanOrEqual(0.5);
  });

  it('a version 5 % faster or slower, in another key', () => {
    for (const tempo of [1.05, 0.95]) {
      const mv = hear(at, 200, (v) => (v - 3) * tempo, { voice: true, shift: 2 }, 3);
      const result = alignSections(mv, karaoke)!;
      expect(result.clear, String(tempo)).toBe(true);
      expect(errors(result, (s) => s / tempo + 3), String(tempo)).toBeLessThanOrEqual(0.7);
    }
  });

  it('a video of the same recording is one section', () => {
    const result = alignSections(hear(at, 185, (v) => v - 4, { voice: true }, 4), karaoke)!;
    expect(result.clear).toBe(true);
    expect(result.sections).toHaveLength(1);
    expect(result.sections[0]!.offsetSec).toBeCloseTo(-4, 0);
  });

  it('another song is not taken', () => {
    for (let seed = 21; seed < 45; seed += 1) {
      const result = alignSections(hear(song(seed), 200, (v) => v - 5, { voice: true }, seed), karaoke)!;
      expect(result.clear, `${seed} ${JSON.stringify({ ...result, sections: result.sections.length })}`).toBe(false);
    }
  }, 60_000);

  it('stored sections are read only when well formed', () => {
    expect(readSections([{ fromSec: 0, offsetSec: -4 }, { fromSec: 90, offsetSec: 20 }])).toHaveLength(2);
    for (const bad of [null, 'x', [{ fromSec: 5 }], [{ fromSec: 9, offsetSec: 0 }, { fromSec: 3, offsetSec: 0 }], [{ fromSec: 0, offsetSec: Number.NaN }]]) expect(readSections(bad)).toEqual([]);
    expect(sectionOffset([], 10, 3)).toBe(3);
  });
});
