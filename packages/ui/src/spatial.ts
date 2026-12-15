/**
 * Spatial (D-pad) focus navigation for TV remotes and keyboards.
 * `pickSpatialTarget` is pure geometry so it can be unit-tested without a browser.
 */
export type Direction = 'up' | 'down' | 'left' | 'right';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const center = (b: Box) => ({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 });

function overlap(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

/**
 * Choose the best candidate in the given direction, or -1 when there is none.
 * Candidates sharing the row/column with the current element are strongly preferred, then distance.
 */
export function pickSpatialTarget(current: Box, candidates: readonly Box[], direction: Direction): number {
  const c = center(current);
  let best = -1;
  let bestScore = Number.POSITIVE_INFINITY;
  const horizontal = direction === 'left' || direction === 'right';

  candidates.forEach((box, index) => {
    const p = center(box);
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    // Must lie beyond the current element's edge in the travel direction.
    const ahead =
      direction === 'right' ? box.left >= current.right - 1 || dx > (current.right - current.left) / 2
      : direction === 'left' ? box.right <= current.left + 1 || -dx > (current.right - current.left) / 2
      : direction === 'down' ? box.top >= current.bottom - 1 || dy > (current.bottom - current.top) / 2
      : box.bottom <= current.top + 1 || -dy > (current.bottom - current.top) / 2;
    if (!ahead) return;

    const primary = horizontal
      ? direction === 'right' ? Math.max(0, box.left - current.right) : Math.max(0, current.left - box.right)
      : direction === 'down' ? Math.max(0, box.top - current.bottom) : Math.max(0, current.top - box.bottom);
    const aligned = horizontal ? overlap(current.top, current.bottom, box.top, box.bottom) : overlap(current.left, current.right, box.left, box.right);
    const orthogonal = horizontal ? Math.abs(dy) : Math.abs(dx);
    // Aligned candidates win; otherwise sideways distance is penalized more than forward distance.
    const score = primary + (aligned > 0 ? 0 : orthogonal * 3 + 1000);
    if (score < bestScore) {
      bestScore = score;
      best = index;
    }
  });
  return best;
}

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

const KEY_DIRECTION: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

/**
 * Whether a control can be reached on screen: it has a size, is rendered (fixed controls such as
 * a notification's close button have no offsetParent but count), and is not entirely cut away by
 * a box that does not scroll (overflow hidden / clip). Such a control would get the focus without
 * being seen, and scrolling it into view would slide a fixed layout such as the TV screen.
 */
type Clip = { x: boolean; y: boolean; box: DOMRect } | null;

function isVisible(el: HTMLElement, clips: Map<Element, Clip>): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
  for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
    let clip = clips.get(node);
    if (clip === undefined) {
      const style = getComputedStyle(node);
      const x = style.overflowX === 'hidden' || style.overflowX === 'clip';
      const y = style.overflowY === 'hidden' || style.overflowY === 'clip';
      clip = x || y ? { x, y, box: node.getBoundingClientRect() } : null;
      clips.set(node, clip);
    }
    if (!clip) continue;
    const { x: clipsX, y: clipsY, box } = clip;
    if (clipsY && (rect.bottom <= box.top || rect.top >= box.bottom)) return false;
    if (clipsX && (rect.right <= box.left || rect.left >= box.right)) return false;
  }
  return true;
}

/** Handle one keydown. Returns true when focus was moved (the caller should preventDefault). */
export function handleSpatialKey(event: KeyboardEvent, root: ParentNode = document): boolean {
  const direction = KEY_DIRECTION[event.key];
  if (!direction || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;

  const active = document.activeElement as HTMLElement | null;
  if (active) {
    const tag = active.tagName;
    const type = (active as HTMLInputElement).type;
    if (active.isContentEditable || tag === 'SELECT' || tag === 'TEXTAREA') return false;
    if (tag === 'INPUT') {
      // Range sliders use left/right; text inputs use left/right for the caret.
      if (type === 'range') {
        if (direction === 'left' || direction === 'right') return false;
      } else if (direction === 'left' || direction === 'right') {
        return false;
      }
    }
    // Radio groups and tab lists manage their own arrow keys.
    if (active.closest('[data-arrow-keys="native"]')) return false;
    // A scrolling area (the lyrics) scrolls with up/down while it can, a page at a time; at its end
    // the controls inside it (shown there now) come next, then the focus moves on.
    if (active.matches('[data-arrow-keys="scroll"]') && (direction === 'up' || direction === 'down')) {
      const room = direction === 'up' ? active.scrollTop : active.scrollHeight - active.clientHeight - active.scrollTop;
      if (room > 1) {
        // Scrolled here rather than left to the browser: older TV browsers do not scroll a box with the arrows.
        const step = Math.max(40, Math.round(active.clientHeight * 0.8));
        active.scrollBy({ top: direction === 'up' ? -step : step, behavior: 'auto' });
        return true;
      }
      if (direction === 'down') {
        const box = active.getBoundingClientRect();
        const inside = Array.from(active.querySelectorAll<HTMLElement>(FOCUSABLE)).find((el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
        });
        if (inside) {
          inside.focus();
          return true;
        }
      }
    }
  }

  // While a dialog is open, navigation stays inside it.
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  const scope: ParentNode = dialogs.length > 0 ? dialogs[dialogs.length - 1]! : root;
  // One look at each box per key press (TV browsers are slow); the focused control always counts as the start.
  const clips = new Map<Element, Clip>();
  const all = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el === active || isVisible(el, clips));
  if (all.length === 0) return false;

  if (!active || active === document.body || !all.includes(active)) {
    all[0]!.focus();
    return true;
  }
  const others = all.filter((el) => el !== active);
  const index = pickSpatialTarget(active.getBoundingClientRect(), others.map((el) => el.getBoundingClientRect()), direction);
  const target = others[index];
  if (!target) return false;
  target.focus();
  target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  return true;
}
