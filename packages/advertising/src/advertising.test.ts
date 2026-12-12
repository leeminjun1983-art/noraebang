import { describe, expect, it, vi } from 'vitest';
import {
  AD_PROVIDERS,
  AD_SLOTS,
  BUILTIN_PROMOTIONS,
  defaultAdsConfig,
  isSafeAdLink,
  pickSlotItem,
  resolveAdProvider,
  sanitizeAdsConfig,
  slotItems,
  type AdProvider,
  type AdsConfig,
  type HousePromotion,
} from './index';

const promotion = (extra: Partial<HousePromotion> = {}): HousePromotion => ({ id: 'spring', enabled: true, title: 'Spring song contest', body: 'Join this weekend', linkUrl: '', linkLabel: '', slots: ['search'], locale: '', ...extra });
const config = (extra: Partial<AdsConfig> = {}): AdsConfig => ({ ...defaultAdsConfig(), ...extra });
const on = { adsEnabled: true, locale: 'en' };

describe('M15 house promotions', () => {
  it('a slot shows the operator\'s promotions first, then the built-in ones; a slot or the feature that is off shows nothing [F-M15-01][F-M15-03]', () => {
    const value = config({ promotions: [promotion(), promotion({ id: 'queue-note', slots: ['queue'] }), promotion({ id: 'off', enabled: false })] });
    expect(slotItems(value, 'search', on).map((item) => item.promotion.id)).toEqual(['spring', 'builtin-tv']);
    expect(slotItems(value, 'queue', on).map((item) => item.promotion.id)).toEqual(['queue-note', 'builtin-remote', 'builtin-dance']);
    expect(slotItems(value, 'search', { ...on, adsEnabled: false })).toEqual([]);
    expect(slotItems(config({ ...value, slots: { search: false, queue: true, home: true } }), 'search', on)).toEqual([]);
    // Without any provider and without promotions of the operator the defaults still work.
    for (const slot of AD_SLOTS) expect(slotItems(defaultAdsConfig(), slot, on).length).toBeGreaterThan(0);
    expect(slotItems(config({ builtin: false }), 'home', on)).toEqual([]);
  });

  it('promotions written for one language are shown in that language only; built-in notes about switched-off features are left out [F-M15-01]', () => {
    const value = config({ builtin: false, promotions: [promotion({ id: 'ko-only', locale: 'ko' }), promotion({ id: 'all' })] });
    expect(slotItems(value, 'search', { adsEnabled: true, locale: 'ko' }).map((item) => item.promotion.id)).toEqual(['ko-only', 'all']);
    expect(slotItems(value, 'search', { adsEnabled: true, locale: 'ja' }).map((item) => item.promotion.id)).toEqual(['all']);
    const withoutDance = slotItems(defaultAdsConfig(), 'home', { ...on, available: (item) => item.id !== 'builtin-dance' });
    expect(withoutDance.map((item) => item.promotion.id)).toEqual(['builtin-tv']);
  });

  it('the items of a slot take turns', () => {
    const items = slotItems(config({ promotions: [promotion()] }), 'search', on);
    expect(pickSlotItem(items, 0, 30)?.promotion.id).toBe('spring');
    expect(pickSlotItem(items, 29_999, 30)?.promotion.id).toBe('spring');
    expect(pickSlotItem(items, 30_000, 30)?.promotion.id).toBe('builtin-tv');
    expect(pickSlotItem(items, 60_000, 30)?.promotion.id).toBe('spring');
    expect(pickSlotItem([], 0, 30)).toBeNull();
  });

  it('links are a path of this site or https — nothing that runs code or leaves by another door [F-M15-02]', () => {
    for (const ok of ['', '/ko/tv/', 'https://example.com/event?id=1']) expect(isSafeAdLink(ok), ok).toBe(true);
    for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', 'http://example.com', '//evil.example/x', '/\\evil.example', 'https://user:pw@example.com', 'https://', ' https://example.com', 'ftp://example.com', 7, null]) {
      expect(isSafeAdLink(bad), String(bad)).toBe(false);
    }
  });

  it('a config from the network is cleaned: broken promotions are dropped, text is trimmed, unsafe links removed [F-M15-01]', () => {
    const clean = sanitizeAdsConfig({
      slots: { search: false, queue: 'yes', nowhere: true },
      builtin: 'no',
      rotateSec: 1,
      provider: { id: 'Bad Id', clientId: '  pub-1  ' },
      promotions: [
        { id: 'ok', title: '  Hello‮  world ', body: 'x'.repeat(500), linkUrl: 'javascript:alert(1)', linkLabel: 'Go', slots: ['queue', 'nowhere'], locale: 'ko' },
        { id: 'ok', title: 'duplicate id', slots: ['queue'] },
        { id: 'no-title', title: '   ', slots: ['queue'] },
        { id: 'no-slot', title: 'x', slots: ['nowhere'] },
        { id: 'BAD ID', title: 'x', slots: ['queue'] },
        'nonsense',
      ],
    });
    expect(clean.slots).toEqual({ search: false, queue: true, home: true });
    expect(clean.builtin).toBe(true);
    expect(clean.rotateSec).toBe(30);
    expect(clean.provider).toEqual({ id: '', clientId: 'pub-1' });
    expect(clean.promotions).toHaveLength(1);
    expect(clean.promotions[0]).toMatchObject({ id: 'ok', title: 'Hello world', linkUrl: '', linkLabel: '', slots: ['queue'], locale: 'ko', enabled: true });
    expect(clean.promotions[0]!.body).toHaveLength(160);
    expect(sanitizeAdsConfig(null)).toEqual(defaultAdsConfig());
    expect(sanitizeAdsConfig({ promotions: Array.from({ length: 50 }, (_, i) => ({ id: `p${i}`, title: 't', slots: ['home'] })) }).promotions).toHaveLength(20);
  });

  it('the built-in promotions name slots that exist', () => {
    for (const item of BUILTIN_PROMOTIONS) for (const slot of item.slots) expect(AD_SLOTS).toContain(slot);
  });
});

describe('M15 external ad providers', () => {
  const provider: AdProvider = { id: 'testnet', name: 'Test network', mount: vi.fn() };

  it('no external provider is part of this build [F-M15-03]', () => {
    expect(AD_PROVIDERS).toEqual([]);
    expect(resolveAdProvider(defaultAdsConfig(), AD_PROVIDERS, true)).toEqual({ status: 'none' });
  });

  it('a provider is used only when it is in the build, named by the operator and given its account id [F-M15-04]', () => {
    const named = config({ provider: { id: 'testnet', clientId: 'pub-123' } });
    // Not configured: nothing, even though the provider is in the build.
    expect(resolveAdProvider(defaultAdsConfig(), [provider], true)).toEqual({ status: 'none' });
    // Configured but not in the build, or without an account id: reported, not loaded.
    expect(resolveAdProvider(named, [], true)).toEqual({ status: 'unavailable', id: 'testnet', reason: 'unknown-provider' });
    expect(resolveAdProvider(config({ provider: { id: 'testnet', clientId: '' } }), [provider], true)).toEqual({ status: 'unavailable', id: 'testnet', reason: 'missing-client' });
    // Ads switched off by the operator: nothing.
    expect(resolveAdProvider(named, [provider], false)).toEqual({ status: 'none' });
    // All three together.
    expect(resolveAdProvider(named, [provider], true)).toEqual({ status: 'ready', provider, clientId: 'pub-123' });
    // Deciding never touches the provider.
    expect(provider.mount).not.toHaveBeenCalled();
  });
});
