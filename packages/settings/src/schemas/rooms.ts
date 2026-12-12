import { z } from 'zod';

const GuestPermissions = z.object({
  /** Play, pause, restart, next song. */
  playback: z.boolean().default(true),
  /** Change the order, play at once, remove other people's reservations. */
  queueOrder: z.boolean().default(false),
  /** Lyrics mode and skin of the screen. */
  display: z.boolean().default(true),
});

/** M07 / M08 — limits of rooms, and what guests may do in a newly opened room (the host can change it). */
export const RoomsConfigSchema = z.object({
  /** People (and screens) in one room. The room domain itself never allows more than 100. */
  maxMembers: z.number().int().min(2).max(100).default(30),
  /** Rooms the server keeps at the same time; opening one more is refused. */
  maxRooms: z.number().int().min(1).max(5000).default(300),
  /** A room nobody is connected to is removed after this many hours. */
  idleHours: z.number().int().min(1).max(72).default(12),
  guestPermissions: GuestPermissions.default({ playback: true, queueOrder: false, display: true }),
});

export type RoomsConfig = z.output<typeof RoomsConfigSchema>;
