import { describe, expect, it } from 'vitest';
import {
  applyColorOverrides,
  checkContrast,
  contrastRatio,
  DEFAULT_SKIN_ID,
  getSkin,
  resolveSkins,
  SKINS,
  skinsToCss,
  skinToCssVars,
  validateSkin,
} from './index';

describe('M11 skins [F-M11-01]', () => {
  it('ships the two base skins from the work order plus extended skins', () => {
    const ids = SKINS.map((s) => s.id);
    expect(ids).toContain('premium-dark');
    expect(ids).toContain('neon-club');
    expect(SKINS.filter((s) => s.kind === 'extended').length).toBeGreaterThanOrEqual(2);
    expect(DEFAULT_SKIN_ID).toBe('premium-dark');
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('falls back to the default skin for unknown ids', () => {
    expect(getSkin('nope').id).toBe('premium-dark');
    expect(getSkin(null).id).toBe('premium-dark');
    expect(getSkin('neon-club').id).toBe('neon-club');
  });

  it('every skin defines the same token set', () => {
    const reference = Object.keys(skinToCssVars(SKINS[0]!)).sort();
    for (const skin of SKINS) expect(Object.keys(skinToCssVars(skin)).sort(), skin.id).toEqual(reference);
  });
});

describe('M11 color contrast [F-M11-02]', () => {
  it('computes WCAG contrast ratios', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#767676', '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  for (const skin of SKINS) {
    it(`${skin.id}: all text/background pairs meet WCAG AA`, () => {
      const result = validateSkin(skin);
      expect(result.errors).toEqual([]);
      expect(result.contrast, JSON.stringify(result.contrast)).toEqual([]);
    });
  }

  it('detects low-contrast overrides', () => {
    const broken = applyColorOverrides(getSkin('premium-dark'), { fg: '#222222' });
    expect(checkContrast(broken.tokens.colors).some((i) => i.fg === 'fg')).toBe(true);
    expect(validateSkin(broken).ok).toBe(false);
  });
});

describe('M11 CSS generation [F-M11-03]', () => {
  it('emits RGB channels and a block per skin', () => {
    const vars = skinToCssVars(getSkin('premium-dark'));
    expect(vars['--gk-color-canvas']).toBe('13 13 18');
    expect(vars['--gk-color-surface-alt']).toBe('34 34 45');
    expect(vars['--gk-radius-pill']).toBe('999px');
    const css = skinsToCss();
    expect(css.startsWith(':root{color-scheme:dark;')).toBe(true);
    for (const skin of SKINS) expect(css).toContain(`:root[data-skin="${skin.id}"]{color-scheme:${skin.scheme};`);
  });

  it('ignores invalid overrides instead of producing broken CSS', () => {
    const skin = applyColorOverrides(getSkin('premium-dark'), { primary: 'red', accent: '#123456' } as never);
    expect(skin.tokens.colors.primary).toBe('#6d5ef0');
    expect(skin.tokens.colors.accent).toBe('#123456');
  });

  it('resolves operator configuration with safe fallbacks', () => {
    expect(resolveSkins(null).skins.length).toBe(SKINS.length);
    expect(resolveSkins(null).defaultId).toBe('premium-dark');
    const limited = resolveSkins({ enabled: ['neon-club', 'nope'], defaultSkin: 'premium-dark', overrides: {} });
    expect(limited.skins.map((s) => s.id)).toEqual(['neon-club']);
    expect(limited.defaultId).toBe('neon-club');
    const none = resolveSkins({ enabled: ['nope'], defaultSkin: 'nope', overrides: {} });
    expect(none.skins.map((s) => s.id)).toEqual(['premium-dark']);
  });
});
