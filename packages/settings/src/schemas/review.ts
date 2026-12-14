import { z } from 'zod';

/**
 * M14 — pace of the review queue (the operator's device plays unverified videos for a moment in
 * the official player). Limits keep bulk playback moderate; they are the operator's to choose.
 */
export const ReviewConfigSchema = z.object({
  /** Videos the operator's devices may review within 24 hours; the server refuses more. */
  dailyMax: z.number().int().min(100).max(10_000).default(5000),
  /** Pause between two videos, in seconds. */
  gapSeconds: z.number().int().min(1).max(30).default(2),
});

export type ReviewConfig = z.output<typeof ReviewConfigSchema>;
