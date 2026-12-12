import { applyColorOverrides, DEFAULT_SKIN_ID, getSkin, isHexColor, isSkinId, SKIN_COLOR_KEYS, SKIN_IDS, validateSkin } from '@gk/themes';
import { z } from 'zod';
import type { ThemesConfig } from '../public/themes-config';

const HexColor = z.string().refine(isHexColor, 'expected a color like #1a2b3c');

const ColorOverridesSchema = z
  .record(z.string(), HexColor)
  .refine((value) => Object.keys(value).every((k) => (SKIN_COLOR_KEYS as readonly string[]).includes(k)), {
    message: `unknown color token (allowed: ${SKIN_COLOR_KEYS.join(', ')})`,
  });

/** M11 skin management: which skins are offered, the default, and optional color overrides. */
export const ThemesConfigSchema = z
  .object({
    enabled: z
      .array(z.string().refine(isSkinId, 'unknown skin id'))
      .min(1, 'at least one skin must stay enabled')
      .default([...SKIN_IDS]),
    defaultSkin: z.string().refine(isSkinId, 'unknown skin id').default(DEFAULT_SKIN_ID),
    overrides: z.record(z.string().refine(isSkinId, 'unknown skin id'), ColorOverridesSchema).default({}),
  })
  .superRefine((value, ctx) => {
    if (!value.enabled.includes(value.defaultSkin)) {
      ctx.addIssue({ code: 'custom', path: ['defaultSkin'], message: 'the default skin must be one of the enabled skins' });
    }
    // Reject color edits that would make text unreadable (WCAG AA contrast).
    for (const [skinId, overrides] of Object.entries(value.overrides)) {
      const result = validateSkin(applyColorOverrides(getSkin(skinId), overrides));
      for (const issue of result.contrast) {
        ctx.addIssue({
          code: 'custom',
          path: ['overrides', skinId],
          message: `low contrast: ${issue.fg} on ${issue.bg} is ${issue.ratio}:1 (needs ${issue.min}:1)`,
        });
      }
    }
  });

// Compile-time proof that the schema output matches the plain `ThemesConfig` used by the browser.
const themesShapeMatches: z.infer<typeof ThemesConfigSchema> extends ThemesConfig ? true : false = true;
void themesShapeMatches;
