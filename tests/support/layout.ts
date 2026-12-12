import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, TestInfo } from '@playwright/test';
import { LOCALE_CODES } from '@gk/i18n';
import { DEFAULT_SKIN_ID, SKIN_IDS } from '@gk/themes';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const SCREENS_DIR = resolve(ROOT, 'reports/screens');

/** The four screen classes of the work order (§19.4): phone, tablet, PC, TV. */
export const VIEWPORTS = {
  phone: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
  pc: { width: 1440, height: 900 },
  tv: { width: 1920, height: 1080 },
} as const;
export type ViewportName = keyof typeof VIEWPORTS;
export const VIEWPORT_NAMES = Object.keys(VIEWPORTS) as ViewportName[];

/** What every screen is checked in: all languages with the default skin, and every other skin in Korean. */
export const SCREEN_COMBINATIONS: Array<{ locale: string; skin: string }> = [
  ...LOCALE_CODES.map((locale) => ({ locale, skin: DEFAULT_SKIN_ID })),
  ...SKIN_IDS.filter((skin) => skin !== DEFAULT_SKIN_ID).map((skin) => ({ locale: 'ko', skin })),
];

/** Start from an empty browser (no queue, favorites, history or room of the previous combination) with this skin. */
export async function useSkin(page: Page, skin: string): Promise<void> {
  await page.evaluate((id) => {
    localStorage.clear();
    localStorage.setItem('gk.prefs.v1', JSON.stringify({ skin: id }));
    localStorage.setItem('gk.skin', id);
  }, skin);
}

/** The video itself belongs to YouTube: its inside is not ours to audit (and never restyled). */
export const PLAYER_EMBED = '[data-player-host]';

export interface LayoutProblem {
  kind: 'overflow' | 'offscreen' | 'clipped-text' | 'covered' | 'contrast' | 'small-target' | 'small-text';
  detail: string;
}

export interface AuditOptions {
  /** Audit only this subtree (e.g. an open dialog); default: the whole page. */
  root?: string;
  /** Check touch target sizes (phones and tablets). */
  touch?: boolean;
  /** Smallest acceptable text size in CSS px (default 12; TV layouts use a larger value). */
  minTextPx?: number;
  /** Selectors whose subtrees are not audited (third-party embeds such as the video player). */
  ignore?: string[];
}

/**
 * Generic screen audit used by the visual tests: sideways scrolling, content outside the
 * viewport, clipped text, controls covered by other elements, text contrast (WCAG AA),
 * touch target size and minimum text size. Returns human-readable problems (empty = fine).
 */
