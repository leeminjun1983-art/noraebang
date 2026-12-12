/**
 * Design tokens (M11). A skin is pure data: changing or adding a skin never touches business logic.
 * Colors are 6-digit hex strings so contrast can be verified automatically.
 */
export interface SkinColors {
  /** Page background. */
  canvas: string;
  /** Panels and cards. */
  surface: string;
  /** Raised / hovered panels, inputs. */
  surfaceAlt: string;
  /** Borders and dividers. */
  line: string;
  /** Primary text. */
  fg: string;
  /** Secondary text. */
  muted: string;
  /** Main action color (buttons). */
  primary: string;
  /** Text on `primary`. */
  onPrimary: string;
  /** Primary-colored text/icons placed on canvas or surface. */
  primaryText: string;
  /** Secondary accent color. */
  accent: string;
  /** Text on `accent`. */
  onAccent: string;
  danger: string;
  onDanger: string;
  success: string;
  warning: string;
  /** Keyboard / TV-remote focus ring. */
  focus: string;
  /** Currently sung lyric line. */
  lyricActive: string;
  /** Other lyric lines. */
  lyricInactive: string;
}

export interface SkinTokens {
  colors: SkinColors;
  font: { sans: string; display: string; mono: string };
  radius: { sm: string; md: string; lg: string; pill: string };
  shadow: { sm: string; md: string; lg: string; glow: string };
  motion: {
    fast: string;
    normal: string;
    slow: string;
    easing: string;
    /** Whether decorative effects (glow pulses etc.) are enabled for this skin. */
    decorative: boolean;
  };
  spacing: { gap: string; pad: string; padLg: string };
}

export type SkinKind = 'base' | 'extended';

export interface SkinDefinition {
  id: string;
  /** i18n key for the display name (`settings.skin.<id>`); `label` is the English fallback. */
  label: string;
  kind: SkinKind;
  scheme: 'dark' | 'light';
  description: string;
  tokens: SkinTokens;
}

export type SkinColorOverrides = Partial<SkinColors>;
