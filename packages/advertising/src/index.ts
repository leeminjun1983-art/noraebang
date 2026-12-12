/**
 * M15 — advertising and house promotions (work order §18).
 *
 * The service is free. What this module shows are *house promotions*: short notes of the service
 * about itself, written by the operator or built in. They sit in spaces of their own in the page
 * flow — never over the video, the lyrics or a control, and never in place of an ad of the
 * YouTube player.
 *
 * An external ad network is a separate step: it needs an account, an approval and a check of its
 * policies against the YouTube API policies. This module only has the place where one plugs in
 * (`AdProvider`); none is shipped, and nothing of a provider is loaded unless one is both
 * registered in the code and configured by the operator.
 *
 * Plain data and functions without dependencies: part of the browser bundle.
 */

/** Where a promotion may appear. */
export const AD_SLOTS = ['search', 'queue', 'home'] as const;
export type AdSlotId = (typeof AD_SLOTS)[number];
export const isAdSlot = (value: unknown): value is AdSlotId => typeof value === 'string' && (AD_SLOTS as readonly string[]).includes(value);

/** Promotions that come with the app; their words are in the message catalogs (every language). */
export const BUILTIN_PROMOTIONS = [
  { id: 'builtin-tv', messageKey: 'tv', href: 'tv', slots: ['home', 'search'] },
  { id: 'builtin-remote', messageKey: 'remote', href: null, slots: ['queue'] },
  { id: 'builtin-dance', messageKey: 'dance', href: null, slots: ['home', 'queue'] },
] as const satisfies ReadonlyArray<{ id: string; messageKey: string; href: 'tv' | null; slots: readonly AdSlotId[] }>;
export type BuiltinPromotion = (typeof BUILTIN_PROMOTIONS)[number];

export const AD_LIMITS = { promotions: 20, title: 60, body: 160, linkLabel: 30, linkUrl: 300, id: 40, providerId: 40, providerClient: 80 } as const;

/** A promotion written by the operator. */
export interface HousePromotion {
  id: string;
  enabled: boolean;
  title: string;
  body: string;
  /** Empty, a path of this site ("/ko/tv/") or an https address. */
  linkUrl: string;
  linkLabel: string;
  slots: AdSlotId[];
  /** Language it is written in ("ko"); empty = shown in every language. */
  locale: string;
}

export interface AdsConfig {
  /** A slot that is off takes no space at all. */
  slots: Record<AdSlotId, boolean>;
  /** The built-in notes about the service's own features. */
  builtin: boolean;
  promotions: HousePromotion[];
  /** External provider: empty id = none. */
  provider: { id: string; clientId: string };
  /** Seconds one promotion stays before the next one of the slot is shown. */
  rotateSec: number;
}

export const AD_ROTATE_RANGE = [10, 600] as const;

