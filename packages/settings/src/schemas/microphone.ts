import { MIC_SENDER_RANGE, MIC_STUN_LIMIT, STUN_URL_PATTERN } from '@gk/microphone';
import { z } from 'zod';

/** M09 — the experimental phone microphone: STUN servers and how many microphones a screen plays. */
export const MicrophoneConfigSchema = z.object({
  stunUrls: z
    .array(z.string().max(280).regex(STUN_URL_PATTERN, 'expected "stun:host" or "stun:host:port"'))
    .max(MIC_STUN_LIMIT)
    .default([])
    .transform((list) => [...new Set(list)]),
  maxSenders: z.number().int().min(MIC_SENDER_RANGE[0]).max(MIC_SENDER_RANGE[1]).default(2),
});
