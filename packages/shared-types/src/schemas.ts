/**
 * Validating schemas for the shared models. Server-side entry point (`@gk/shared-types/schemas`):
 * the browser bundle must stay free of the validation library, so nothing here is exported from
 * the package's main entry.
 */
import { z } from 'zod';
import { COUNTRY_CODE_PATTERN, LANGUAGE_TAG_PATTERN } from './locale';
import { PLAYBACK_STATUSES, SONG_VERSIONS, VIDEO_ID_PATTERN, VIDEO_KINDS, type Video } from './video';

export const CountryCodeSchema = z.string().regex(COUNTRY_CODE_PATTERN, 'invalid country code');
export const LanguageTagSchema = z.string().regex(LANGUAGE_TAG_PATTERN, 'invalid language tag');
export const VideoIdSchema = z.string().regex(VIDEO_ID_PATTERN, 'invalid video id');

export const VideoSchema = z.object({
  videoId: VideoIdSchema,
  title: z.string().trim().min(1).max(300),
  channelId: z.string().max(128).default(''),
  channelTitle: z.string().max(200).default(''),
  durationSec: z.number().int().min(0).max(86_400).nullable().default(null),
  kind: z.enum(VIDEO_KINDS).default('other'),
  trusted: z.boolean().default(false),
  playback: z.enum(PLAYBACK_STATUSES).optional(),
  songTitle: z.string().max(200).default(''),
  artist: z.string().max(200).default(''),
  version: z.enum(SONG_VERSIONS).optional(),
  versions: z
    .array(
      z.object({
        videoId: VideoIdSchema,
        version: z.enum(SONG_VERSIONS),
        title: z.string().max(300),
        durationSec: z.number().int().min(0).max(86_400).nullable(),
        playback: z.enum(PLAYBACK_STATUSES).optional(),
      }),
    )
    .max(10)
    .optional(),
});

// Compile-time proof that the schema and the hand-written `Video` interface describe the same shape.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const videoShapeMatches: Same<z.infer<typeof VideoSchema>, Video> = true;
void videoShapeMatches;
