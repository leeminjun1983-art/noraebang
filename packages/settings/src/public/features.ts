/**
 * Feature switches (work order §17 "기능 활성화·비활성화"). Turning a feature off never breaks the
 * others. Plain data without dependencies: this file is part of the browser bundle.
 */
export const DEFAULT_FEATURES = {
  /** M02 song search. When off, only "add by link" remains. */
  search: true,
  /** Add a song by pasting a YouTube link (works without the search provider). */
  addByLink: true,
  /** The country's noraebang chart on the start screen (D-177); the review follows it either way. */
  karaokeChart: true,
  /** M07/M08 TV link, QR remote and multi-user rooms. */
  rooms: true,
  /** M05 lyrics panel. */
  lyrics: true,
  /** M06 pronunciation lyrics. */
  pronunciation: true,
  /** M06 user-submitted pronunciation corrections. */
  pronunciationSuggestions: true,
  /** M12/M13 Dance Coach. */
  danceCoach: true,
  /** M12 choreography video: the song's dance practice video in a second YouTube player (D-095). */
  danceVideo: true,
  /** §16 optional camera motion analysis (on-device only). */
  cameraAnalysis: true,
  /** M09 experimental phone microphone. */
  microphone: true,
  /** M09 singing score: the phone listens, the screen shows points after the song (D-254). */
  singingScore: true,
  /** M10 car mode. */
  carMode: true,
  /** M15 ad slots. */
  ads: true,
  /** M17 favorites and recent history. */
  favorites: true,
} as const satisfies Record<string, boolean>;

export type FeatureName = keyof typeof DEFAULT_FEATURES;
export type FeatureFlags = Record<FeatureName, boolean>;
export const FEATURE_NAMES = Object.keys(DEFAULT_FEATURES) as FeatureName[];

/** Accept whatever is well-formed; every missing or malformed switch keeps its default. */
export function sanitizeFeatures(raw: unknown): FeatureFlags {
  const source = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const flags = { ...DEFAULT_FEATURES } as FeatureFlags;
  for (const name of FEATURE_NAMES) {
    if (typeof source[name] === 'boolean') flags[name] = source[name];
  }
  return flags;
}
