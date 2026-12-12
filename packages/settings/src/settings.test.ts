import { describe, expect, it } from 'vitest';
import { defaultSetting, isSettingKey, loadSetting, parseSetting, SETTING_KEYS, SETTINGS } from './index';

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
