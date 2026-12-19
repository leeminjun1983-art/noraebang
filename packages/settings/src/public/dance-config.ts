import { defaultCharacterCatalog, sanitizeCharacterCatalog, type CharacterCatalog } from '@gk/dance-characters/definitions';

/**
 * M12 / M13 operator settings (work order §17 "안무 데이터 관리", "캐릭터 관리").
 * Plain data for the browser; the server validates the same shape with its schema.
 */
export interface DanceConfig {
  /** Which characters are offered, and which one is shown before a dancer chose. */
  characters: CharacterCatalog;
  /**
   * D-104: only songs whose choreography was learned from their dance video get the coach; the
   * practice routine and registered choreography are not offered. Off: as before D-104.
   */
  learnedOnly: boolean;
  /** Songs without registered choreography get the practice routine. Off: such songs show "not supported". */
  basicPractice: boolean;
  /** Tempo of the practice routine until the dancer sets the tempo of the song. */
  defaultBpm: number;
  /** Off: every device gets the simple 2D view. */
  prefer3d: boolean;
  /**
   * Where the browser loads the pose model for camera analysis from: empty = the publisher's
   * public address, or a path on this server (for example "/pose/pose_landmarker_lite.task").
   */
  cameraModelPath: string;
}

export const DANCE_BPM_RANGE = [40, 240] as const;
/** Empty, or a path on this server. Never another host: "//host/…" is refused. */
export const CAMERA_MODEL_PATH_PATTERN = /^(?:|\/[A-Za-z0-9._-][A-Za-z0-9._\-/]{0,199})$/;

export function defaultDanceConfig(): DanceConfig {
  return { characters: defaultCharacterCatalog(), learnedOnly: true, basicPractice: true, defaultBpm: 100, prefer3d: true, cameraModelPath: '' };
}

/** Forgiving reader for the browser: anything unexpected falls back to the defaults. */
export function sanitizeDanceConfig(raw: unknown): DanceConfig {
  const fallback = defaultDanceConfig();
  if (typeof raw !== 'object' || raw === null) return fallback;
  const source = raw as Record<string, unknown>;
  const bpm = source.defaultBpm;
  const path = source.cameraModelPath;
  return {
    characters: sanitizeCharacterCatalog(source.characters),
    learnedOnly: typeof source.learnedOnly === 'boolean' ? source.learnedOnly : fallback.learnedOnly,
    basicPractice: typeof source.basicPractice === 'boolean' ? source.basicPractice : fallback.basicPractice,
    defaultBpm: typeof bpm === 'number' && Number.isFinite(bpm) && bpm >= DANCE_BPM_RANGE[0] && bpm <= DANCE_BPM_RANGE[1] ? bpm : fallback.defaultBpm,
    prefer3d: typeof source.prefer3d === 'boolean' ? source.prefer3d : fallback.prefer3d,
    cameraModelPath: typeof path === 'string' && CAMERA_MODEL_PATH_PATTERN.test(path) && !path.includes('..') ? path : '',
  };
}
