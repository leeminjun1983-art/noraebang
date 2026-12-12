import type { SkinDefinition, SkinTokens } from './types';

const SANS =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Apple SD Gothic Neo", "Malgun Gothic", ' +
  '"Noto Sans KR", "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", ' +
  '"Noto Sans Thai", "Noto Sans Arabic", "Noto Sans Devanagari", sans-serif';
const SERIF_DISPLAY =
  '"Iowan Old Style", "Palatino Linotype", Palatino, "Noto Serif", "Noto Serif KR", "Hiragino Mincho ProN", "Yu Mincho", ' +
  'Georgia, serif';
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

const baseMotion = { fast: '120ms', normal: '200ms', slow: '360ms', easing: 'cubic-bezier(0.2, 0, 0, 1)' };
const baseSpacing = { gap: '0.75rem', pad: '1rem', padLg: '1.5rem' };

/** §13.1 default skin — charcoal/black, restrained violet-blue accents, rounded buttons. */
const premiumDark: SkinTokens = {
  colors: {
    canvas: '#0d0d12',
    surface: '#17171f',
    surfaceAlt: '#22222d',
    line: '#3a3a4a',
    fg: '#f4f4f8',
    muted: '#a9a9bb',
    primary: '#6d5ef0',
    onPrimary: '#ffffff',
    primaryText: '#b4a9ff',
    accent: '#4da3ff',
    onAccent: '#06121f',
    danger: '#f2555a',
    onDanger: '#1a0507',
    success: '#3ecf8e',
    warning: '#f5b83d',
    focus: '#ffd166',
    lyricActive: '#ffe066',
    lyricInactive: '#9a9aae',
  },
  font: { sans: SANS, display: SANS, mono: MONO },
  radius: { sm: '8px', md: '14px', lg: '22px', pill: '999px' },
  shadow: {
    sm: '0 1px 2px rgba(0, 0, 0, 0.4)',
    md: '0 6px 20px rgba(0, 0, 0, 0.45)',
    lg: '0 18px 48px rgba(0, 0, 0, 0.55)',
    glow: '0 0 0 rgba(0, 0, 0, 0)',
  },
  motion: { ...baseMotion, decorative: false },
  spacing: baseSpacing,
};

/** §13.2 optional skin — dark with neon blue / pink / purple accents, limited glow effects. */
const neonClub: SkinTokens = {
  colors: {
    canvas: '#07060f',
    surface: '#120f24',
    surfaceAlt: '#1c1838',
    line: '#43357d',
    fg: '#f5f3ff',
    muted: '#b9aee6',
    primary: '#ff2e9a',
    onPrimary: '#1a0210',
    primaryText: '#ff7cc0',
    accent: '#21d4fd',
    onAccent: '#021016',
    danger: '#ff5470',
    onDanger: '#1f0308',
    success: '#39ff9c',
    warning: '#ffd23f',
    focus: '#f9f871',
    lyricActive: '#21d4fd',
    lyricInactive: '#a79bd6',
  },
  font: { sans: SANS, display: SANS, mono: MONO },
  radius: { sm: '6px', md: '12px', lg: '20px', pill: '999px' },
  shadow: {
    sm: '0 1px 2px rgba(0, 0, 0, 0.5)',
    md: '0 6px 22px rgba(10, 0, 40, 0.6)',
    lg: '0 18px 52px rgba(10, 0, 40, 0.7)',
    glow: '0 0 18px rgba(255, 46, 154, 0.45), 0 0 36px rgba(33, 212, 253, 0.2)',
  },
  motion: { ...baseMotion, decorative: true },
  spacing: baseSpacing,
};

const minimalLight: SkinTokens = {
  colors: {
    canvas: '#f6f6f9',
    surface: '#ffffff',
    surfaceAlt: '#ececf2',
    line: '#c9c9d6',
    fg: '#15151a',
    muted: '#575766',
    primary: '#4338ca',
    onPrimary: '#ffffff',
    primaryText: '#3b30b8',
    accent: '#0f766e',
    onAccent: '#ffffff',
    danger: '#c62828',
    onDanger: '#ffffff',
    success: '#1b7f4b',
    warning: '#8a5a00',
    focus: '#1d4ed8',
    lyricActive: '#3b30b8',
    lyricInactive: '#6a6a7a',
  },
  font: { sans: SANS, display: SANS, mono: MONO },
  radius: { sm: '6px', md: '10px', lg: '16px', pill: '999px' },
  shadow: {
    sm: '0 1px 2px rgba(20, 20, 40, 0.08)',
    md: '0 6px 18px rgba(20, 20, 40, 0.1)',
    lg: '0 18px 44px rgba(20, 20, 40, 0.14)',
    glow: '0 0 0 rgba(0, 0, 0, 0)',
  },
  motion: { ...baseMotion, decorative: false },
  spacing: baseSpacing,
};

const luxuryGold: SkinTokens = {
  colors: {
    canvas: '#0b0a08',
    surface: '#17140f',
    surfaceAlt: '#231e16',
    line: '#5a4c30',
    fg: '#f7f1e3',
    muted: '#bcae90',
    primary: '#d4af37',
    onPrimary: '#1a1405',
    primaryText: '#e6c65c',
    accent: '#b8894a',
    onAccent: '#140d03',
    danger: '#e5484d',
    onDanger: '#1a0507',
    success: '#57c98a',
    warning: '#f0c24b',
    focus: '#fff4c2',
    lyricActive: '#f5d76e',
    lyricInactive: '#a39676',
  },
  font: { sans: SANS, display: SERIF_DISPLAY, mono: MONO },
  radius: { sm: '4px', md: '8px', lg: '14px', pill: '999px' },
  shadow: {
    sm: '0 1px 2px rgba(0, 0, 0, 0.5)',
    md: '0 6px 20px rgba(0, 0, 0, 0.55)',
    lg: '0 18px 48px rgba(0, 0, 0, 0.65)',
    glow: '0 0 14px rgba(212, 175, 55, 0.25)',
  },
  motion: { ...baseMotion, decorative: false },
  spacing: baseSpacing,
};

export const SKINS: readonly SkinDefinition[] = [
  {
    id: 'premium-dark',
    label: 'Premium Dark',
    kind: 'base',
    scheme: 'dark',
    description: 'Charcoal and black with restrained violet-blue accents. Default skin.',
    tokens: premiumDark,
  },
  {
    id: 'neon-club',
    label: 'Neon Club',
    kind: 'base',
    scheme: 'dark',
    description: 'Dark background with neon blue, pink and purple accents.',
    tokens: neonClub,
  },
  {
    id: 'minimal-light',
    label: 'Minimal Light',
    kind: 'extended',
    scheme: 'light',
    description: 'Clean light theme for bright rooms.',
    tokens: minimalLight,
  },
  {
    id: 'luxury-gold',
    label: 'Luxury Gold',
    kind: 'extended',
    scheme: 'dark',
    description: 'Black and gold with a serif display face.',
    tokens: luxuryGold,
  },
];

export const DEFAULT_SKIN_ID = 'premium-dark';
export const SKIN_IDS: readonly string[] = SKINS.map((s) => s.id);

export function getSkin(id: string | null | undefined): SkinDefinition {
  return SKINS.find((s) => s.id === id) ?? SKINS[0]!;
}

export function isSkinId(id: unknown): id is string {
  return typeof id === 'string' && SKIN_IDS.includes(id);
}
