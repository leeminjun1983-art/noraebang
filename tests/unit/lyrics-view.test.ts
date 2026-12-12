import { describe, expect, it } from 'vitest';
import { LYRICS_LIMITS, clampOffset } from '@gk/lyrics';
import { SKINS, contrastRatio } from '@gk/themes';
import { LYRIC_OFFSET_LIMIT_SEC } from '@gk/user-prefs';
import { HIGHLIGHT_PRESET_COLORS, formatOffset, highlightColors } from '../../apps/web/src/features/lyrics/shared';

/**
 * Display rules of the lyrics panel that do not need a browser: the singer's highlight color and
 * the sync correction. The panel itself is covered by tests/e2e/lyrics.spec.ts.
 */
describe('highlight color of the line being sung [F-M05-02]', () => {
  it('uses the skin color unless the singer chose one', () => {
    expect(highlightColors(null, '#1c1c2e')).toEqual({ markColor: null, textColor: null, readable: true });
    // Anything that is not a color (a damaged saved setting) falls back to the skin as well.
    expect(highlightColors('yellow', '#1c1c2e')).toEqual({ markColor: null, textColor: null, readable: true });
    expect(highlightColors('#ffd60a', 'not-a-color')).toEqual({ markColor: null, textColor: null, readable: true });
  });

  it('colors the words only where they stay readable; otherwise the color marks the line with a bar', () => {
    // Yellow on a dark line: readable.
    expect(highlightColors('#ffd60a', '#1c1c2e')).toEqual({ markColor: '#ffd60a', textColor: '#ffd60a', readable: true });
    // The same yellow on a light line is not: the bar keeps the color, the words keep the skin's own.
    expect(highlightColors('#ffd60a', '#f4f4f8')).toEqual({ markColor: '#ffd60a', textColor: null, readable: false });
    // The limit is the 4.5:1 of normal-size text.
    expect(contrastRatio('#767676', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(highlightColors('#767676', '#ffffff').readable).toBe(true);
    expect(highlightColors('#777777', '#ffffff').readable).toBe(false);
  });

  it('every offered color is readable on at least one built-in skin, and each skin has a readable choice', () => {
    for (const color of HIGHLIGHT_PRESET_COLORS) {
      const readableOn = SKINS.filter((skin) => highlightColors(color, skin.tokens.colors.surfaceAlt).readable);
      expect(readableOn.length, color).toBeGreaterThan(0);
    }
    for (const skin of SKINS) {
      // The skin's own highlight color always is (packages/themes checks every skin).
      expect(contrastRatio(skin.tokens.colors.lyricActive, skin.tokens.colors.surfaceAlt), skin.id).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('sync correction [F-M05-05]', () => {
  it('is shown with its direction and one decimal', () => {
    expect(formatOffset(0)).toBe('0.0');
    expect(formatOffset(0.5)).toBe('+0.5');
    expect(formatOffset(-1)).toBe('−1.0');
    expect(formatOffset(12.34)).toBe('+12.3');
    // Rounding to a tenth never shows "−0.0".
    expect(formatOffset(-0.04)).toBe('0.0');
    expect(formatOffset(0.04)).toBe('0.0');
  });

  it('the limit saved by the browser and the limit applied to the lines are the same', () => {
    expect(LYRICS_LIMITS.maxOffsetMs).toBe(LYRIC_OFFSET_LIMIT_SEC * 1000);
    expect(clampOffset(LYRIC_OFFSET_LIMIT_SEC * 1000 + 1)).toBe(LYRICS_LIMITS.maxOffsetMs);
    expect(clampOffset(-LYRIC_OFFSET_LIMIT_SEC * 1000 - 1)).toBe(-LYRICS_LIMITS.maxOffsetMs);
  });
});
