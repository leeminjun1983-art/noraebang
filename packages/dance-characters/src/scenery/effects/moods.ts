import type { GradeSpec, PictureSpec } from '../types';

/** Colors by the mood of a song, laid over the colors a stage has of its own. */
export const MOODS = ['stage', 'party', 'warm', 'dream', 'night', 'film'] as const;
export type Mood = (typeof MOODS)[number];

export interface MoodSpec extends GradeSpec {
  /** Multiplier for the strength of the bloom. */
  bloom: number;
}

export const MOOD_SPECS: Readonly<Record<Mood, MoodSpec>> = Object.freeze({
  /** The stage as its maker colored it. */
  stage: { exposure: 1, contrast: 1, saturation: 1, shadows: [1, 1, 1], highlights: [1, 1, 1], vignette: 0, grain: 0, bloom: 1 },
  /** Fast dance songs: strong colors, violet darks. */
  party: { exposure: 1.06, contrast: 1.08, saturation: 1.25, shadows: [1.12, 0.92, 1.4], highlights: [1.02, 0.97, 1.05], vignette: 0.08, grain: 0, bloom: 1.3 },
  /** Ballads and trot: the light of an evening lamp. */
  warm: { exposure: 1.05, contrast: 1, saturation: 1, shadows: [1.35, 1.02, 0.78], highlights: [1.08, 1, 0.86], vignette: 0.08, grain: 0, bloom: 1.05 },
  /** Dreamy songs: soft, pale, pink and lilac. */
  dream: { exposure: 1.1, contrast: 0.86, saturation: 0.88, shadows: [1.18, 0.98, 1.35], highlights: [1.04, 0.96, 1.05], vignette: 0, grain: 0, bloom: 1.5 },
  /** Hip-hop and slow R&B: cold and dark. */
  night: { exposure: 0.9, contrast: 1.12, saturation: 0.78, shadows: [0.78, 0.98, 1.3], highlights: [0.92, 0.98, 1.08], vignette: 0.18, grain: 0.05, bloom: 1 },
  /** Rock and old songs: teal darks, orange lights and a little grain, as in the cinema. */
  film: { exposure: 1, contrast: 1.12, saturation: 0.9, shadows: [0.75, 1.1, 1.22], highlights: [1.09, 1, 0.88], vignette: 0.14, grain: 0.2, bloom: 0.85 },
});

type Rgb = readonly [number, number, number];
const each = (a: Rgb, b: Rgb, make: (a: number, b: number) => number): Rgb => [make(a[0], b[0]), make(a[1], b[1]), make(a[2], b[2])];
const times = (a: number, b: number) => a * b;

/** The picture of a stage in a mood. */
export function moodPicture({ grade, bloom }: PictureSpec, mood: Mood): PictureSpec {
  const over = MOOD_SPECS[mood];
  return {
    grade: {
      exposure: grade.exposure * over.exposure,
      contrast: grade.contrast * over.contrast,
      saturation: grade.saturation * over.saturation,
      shadows: each(grade.shadows, over.shadows, times),
      highlights: each(grade.highlights, over.highlights, times),
      vignette: Math.min(1, grade.vignette + over.vignette),
      grain: Math.min(1, grade.grain + over.grain),
    },
    bloom: { ...bloom, strength: bloom.strength * over.bloom },
  };
}

/** The picture between two others: 0 the first, 1 the second. */
export function mixPictures(from: PictureSpec, to: PictureSpec, part: number): PictureSpec {
  const mix = (a: number, b: number) => a + (b - a) * part;
  return {
    grade: {
      exposure: mix(from.grade.exposure, to.grade.exposure),
      contrast: mix(from.grade.contrast, to.grade.contrast),
      saturation: mix(from.grade.saturation, to.grade.saturation),
      shadows: each(from.grade.shadows, to.grade.shadows, mix),
      highlights: each(from.grade.highlights, to.grade.highlights, mix),
      vignette: mix(from.grade.vignette, to.grade.vignette),
      grain: mix(from.grade.grain, to.grade.grain),
    },
    bloom: { strength: mix(from.bloom.strength, to.bloom.strength), radius: mix(from.bloom.radius, to.bloom.radius), threshold: mix(from.bloom.threshold, to.bloom.threshold) },
  };
}
