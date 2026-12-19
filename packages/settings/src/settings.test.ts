import { defaultKeywordProfiles, defaultSearchRules } from '@gk/search';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FEATURES,
  FEATURE_NAMES,
  FeatureFlagsSchema,
  defaultAdsConfig,
  defaultMicrophoneConfig,
  defaultPronunciationConfig,
  defaultDanceConfig,
  sanitizeDanceConfig,
  defaultPublicConfig,
  defaultScriptFor,
  defaultSetting,
  defaultThemesConfig,
  isSettingKey,
  loadSetting,
  parseSetting,
  sanitizeFeatures,
  sanitizePronunciationConfig,
  sanitizePublicConfig,
  sanitizeSearchStatus,
  sanitizeThemesConfig,
  SETTING_KEYS,
  SETTINGS,
} from './index';

describe('M14 settings registry [F-M14-02]', () => {
  it('every setting parses {} into a complete default value', () => {
    for (const key of SETTING_KEYS) {
      const value = defaultSetting(key);
      expect(value, key).toBeTypeOf('object');
      // defaults must themselves be valid input (idempotent)
      expect(parseSetting(key, value), key).toEqual({ ok: true, value });
      expect(SETTINGS[key].key).toBe(key);
    }
  });

  it('falls back to defaults when the stored value is invalid, without throwing', () => {
    const loaded = loadSetting('features', { search: 'yes please' });
    expect(loaded.usedDefault).toBe(true);
    expect(loaded.value.search).toBe(true);
    expect(loaded.issues[0]?.path).toBe('search');

    expect(loadSetting('features', null).usedDefault).toBe(true);
    expect(loadSetting('features', 'garbage').value).toEqual(defaultSetting('features'));
    expect(loadSetting('features', { microphone: false })).toMatchObject({ usedDefault: false, value: { microphone: false, search: true } });
  });

  it('rejects invalid writes with field-level issues', () => {
    const bad = parseSetting('themes.config', { enabled: [], defaultSkin: 'nope' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      const paths = bad.issues.map((i) => i.path);
      expect(paths).toContain('enabled');
      expect(paths).toContain('defaultSkin');
    }
  });

  it('requires the default skin to be enabled and keeps overrides readable', () => {
    const notEnabled = parseSetting('themes.config', { enabled: ['neon-club'], defaultSkin: 'premium-dark' });
    expect(notEnabled.ok).toBe(false);

    const lowContrast = parseSetting('themes.config', { overrides: { 'premium-dark': { fg: '#1a1a1a' } } });
    expect(lowContrast.ok).toBe(false);
    if (!lowContrast.ok) expect(lowContrast.issues.some((i) => i.message.includes('low contrast'))).toBe(true);

    const unknownToken = parseSetting('themes.config', { overrides: { 'premium-dark': { nope: '#ffffff' } } });
    expect(unknownToken.ok).toBe(false);

    const fine = parseSetting('themes.config', { overrides: { 'premium-dark': { accent: '#5cb0ff' } } });
    expect(fine.ok).toBe(true);
  });

  it('recognizes setting keys', () => {
    expect(isSettingKey('features')).toBe(true);
    expect(isSettingKey('constructor')).toBe(false);
    expect(isSettingKey('nope')).toBe(false);
  });
});

describe('M14 browser-side settings [F-M14-05]', () => {
  it('the plain defaults used by the browser are exactly what the strict schemas produce', () => {
    expect(defaultSetting('features')).toEqual(DEFAULT_FEATURES);
    expect(Object.keys(FeatureFlagsSchema.shape)).toEqual(FEATURE_NAMES);
    expect(defaultSetting('themes.config')).toEqual(defaultThemesConfig());
    expect(defaultSetting('pronunciation.config')).toEqual(defaultPronunciationConfig());
    expect(defaultSetting('dance.config')).toEqual(defaultDanceConfig());
    expect(defaultPublicConfig('1.2.3')).toEqual({
      version: '1.2.3',
      features: DEFAULT_FEATURES,
      themes: defaultThemesConfig(),
      geo: { country: null },
      search: { state: 'unknown', sample: false },
      pronunciation: defaultPronunciationConfig(),
      dance: defaultDanceConfig(),
      ads: defaultAdsConfig(),
      microphone: defaultMicrophoneConfig(),
    });
  });

  it('pronunciation settings: converters can be switched off and the default script follows the app language [F-M06-12]', () => {
    const defaults = defaultPronunciationConfig();
    expect(defaults).toEqual({ disabledAdapters: [], defaults: { ko: 'hangul', ja: 'katakana' }, fallback: 'latin' });
    // The language chosen for the app decides, whatever the region part says.
    expect(defaultScriptFor(defaults, 'ko')).toBe('hangul');
    expect(defaultScriptFor(defaults, 'ko-KR')).toBe('hangul');
    expect(defaultScriptFor(defaults, 'ja')).toBe('katakana');
    expect(defaultScriptFor(defaults, 'en-US')).toBe('latin');
    expect(defaultScriptFor(defaults, 'vi')).toBe('latin');
    expect(defaultScriptFor({ ...defaults, defaults: { ja: 'latin' }, fallback: 'hangul' }, 'ja')).toBe('latin');
    expect(defaultScriptFor({ ...defaults, defaults: { ja: 'latin' }, fallback: 'hangul' }, 'fr')).toBe('hangul');

    // The strict schema (dashboard writes) and the forgiving reader (browser) agree on valid values …
    const custom = { disabledAdapters: ['ko-katakana', 'zh-latin'], defaults: { ko: 'latin', th: 'hangul' }, fallback: 'katakana' };
    expect(parseSetting('pronunciation.config', custom)).toEqual({ ok: true, value: custom });
    expect(sanitizePronunciationConfig(custom)).toEqual(custom);
    // … the stored list is kept in a fixed order without repeats …
    expect(parseSetting('pronunciation.config', { disabledAdapters: ['zh-latin', 'ja-hangul', 'zh-latin'] })).toMatchObject({
      ok: true,
      value: { disabledAdapters: ['ja-hangul', 'zh-latin'] },
    });
    // … wrong values are refused when written, and ignored part by part when read.
    expect(parseSetting('pronunciation.config', { disabledAdapters: ['fr-hangul'] }).ok).toBe(false);
    expect(parseSetting('pronunciation.config', { defaults: { korean: 'hangul' } }).ok).toBe(false);
    expect(parseSetting('pronunciation.config', { fallback: 'cyrillic' }).ok).toBe(false);
    expect(sanitizePronunciationConfig({ disabledAdapters: ['fr-hangul', 'en-hangul'], defaults: { korean: 'hangul', ko: 'runes', ja: 'latin' }, fallback: 7 })).toEqual({
      disabledAdapters: ['en-hangul'],
      defaults: { ja: 'latin' },
      fallback: 'latin',
    });
    expect(sanitizePronunciationConfig(null)).toEqual(defaults);
    expect(sanitizePronunciationConfig('x')).toEqual(defaults);

    expect(defaultSetting('lyrics.config')).toEqual({ builtinEnabled: true, providerEnabled: true });
    // A value stored before the provider switch existed keeps working.
    expect(parseSetting('lyrics.config', { builtinEnabled: false })).toEqual({ ok: true, value: { builtinEnabled: false, providerEnabled: true } });
    expect(parseSetting('lyrics.config', { builtinEnabled: 'no' }).ok).toBe(false);
  });

  it('room limits have safe defaults and refuse values outside their range [F-M14-02]', () => {
    expect(defaultSetting('rooms.config')).toEqual({ maxMembers: 30, maxRooms: 300, idleHours: 12, guestPermissions: { playback: true, queueOrder: false, display: true } });
    expect(parseSetting('rooms.config', { maxMembers: 8, guestPermissions: { queueOrder: true } })).toEqual({
      ok: true,
      value: { maxMembers: 8, maxRooms: 300, idleHours: 12, guestPermissions: { playback: true, queueOrder: true, display: true } },
    });
    for (const bad of [{ maxMembers: 1 }, { maxMembers: 101 }, { maxMembers: 2.5 }, { maxRooms: 0 }, { idleHours: 0 }, { idleHours: 1000 }, { guestPermissions: { playback: 'yes' } }]) {
      expect(parseSetting('rooms.config', bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it('the search settings of the registry are the defaults of the search module [F-M02-06]', () => {
    expect(defaultSetting('search.rules')).toEqual(defaultSearchRules());
    expect(defaultSetting('search.keywordProfiles')).toEqual(defaultKeywordProfiles());
    expect(parseSetting('search.rules', { maxProviderCalls: 0 }).ok).toBe(false);
    expect(parseSetting('search.keywordProfiles', { profiles: [{ country: 'KR', karaoke: [] }] }).ok).toBe(false);
    expect(loadSetting('search.rules', { cacheTtlHours: 'forever' })).toMatchObject({ usedDefault: true, value: defaultSearchRules() });
    expect(isSettingKey('search.rules')).toBe(true);
  });

  it('reads the search status defensively', () => {
    expect(sanitizeSearchStatus({ state: 'ready', sample: true })).toEqual({ state: 'ready', sample: true });
    expect(sanitizeSearchStatus({ state: 'quota_exceeded' })).toEqual({ state: 'quota_exceeded', sample: false });
    expect(sanitizeSearchStatus({ state: 'on fire', sample: 'yes' })).toEqual({ state: 'unknown', sample: false });
    expect(sanitizeSearchStatus(null)).toEqual({ state: 'unknown', sample: false });
  });

  it('a valid server payload is read unchanged', () => {
    const payload = {
      version: '0.1.0',
      features: { ...DEFAULT_FEATURES, carMode: false, ads: false },
      themes: { enabled: ['neon-club', 'premium-dark'], defaultSkin: 'neon-club', overrides: { 'premium-dark': { accent: '#5cb0ff' } } },
      geo: { country: 'KR' },
      search: { state: 'not_configured', sample: false },
      pronunciation: { disabledAdapters: ['ko-katakana'], defaults: { ko: 'hangul', ja: 'latin' }, fallback: 'latin' },
      dance: { characters: { enabled: ['basic', 'ninja'], defaultId: 'ninja' }, learnedOnly: false, basicPractice: false, defaultBpm: 128, prefer3d: false, cameraModelPath: '/pose/model.task' },
      ads: {
        slots: { search: true, queue: false, home: true },
        builtin: false,
        promotions: [{ id: 'spring', enabled: true, title: 'Spring song list', body: 'New songs every week.', linkUrl: 'https://example.com/spring', linkLabel: 'See the list', slots: ['home'], locale: 'en' }],
        provider: { id: '', clientId: '' },
        rotateSec: 45,
      },
      microphone: { stunUrls: ['stun:stun.example.com:3478'], maxSenders: 3 },
    };
    expect(sanitizePublicConfig(payload)).toEqual(payload);
    // …and whatever the strict schema accepts, the browser reader accepts as well.
    expect(parseSetting('themes.config', payload.themes)).toEqual({ ok: true, value: payload.themes });
    expect(parseSetting('dance.config', payload.dance)).toEqual({ ok: true, value: payload.dance });
    expect(parseSetting('ads.config', payload.ads)).toEqual({ ok: true, value: payload.ads });
    expect(defaultSetting('ads.config')).toEqual(defaultAdsConfig());
    expect(parseSetting('microphone.config', payload.microphone)).toEqual({ ok: true, value: payload.microphone });
    expect(defaultSetting('microphone.config')).toEqual(defaultMicrophoneConfig());
    // A relay with an account (TURN) or any other address is not a STUN server.
    expect(parseSetting('microphone.config', { stunUrls: ['turn:relay.example.com'] }).ok).toBe(false);
    // A link that is not https or a path of this site is refused by the strict schema.
    expect(parseSetting('ads.config', { ...payload.ads, promotions: [{ ...payload.ads.promotions[0], linkUrl: 'javascript:alert(1)' }] }).ok).toBe(false);
    expect(sanitizeDanceConfig({ characters: { enabled: ['ghost'], defaultId: 'idol' }, defaultBpm: 999, cameraModelPath: '//evil.example/x' })).toEqual({ ...defaultDanceConfig(), characters: { enabled: ['basic'], defaultId: 'basic' } });
  });

  it('a damaged payload falls back field by field and never throws', () => {
    expect(sanitizePublicConfig(null)).toBeNull();
    expect(sanitizePublicConfig('nope')).toBeNull();
    expect(sanitizePublicConfig([])).toBeNull();
    const repaired = sanitizePublicConfig(
      {
        version: 42,
        features: { search: 'yes', carMode: false, unknownSwitch: true },
        themes: { enabled: ['nope', 'neon-club', 'neon-club'], defaultSkin: 'premium-dark', overrides: { 'neon-club': { accent: 'red', fg: '#ffffff', nope: '#000000' }, nope: { fg: '#ffffff' } } },
        geo: { country: 'korea' },
      },
      '9.9.9',
    );
    expect(repaired).toEqual({
      version: '9.9.9',
      features: { ...DEFAULT_FEATURES, carMode: false },
      themes: { enabled: ['neon-club'], defaultSkin: 'neon-club', overrides: { 'neon-club': { fg: '#ffffff' } } },
      geo: { country: null },
      search: { state: 'unknown', sample: false },
      pronunciation: defaultPronunciationConfig(),
      dance: defaultDanceConfig(),
      ads: defaultAdsConfig(),
      microphone: defaultMicrophoneConfig(),
    });
    expect(sanitizePublicConfig({ themes: { enabled: [] } })?.themes).toEqual(defaultThemesConfig());
    expect(sanitizeFeatures(undefined)).toEqual(DEFAULT_FEATURES);
    expect(sanitizeThemesConfig('x')).toEqual(defaultThemesConfig());
  });
});
