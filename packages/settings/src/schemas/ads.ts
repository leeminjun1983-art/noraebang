import { AD_LIMITS, AD_ROTATE_RANGE, AD_SLOTS, cleanAdText, isAdId, isAdLocale, isSafeAdLink } from '@gk/advertising';
import { z } from 'zod';

const text = (max: number) => z.string().max(max * 2).transform((value) => cleanAdText(value, max));

const PromotionSchema = z
  .object({
    id: z.string().refine(isAdId, 'expected lower-case letters, digits and "-" (at most 40)'),
    enabled: z.boolean().default(true),
    title: text(AD_LIMITS.title).refine((value) => value !== '', 'the title is empty'),
    body: text(AD_LIMITS.body).default(''),
    linkUrl: z.string().max(AD_LIMITS.linkUrl).default('').refine(isSafeAdLink, 'expected nothing, a path of this site ("/ko/tv/") or an https address'),
    linkLabel: text(AD_LIMITS.linkLabel).default(''),
    slots: z.array(z.enum(AD_SLOTS)).min(1, 'choose at least one place').transform((list) => AD_SLOTS.filter((slot) => list.includes(slot))),
    locale: z.string().default('').refine(isAdLocale, 'expected nothing or a language code such as "ko"'),
  })
  .transform((value) => (value.linkUrl === '' ? { ...value, linkLabel: '' } : value));

/** M15 — ad slots, house promotions and the (optional) external provider. */
export const AdsConfigSchema = z.object({
  slots: z.object({ search: z.boolean().default(true), queue: z.boolean().default(true), home: z.boolean().default(true) }).default({ search: true, queue: true, home: true }),
  builtin: z.boolean().default(true),
  promotions: z
    .array(PromotionSchema)
    .max(AD_LIMITS.promotions)
    .default([])
    .superRefine((list, context) => {
      const seen = new Set<string>();
      list.forEach((item, index) => {
        if (seen.has(item.id)) context.addIssue({ code: 'custom', message: `"${item.id}" is used twice`, path: [index, 'id'] });
        seen.add(item.id);
      });
    }),
  provider: z
    .object({
      id: z.string().default('').refine((value) => value === '' || isAdId(value), 'expected nothing or a provider id'),
      clientId: text(AD_LIMITS.providerClient).default(''),
    })
    .default({ id: '', clientId: '' }),
  rotateSec: z.number().int().min(AD_ROTATE_RANGE[0]).max(AD_ROTATE_RANGE[1]).default(30),
});