export function defaultAdsConfig(): AdsConfig {
  return { slots: { search: true, queue: true, home: true }, builtin: true, promotions: [], provider: { id: '', clientId: '' }, rotateSec: 30 };
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const LOCALE_PATTERN = /^(?:|[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)$/;
/** Characters that have no place in a line of text shown to users. */
const CONTROL = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

export const cleanAdText = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

/**
 * A link a promotion may carry: a path of this site or an https address. Anything else —
 * `javascript:`, `data:`, plain http, "//host" — is refused.
 */
export function isSafeAdLink(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > AD_LIMITS.linkUrl) return false;
  if (value === '') return true;
  if (/[\s\u0000-\u001f\\]/.test(value)) return false;
  if (value.startsWith('/')) return !value.startsWith('//');
  if (!value.startsWith('https://')) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname !== '' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

export const isExternalAdLink = (value: string): boolean => value.startsWith('https://');
export const isAdId = (value: unknown): value is string => typeof value === 'string' && ID_PATTERN.test(value);
export const isAdLocale = (value: unknown): value is string => typeof value === 'string' && LOCALE_PATTERN.test(value);

function sanitizePromotion(raw: unknown): HousePromotion | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const source = raw as Record<string, unknown>;
  const title = cleanAdText(source.title, AD_LIMITS.title);
  if (!isAdId(source.id) || title === '') return null;
  const slots = Array.isArray(source.slots) ? AD_SLOTS.filter((slot) => (source.slots as unknown[]).includes(slot)) : [];
  if (slots.length === 0) return null;
  const linkUrl = isSafeAdLink(source.linkUrl) ? source.linkUrl : '';
  return {
    id: source.id,
    enabled: source.enabled !== false,
    title,
    body: cleanAdText(source.body, AD_LIMITS.body),
    linkUrl,
    linkLabel: linkUrl ? cleanAdText(source.linkLabel, AD_LIMITS.linkLabel) : '',
    slots,
    locale: isAdLocale(source.locale) ? source.locale : '',
  };
}

/** Forgiving reader for the browser: anything unexpected is dropped or falls back to the default. */
export function sanitizeAdsConfig(raw: unknown): AdsConfig {
  const fallback = defaultAdsConfig();
  if (typeof raw !== 'object' || raw === null) return fallback;
  const source = raw as Record<string, unknown>;
  const rawSlots = (typeof source.slots === 'object' && source.slots !== null ? source.slots : {}) as Record<string, unknown>;
  const slots = { ...fallback.slots };
  for (const slot of AD_SLOTS) if (typeof rawSlots[slot] === 'boolean') slots[slot] = rawSlots[slot];
  const seen = new Set<string>();
  const promotions: HousePromotion[] = [];
  for (const item of Array.isArray(source.promotions) ? source.promotions.slice(0, AD_LIMITS.promotions) : []) {
    const promotion = sanitizePromotion(item);
    if (!promotion || seen.has(promotion.id)) continue;
    seen.add(promotion.id);
    promotions.push(promotion);
  }
  const provider = (typeof source.provider === 'object' && source.provider !== null ? source.provider : {}) as Record<string, unknown>;
  const rotate = source.rotateSec;
  return {
    slots,
    builtin: typeof source.builtin === 'boolean' ? source.builtin : fallback.builtin,
    promotions,
    provider: {
      id: typeof provider.id === 'string' && (provider.id === '' || ID_PATTERN.test(provider.id)) ? provider.id : '',
      clientId: cleanAdText(provider.clientId, AD_LIMITS.providerClient),
    },
    rotateSec: typeof rotate === 'number' && Number.isFinite(rotate) && rotate >= AD_ROTATE_RANGE[0] && rotate <= AD_ROTATE_RANGE[1] ? Math.round(rotate) : fallback.rotateSec,
  };
}

// ---- What a slot shows ---------------------------------------------------------------------------

export type SlotItem = { kind: 'house'; promotion: HousePromotion } | { kind: 'builtin'; promotion: BuiltinPromotion };

export interface SlotContext {
  /** Feature switch of the operator (features.ads). */
  adsEnabled: boolean;
  /** App language, e.g. "ko". */
  locale: string;
  /** Built-in promotions about features that are switched off are left out. */
  available?: (promotion: BuiltinPromotion) => boolean;
}

const languageOf = (locale: string): string => locale.toLowerCase().split('-')[0] ?? '';

/**
 * Everything a slot could show, in order: the operator's promotions first, then the built-in
 * ones. Empty when ads are off, the slot is off, or nothing is written for this language.
 */
export function slotItems(config: AdsConfig, slot: AdSlotId, context: SlotContext): SlotItem[] {
  if (!context.adsEnabled || !config.slots[slot]) return [];
  const language = languageOf(context.locale);
  const items: SlotItem[] = config.promotions
    .filter((promotion) => promotion.enabled && promotion.slots.includes(slot) && (promotion.locale === '' || languageOf(promotion.locale) === language))
    .map((promotion) => ({ kind: 'house', promotion }));
  if (config.builtin) {
    for (const promotion of BUILTIN_PROMOTIONS) {
      if ((promotion.slots as readonly AdSlotId[]).includes(slot) && (context.available?.(promotion) ?? true)) items.push({ kind: 'builtin', promotion });
    }
  }
  return items;
}

/** The one item shown now: the items of a slot take turns, `rotateSec` each. */
export function pickSlotItem(items: readonly SlotItem[], nowMs: number, rotateSec: number): SlotItem | null {
  if (items.length === 0) return null;
  const turn = Math.floor(Math.max(0, nowMs) / (Math.max(1, rotateSec) * 1000));
  return items[turn % items.length] ?? null;
}

// ---- External providers --------------------------------------------------------------------------

/**
 * The place an ad network plugs in. `mount` fills the slot's own box; it gets no access to the
 * player and the box is laid out by the app, so a provider cannot put anything over the video.
 */
export interface AdProvider {
  id: string;
  name: string;
  /** Called once per slot element; returns how to remove what it added. */
  mount(element: HTMLElement, slot: AdSlotId, options: { clientId: string; locale: string }): (() => void) | void;
}

export type ProviderState =
  /** No provider is configured: house promotions only. */
  | { status: 'none' }
  /** The operator named a provider this build does not contain, or left its account id empty. */
  | { status: 'unavailable'; id: string; reason: 'unknown-provider' | 'missing-client' }
  | { status: 'ready'; provider: AdProvider; clientId: string };

/**
 * Which provider — if any — may be loaded. Only one that is both part of this build (`registry`)
 * and configured by the operator with its account id. Otherwise nothing of it is touched.
 */
export function resolveAdProvider(config: AdsConfig, registry: readonly AdProvider[], adsEnabled: boolean): ProviderState {
  if (!adsEnabled || config.provider.id === '') return { status: 'none' };
  const provider = registry.find((entry) => entry.id === config.provider.id);
  if (!provider) return { status: 'unavailable', id: config.provider.id, reason: 'unknown-provider' };
  if (config.provider.clientId === '') return { status: 'unavailable', id: provider.id, reason: 'missing-client' };
  return { status: 'ready', provider, clientId: config.provider.clientId };
}

/** External providers that are part of this build. None: connecting one needs an account and a policy review (X-M15-01). */
export const AD_PROVIDERS: readonly AdProvider[] = [];
