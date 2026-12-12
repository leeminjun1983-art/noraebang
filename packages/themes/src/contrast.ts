import type { SkinColors, SkinDefinition } from './types';

const HEX6 = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX6.test(value);
}

export function hexToRgb(hex: string): [number, number, number] {
  if (!isHexColor(hex)) throw new Error(`Invalid color "${hex}" — expected #rrggbb`);
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** WCAG 2.x relative luminance. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colors (1–21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

export interface ContrastRule {
  fg: keyof SkinColors;
  bg: keyof SkinColors;
  /** Minimum ratio: 4.5 for body text (WCAG AA), 3 for large text and UI components. */
  min: number;
}

/** Foreground/background pairs that are actually used together in the UI. */
export const CONTRAST_RULES: readonly ContrastRule[] = [
  { fg: 'fg', bg: 'canvas', min: 4.5 },
  { fg: 'fg', bg: 'surface', min: 4.5 },
  { fg: 'fg', bg: 'surfaceAlt', min: 4.5 },
  { fg: 'muted', bg: 'canvas', min: 4.5 },
  { fg: 'muted', bg: 'surface', min: 4.5 },
  { fg: 'muted', bg: 'surfaceAlt', min: 4.5 },
  { fg: 'onPrimary', bg: 'primary', min: 4.5 },
  { fg: 'onAccent', bg: 'accent', min: 4.5 },
  { fg: 'onDanger', bg: 'danger', min: 4.5 },
  { fg: 'primaryText', bg: 'canvas', min: 4.5 },
  { fg: 'primaryText', bg: 'surface', min: 4.5 },
  { fg: 'primaryText', bg: 'surfaceAlt', min: 4.5 },
  { fg: 'lyricActive', bg: 'canvas', min: 4.5 },
  { fg: 'lyricActive', bg: 'surface', min: 4.5 },
  // The line being sung is drawn on the raised surface.
  { fg: 'lyricActive', bg: 'surfaceAlt', min: 4.5 },
  // Singers can make the lyrics small, so the other lines count as body text too.
  { fg: 'lyricInactive', bg: 'canvas', min: 4.5 },
  { fg: 'lyricInactive', bg: 'surface', min: 4.5 },
  { fg: 'focus', bg: 'canvas', min: 3 },
  { fg: 'focus', bg: 'surface', min: 3 },
  { fg: 'focus', bg: 'surfaceAlt', min: 3 },
  { fg: 'primary', bg: 'canvas', min: 3 },
  { fg: 'primary', bg: 'surface', min: 3 },
  { fg: 'danger', bg: 'surface', min: 3 },
  { fg: 'success', bg: 'surface', min: 3 },
  { fg: 'warning', bg: 'surface', min: 3 },
];

export interface ContrastIssue {
  fg: keyof SkinColors;
  bg: keyof SkinColors;
  ratio: number;
  min: number;
}

export function checkContrast(colors: SkinColors): ContrastIssue[] {
  const issues: ContrastIssue[] = [];
  for (const rule of CONTRAST_RULES) {
    const ratio = contrastRatio(colors[rule.fg], colors[rule.bg]);
    if (ratio < rule.min) issues.push({ fg: rule.fg, bg: rule.bg, ratio: Math.round(ratio * 100) / 100, min: rule.min });
  }
  return issues;
}

export interface SkinValidation {
  ok: boolean;
  errors: string[];
  contrast: ContrastIssue[];
}

const COLOR_KEYS: readonly (keyof SkinColors)[] = [
  'canvas', 'surface', 'surfaceAlt', 'line', 'fg', 'muted', 'primary', 'onPrimary', 'primaryText', 'accent',
  'onAccent', 'danger', 'onDanger', 'success', 'warning', 'focus', 'lyricActive', 'lyricInactive',
];
export const SKIN_COLOR_KEYS = COLOR_KEYS;

/** Validate a (possibly admin-edited) skin: color format + contrast of every used pair. */
export function validateSkin(skin: SkinDefinition): SkinValidation {
  const errors: string[] = [];
  for (const key of COLOR_KEYS) {
    if (!isHexColor(skin.tokens.colors[key])) errors.push(`colors.${key}: expected #rrggbb`);
  }
  const contrast = errors.length === 0 ? checkContrast(skin.tokens.colors) : [];
  return { ok: errors.length === 0 && contrast.length === 0, errors, contrast };
}