export async function auditLayout(page: Page, options: AuditOptions = {}): Promise<LayoutProblem[]> {
  return page.evaluate(
    ({ rootSelector, touch, minTextPx, ignore }) => {
      const problems: Array<{ kind: string; detail: string }> = [];
      const seen = new Set<string>();
      const report = (kind: string, detail: string) => {
        const key = `${kind}|${detail}`;
        if (seen.has(key) || problems.length >= 40) return;
        seen.add(key);
        problems.push({ kind, detail });
      };
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const root = rootSelector ? document.querySelector(rootSelector) : document.body;
      if (!root) return [{ kind: 'overflow', detail: `audit root ${rootSelector} not found` }];

      const describe = (el: Element) => {
        const id = el.getAttribute('data-testid');
        const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
        return `<${el.tagName.toLowerCase()}${id ? ` data-testid="${id}"` : ''}>${text ? ` "${text}"` : ''}`;
      };
      const isIgnored = (el: Element) => ignore.some((selector) => el.closest(selector));
      const isVisible = (el: Element) => {
        // Covers display:none, visibility, opacity 0 and closed <details> (content-visibility).
        if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) return false; // includes screen-reader-only text
        for (let node: Element | null = el; node; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return false;
        }
        return true;
      };
      const hasOwnText = (el: Element) => Array.from(el.childNodes).some((node) => node.nodeType === 3 && (node.textContent ?? '').trim().length > 0);
      /** The nearest box that scrolls on its own. The page itself (body / html) scrolls with the window and does not count. */
      const scrollableAncestor = (el: Element, axis: 'x' | 'y') => {
        for (let node = el.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
          const style = getComputedStyle(node);
          const overflow = axis === 'x' ? style.overflowX : style.overflowY;
          if (overflow === 'auto' || overflow === 'scroll') return node;
        }
        return null;
      };
      const fixedAncestor = (el: Element) => {
        for (let node: Element | null = el; node; node = node.parentElement) {
          const position = getComputedStyle(node).position;
          if (position === 'fixed' || position === 'sticky') return node;
        }
        return null;
      };
      const INTERACTIVE = 'button, a[href], input, select, textarea, [role="switch"], [role="radio"], [role="tab"], [role="slider"], [tabindex]:not([tabindex="-1"])';

      // 1. Sideways scrolling of the page.
      const overflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw;
      if (overflow > 0) report('overflow', `the page is ${overflow}px wider than the screen`);

      const elements = Array.from(root.querySelectorAll('*')).filter((el) => isVisible(el) && !isIgnored(el));
      const textElements = elements.filter(hasOwnText);
      const interactive = elements.filter((el) => el.matches(INTERACTIVE) && !(el as HTMLButtonElement).disabled && el.getAttribute('aria-disabled') !== 'true');

      // 2. Text or controls outside the screen with no way to scroll to them.
      for (const el of new Set([...textElements, ...interactive])) {
        const rect = el.getBoundingClientRect();
        if ((rect.left < -1 || rect.right > vw + 1) && !scrollableAncestor(el, 'x')) report('offscreen', `${describe(el)} extends past the side of the screen`);
        if (fixedAncestor(el) && (rect.top < -1 || rect.bottom > vh + 1) && !scrollableAncestor(el, 'y')) report('offscreen', `${describe(el)} is cut off at the top or bottom of the screen`);
      }

      // 3. Text cut off inside its own box (without an ellipsis that shows it is shortened).
      for (const el of textElements) {
        const style = getComputedStyle(el);
        const html = el as HTMLElement;
        const clamped = style.getPropertyValue('-webkit-line-clamp') !== 'none' && style.getPropertyValue('-webkit-line-clamp') !== '';
        if (html.scrollWidth > html.clientWidth + 1 && (style.overflowX === 'hidden' || style.overflowX === 'clip') && style.textOverflow !== 'ellipsis' && !clamped) {
          report('clipped-text', `${describe(el)} is cut off horizontally`);
        }
        if (html.scrollHeight > html.clientHeight + 2 && (style.overflowY === 'hidden' || style.overflowY === 'clip') && !clamped && style.textOverflow !== 'ellipsis') {
          report('clipped-text', `${describe(el)} is cut off vertically`);
        }
      }

      // 4. Controls hidden behind another element.
      /** What is drawn at the middle of the control: 'away' = not on screen, null = the control itself. */
      const coveredBy = (el: Element): Element | 'away' | null => {
        const rect = el.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > vh) return 'away';
        const x = Math.min(Math.max(rect.left + rect.width / 2, 0), vw - 1);
        const y = Math.min(Math.max(rect.top + rect.height / 2, 0), vh - 1);
        const top = document.elementFromPoint(x, y);
        if (!top || el.contains(top) || top.contains(el)) return null;
        // A label wrapping the control, or the control's own label, counts as the control.
        if (top.closest('label')?.contains(el)) return null;
        return top;
      };
      /** Bars pinned to the top or bottom of the screen (sticky video, bottom tabs, …). */
      const pinnedBars = Array.from(document.querySelectorAll('*')).filter((el) => {
        const position = getComputedStyle(el).position;
        return (position === 'fixed' || position === 'sticky') && isVisible(el);
      });
      /** The part of the screen that no pinned bar covers right now. */
      const freeBand = () => {
        let top = 0;
        let bottom = vh;
        for (const bar of pinnedBars) {
          const rect = bar.getBoundingClientRect();
          if (rect.width < vw * 0.5 || rect.height >= vh * 0.9) continue; // corner widgets, full-screen layers
          if (rect.top <= 1 && rect.bottom > 0) top = Math.max(top, rect.bottom);
          else if (rect.bottom >= vh - 1 && rect.top < vh) bottom = Math.min(bottom, rect.top);
        }
        return { top, bottom };
      };
      for (const el of interactive) {
        const rect = el.getBoundingClientRect();
        // Bring the control into view first — also inside scrolling rows such as tab bars.
        const scroller = scrollableAncestor(el, 'x') ?? scrollableAncestor(el, 'y');
        const box = scroller?.getBoundingClientRect();
        const outsideScroller = !!box && (rect.left < box.left || rect.right > box.right || rect.top < box.top || rect.bottom > box.bottom);
        if (rect.top < 0 || rect.bottom > vh || rect.left < 0 || rect.right > vw || outsideScroller) {
          el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior });
        }
        let top = coveredBy(el);
        if (top === 'away' || top === null) continue;
        // Content scrolls underneath pinned bars. That is fine as long as the control can be
        // scrolled clear of them: move it into the free part of the screen and look again.
        const bar = fixedAncestor(top);
        if (bar && bar !== fixedAncestor(el)) {
          el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' as ScrollBehavior });
          const vertical = scrollableAncestor(el, 'y');
          // The free part changes while scrolling (a sticky bar only pins once it reaches the top), so look more than once.
          for (let attempt = 0; attempt < 3 && top !== null && top !== 'away'; attempt += 1) {
            const band = freeBand();
            const now = el.getBoundingClientRect();
            const delta = now.top + now.height / 2 - (band.top + band.bottom) / 2;
            if (vertical) vertical.scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior });
            else window.scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior });
            top = coveredBy(el);
          }
          if (top === 'away' || top === null) continue;
        }
        report('covered', `${describe(el)} is covered by ${describe(top)}`);
      }
      window.scrollTo(0, 0);

      // 5. Text contrast (WCAG 2.1 AA: 4.5:1, large text 3:1).
      const parse = (value: string): [number, number, number, number] | null => {
        const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/.exec(value);
        if (!match) return null;
        const alphaText = match[4];
        const alpha = alphaText === undefined ? 1 : alphaText.endsWith('%') ? Number(alphaText.slice(0, -1)) / 100 : Number(alphaText);
        return [Number(match[1]), Number(match[2]), Number(match[3]), alpha];
      };
      const over = (top: [number, number, number, number], bottom: [number, number, number]): [number, number, number] => [
        top[0] * top[3] + bottom[0] * (1 - top[3]),
        top[1] * top[3] + bottom[1] * (1 - top[3]),
        top[2] * top[3] + bottom[2] * (1 - top[3]),
      ];
      const luminance = (rgb: [number, number, number]) => {
        const [r, g, b] = rgb.map((channel) => {
          const c = channel / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        }) as [number, number, number];
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      for (const el of textElements) {
        if ((el as HTMLButtonElement).disabled || el.closest('[disabled], [aria-disabled="true"]')) continue;
        const style = getComputedStyle(el);
        const color = parse(style.color);
        if (!color) continue;
        // Collect background layers up to the first opaque one; images / gradients cannot be judged here.
        const layers: Array<[number, number, number, number]> = [];
        let opaque: [number, number, number] | null = null;
        let unknown = false;
        let opacity = 1;
        for (let node: Element | null = el; node && !opaque; node = node.parentElement) {
          const nodeStyle = getComputedStyle(node);
          opacity *= Number(nodeStyle.opacity);
          if (nodeStyle.backgroundImage !== 'none') {
            unknown = true;
            break;
          }
          const background = parse(nodeStyle.backgroundColor);
          if (!background || background[3] === 0) continue;
          if (background[3] >= 1) opaque = [background[0], background[1], background[2]];
          else layers.push(background);
        }
        if (unknown) continue;
        let background: [number, number, number] = opaque ?? [255, 255, 255];
        for (const layer of layers.reverse()) background = over(layer, background);
        const foreground = over([color[0], color[1], color[2], color[3] * opacity], background);
        const l1 = luminance(foreground);
        const l2 = luminance(background);
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        const size = parseFloat(style.fontSize);
        const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
        const needed = large ? 3 : 4.5;
        if (ratio + 0.01 < needed) report('contrast', `${describe(el)} has contrast ${ratio.toFixed(2)}:1 (needs ${needed}:1)`);
        if (size < minTextPx) report('small-text', `${describe(el)} uses ${size}px text (minimum ${minTextPx}px)`);
      }

      // 6. Touch targets.
      if (touch) {
        for (const el of interactive) {
          if (el.matches('a[href]') && getComputedStyle(el).display.startsWith('inline') && !getComputedStyle(el).display.includes('flex')) continue; // links inside sentences
          const rect = el.getBoundingClientRect();
          if (Math.min(rect.width, rect.height) < 32) report('small-target', `${describe(el)} is only ${Math.round(rect.width)}×${Math.round(rect.height)}px`);
        }
      }
      return problems;
    },
    { rootSelector: options.root ?? null, touch: options.touch ?? false, minTextPx: options.minTextPx ?? 12, ignore: options.ignore ?? [] },
  ) as Promise<LayoutProblem[]>;
}

/** Save a screenshot as QA evidence (reports/screens/<viewport>/<name>.jpg) and attach it to the test. */
export async function captureScreen(page: Page, testInfo: TestInfo, viewport: string, name: string): Promise<string> {
  const file = resolve(SCREENS_DIR, viewport, `${name}.jpg`);
  mkdirSync(dirname(file), { recursive: true });
  await page.screenshot({ path: file, type: 'jpeg', quality: 72, animations: 'disabled', caret: 'hide' });
  await testInfo.attach(`${viewport}/${name}`, { path: file, contentType: 'image/jpeg' });
  return file;
}

/** True when keyboard focus on the element is visibly marked (outline or shadow). */
export async function hasVisibleFocus(page: Page, selector: string): Promise<boolean> {
  return page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) return false;
    const snapshot = () => {
      const style = getComputedStyle(el);
      return { outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`, shadow: style.boxShadow, hasOutline: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2 };
    };
    (document.activeElement as HTMLElement | null)?.blur();
    const before = snapshot();
    el.focus({ focusVisible: true } as FocusOptions);
    const after = snapshot();
    return document.activeElement === el && (after.hasOutline || after.shadow !== before.shadow) && (after.outline !== before.outline || after.shadow !== before.shadow);
  }, selector);
}
