import type { MessageKey } from '@gk/i18n';
import type { TargetScript } from '@gk/pronunciation';
import { contrastRatio, isHexColor } from '@gk/themes';

/** Full names of the scripts (settings, notices). */
export const SCRIPT_LABEL: Record<TargetScript, MessageKey> = {
  hangul: 'pron.target.hangul',
  latin: 'pron.target.latin',
  katakana: 'pron.target.katakana',
};

/** Each script named in its own writing — short, and readable by exactly the people who want it. */
export const SCRIPT_SHORT: Record<TargetScript, MessageKey> = {
  hangul: 'pron.script.hangul',
  latin: 'pron.script.latin',
  katakana: 'pron.script.katakana',
};

/** Highlight colors offered besides the skin's own (any other color through the color field). */
export const HIGHLIGHT_PRESETS: ReadonlyArray<{ color: string; label: MessageKey }> = [
  { color: '#ffd60a', label: 'lyrics.highlight.yellow' },
  { color: '#22d3ee', label: 'lyrics.highlight.cyan' },
  { color: '#ff6fb5', label: 'lyrics.highlight.pink' },
  { color: '#4ade80', label: 'lyrics.highlight.green' },
  { color: '#ff9f1c', label: 'lyrics.highlight.orange' },
];
export const HIGHLIGHT_PRESET_COLORS: readonly string[] = HIGHLIGHT_PRESETS.map((preset) => preset.color);

/** Sync correction step of the quick buttons, in seconds. */
export const OFFSET_STEP_SEC = 0.5;

/**
 * The singer's highlight color is used for the words only when it can be read on the line's
 * background in the current skin; otherwise it marks the line with the bar and the skin's own
 * (verified) color is kept for the words.
 */
export function highlightColors(color: string | null, lineBackground: string): { markColor: string | null; textColor: string | null; readable: boolean } {
  if (!color || !isHexColor(color) || !isHexColor(lineBackground)) return { markColor: null, textColor: null, readable: true };
  const readable = contrastRatio(color, lineBackground) >= 4.5;
  return { markColor: color, textColor: readable ? color : null, readable };
}

export function formatOffset(seconds: number): string {
  const value = Math.round(seconds * 10) / 10;
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)}`;
}
