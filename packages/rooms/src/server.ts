import { z } from 'zod';
import { MEMBER_ID_PATTERN, ROOM_ID_PATTERN, ROOM_TOKEN_PATTERN } from './codes';
import type { ClientMessage } from './protocol';
import { ROOM_DANCE_DIFFICULTIES, ROOM_DEVICES, ROOM_LYRICS_MODES, ROOM_PLAYBACK_STATUSES, SIGNAL_DATA_MAX, SIGNAL_KINDS, TRANSPORT_ACTIONS } from './types';

/**
 * Server entry point (`@gk/rooms/server`): strict schemas for everything a browser sends.
 * Field sizes are bounded here; the queue reducer then cleans the content itself.
 */
const entryId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);

const Video = z.object({
  videoId: z.string().max(20),
  title: z.string().max(600),
  channelTitle: z.string().max(400),
  durationSec: z.number().nullable(),
  kind: z.string().max(24),
  songTitle: z.string().max(400),
  artist: z.string().max(400),
});

const QueueCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('add'), video: Video, position: z.enum(['end', 'next']).optional() }),
  z.object({ type: z.literal('playNow'), video: Video, replace: z.boolean().optional() }),
  z.object({ type: z.literal('remove'), entryId }),
  z.object({ type: z.literal('move'), entryId, toIndex: z.number().int().min(0).max(1000) }),
  z.object({ type: z.literal('playNext'), entryId }),
  z.object({ type: z.literal('jump'), entryId }),
  z.object({ type: z.literal('advance'), reason: z.enum(['ended', 'skip', 'error']), currentEntryId: entryId.nullable().optional() }),
  z.object({ type: z.literal('clear') }),
  z.object({ type: z.literal('updateSettings'), settings: z.object({ allowDuplicates: z.boolean().optional(), maxItems: z.number().int().min(1).max(1000).optional() }) }),
  z.object({ type: z.literal('describe'), videoId: z.string().max(20), title: z.string().max(600), channelTitle: z.string().max(400).optional(), durationSec: z.number().nullable().optional() }),
]);

const DisplayPatch = z.object({
  lyricsMode: z.enum(ROOM_LYRICS_MODES).optional(),
  lyricsTarget: z.string().max(16).nullable().optional(),
  skin: z.string().max(32).nullable().optional(),
  dance: z.boolean().optional(),
  danceDifficulty: z.enum(ROOM_DANCE_DIFFICULTIES).optional(),
  danceCharacter: z.string().max(40).nullable().optional(),
});

const PermissionsPatch = z.object({ playback: z.boolean().optional(), queueOrder: z.boolean().optional(), display: z.boolean().optional() });

export const RoomCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('queue'), command: QueueCommandSchema }),
  z.object({ type: z.literal('transport'), action: z.enum(TRANSPORT_ACTIONS), positionSec: z.number().min(0).max(86_400).optional() }),
  z.object({ type: z.literal('display'), patch: DisplayPatch }),
  z.object({ type: z.literal('rename'), name: z.string().max(200) }),
  z.object({ type: z.literal('permissions'), patch: PermissionsPatch }),
  z.object({ type: z.literal('kick'), memberId: z.string().regex(MEMBER_ID_PATTERN) }),
  z.object({ type: z.literal('rotateInvite') }),
  z.object({ type: z.literal('end') }),
  z.object({ type: z.literal('leave') }),
]);

export const ClientMessageSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hello'), v: z.number().int(), room: z.string().regex(ROOM_ID_PATTERN), member: z.string().regex(MEMBER_ID_PATTERN), key: z.string().regex(ROOM_TOKEN_PATTERN) }),
  z.object({ t: z.literal('cmd'), id: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), c: RoomCommandSchema }),
  z.object({
    t: z.literal('report'),
    entryId: entryId.nullable(),
    status: z.enum(ROOM_PLAYBACK_STATUSES),
    positionSec: z.number().min(0).max(86_400),
    rate: z.number().min(0.25).max(4),
  }),
  z.object({ t: z.literal('signal'), to: z.string().regex(MEMBER_ID_PATTERN), kind: z.enum(SIGNAL_KINDS), data: z.string().max(SIGNAL_DATA_MAX) }),
  z.object({ t: z.literal('ping') }),
]);

/** Read one message of a browser. Null when it is not a valid message. */
export function parseClientMessage(text: string): ClientMessage | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const result = ClientMessageSchema.safeParse(raw);
  // The schema is the contract of the protocol: what passes it is a ClientMessage.
  return result.success ? (result.data as ClientMessage) : null;
}

/** Body of "create a room" (POST /api/rooms). */
export const CreateRoomSchema = z.object({
  name: z.string().max(200),
  device: z.enum(ROOM_DEVICES).default('screen'),
  /** The songs of the browser that opens the room (read forgivingly; anything unreadable starts empty). */
  queue: z.unknown().optional(),
  display: DisplayPatch.optional(),
});

/** A place a browser already has: joining again continues it instead of adding a second member. */
const Resume = z.object({ room: z.string().regex(ROOM_ID_PATTERN), member: z.string().regex(MEMBER_ID_PATTERN), key: z.string().regex(ROOM_TOKEN_PATTERN) });

/** Body of "join a room" (POST /api/rooms/join): exactly one of code, token (guest link) or hostToken (host link). */
export const JoinRoomSchema = z
  .object({
    code: z.string().max(64).optional(),
    token: z.string().regex(ROOM_TOKEN_PATTERN).optional(),
    hostToken: z.string().regex(ROOM_TOKEN_PATTERN).optional(),
    name: z.string().max(200),
    device: z.enum(ROOM_DEVICES).default('remote'),
    resume: Resume.optional(),
  })
  .refine((value) => [value.code, value.token, value.hostToken].filter((item) => item !== undefined).length === 1, { message: 'give exactly one of code, token or hostToken' });

/** Body of "is my place still there?" (POST /api/rooms/resume). */
export const ResumeRoomSchema = Resume;
