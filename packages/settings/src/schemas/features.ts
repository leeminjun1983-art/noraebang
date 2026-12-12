import { z } from 'zod';

/** Feature switches (work order §17 "기능 활성화·비활성화"). Turning a feature off never breaks the others. */
export const FeatureFlagsSchema = z.object({
  /** M02 song search. When off, only "add by link" remains. */
  search: z.boolean().default(true),
  /** Add a song by pasting a YouTube link (works without the search provider). */
  addByLink: z.boolean().default(true),
  /** M07/M08 TV link, QR remote and multi-user rooms. */
  rooms: z.boolean().default(true),
  /** M05 lyrics panel. */
  lyrics: z.boolean().default(true),
  /** M06 pronunciation lyrics. */
  pronunciation: z.boolean().default(true),
  /** M06 user-submitted pronunciation corrections. */
  pronunciationSuggestions: z.boolean().default(true),
  /** M12/M13 Dance Coach. */
  danceCoach: z.boolean().default(true),
  /** §16 optional camera motion analysis (on-device only). */
  cameraAnalysis: z.boolean().default(true),
  /** M09 experimental phone microphone. */
  microphone: z.boolean().default(true),
  /** M10 car mode. */
  carMode: z.boolean().default(true),
  /** M15 ad slots. */
  ads: z.boolean().default(true),
  /** M17 favorites and recent history. */
  favorites: z.boolean().default(true),
});
export type FeatureFlags = z.infer<typeof FeatureFlagsSchema>;
export type FeatureName = keyof FeatureFlags;
export const FEATURE_NAMES = Object.keys(FeatureFlagsSchema.shape) as FeatureName[];
