import { BASIC_CHARACTER_ID, CHARACTER_IDS } from '@gk/dance-characters/definitions';
import { z } from 'zod';
import { CAMERA_MODEL_PATH_PATTERN, DANCE_BPM_RANGE } from '../public/dance-config';

const CharacterId = z.string().refine((id) => CHARACTER_IDS.includes(id), 'unknown character');

/** M12 / M13 — characters on offer, the practice routine, the view and the pose model. */
export const DanceConfigSchema = z.object({
  characters: z
    .object({
      enabled: z
        .array(CharacterId)
        .max(CHARACTER_IDS.length)
        .default([...CHARACTER_IDS])
        // The basic dancer is what is shown when another character cannot be used: it stays.
        .transform((list) => CHARACTER_IDS.filter((id) => id === BASIC_CHARACTER_ID || list.includes(id))),
      defaultId: CharacterId.default(BASIC_CHARACTER_ID),
    })
    .default({ enabled: [...CHARACTER_IDS], defaultId: BASIC_CHARACTER_ID })
    .refine((value) => value.enabled.includes(value.defaultId), { message: 'the default character must be one of the offered characters', path: ['defaultId'] }),
  /** D-104: the coach dances only songs whose choreography was learned from their dance video. */
  learnedOnly: z.boolean().default(true),
  basicPractice: z.boolean().default(true),
  defaultBpm: z.number().int().min(DANCE_BPM_RANGE[0]).max(DANCE_BPM_RANGE[1]).default(100),
  prefer3d: z.boolean().default(true),
  cameraModelPath: z
    .string()
    .regex(CAMERA_MODEL_PATH_PATTERN, 'expected nothing, or a path on this server such as "/pose/pose_landmarker_lite.task"')
    .refine((value) => !value.includes('..'), 'the path must not contain ".."')
    .default(''),
});
