import { ADAPTER_IDS, TARGET_SCRIPTS } from '@gk/pronunciation';
import { z } from 'zod';

const Script = z.enum(TARGET_SCRIPTS);

/** M06 — which converters are offered and which script each app language gets by default. */
export const PronunciationConfigSchema = z.object({
  disabledAdapters: z
    .array(z.enum(ADAPTER_IDS))
    .max(ADAPTER_IDS.length)
    .default([])
    .transform((list) => ADAPTER_IDS.filter((id) => list.includes(id))),
  defaults: z
    .record(z.string().regex(/^[a-z]{2,3}$/, 'expected a language code such as "ko"'), Script)
    .refine((value) => Object.keys(value).length <= 60, 'too many languages')
    .default({ ko: 'hangul', ja: 'katakana' }),
  fallback: Script.default('latin'),
});

/** M05 — where lyrics may come from. Lyrics registered by the operator are always used. */
export const LyricsConfigSchema = z.object({
  /** Built-in lyrics of public-domain traditional songs. */
  builtinEnabled: z.boolean().default(true),
  /** The licensed lyrics provider, when one is connected to the server (none ships with the app). */
  providerEnabled: z.boolean().default(true),
});
