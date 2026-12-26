'use client';

import { useSyncExternalStore } from 'react';
import { cn } from './cn';
import { Icon } from './Icon';

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  /** One button, e.g. "Undo"; pressing it also closes the message. */
  action?: ToastAction;
}

let items: readonly ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
/** Running timers, and how long each message still has once it is let go again. */
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const remaining = new Map<number, { ms: number; since: number }>();
/** Messages being pointed at or holding the focus: they wait until they are let go. */
const held = new Set<number>();
const MAX_VISIBLE = 3;

function emit() {
  for (const listener of listeners) listener();
}

function stopTimer(id: number) {
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  timers.delete(id);
}

function startTimer(id: number) {
  const left = remaining.get(id);
  if (!left || held.has(id)) return;
  stopTimer(id);
  left.since = Date.now();
  timers.set(id, setTimeout(() => toast.dismiss(id), left.ms));
}

function forget(id: number) {
  stopTimer(id);
  remaining.delete(id);
  held.delete(id);
}

/** Global toast queue. Call from anywhere on the client: `toast.show('Reserved')`. */
export const toast = {
  show(message: string, options: { tone?: ToastTone; durationMs?: number; action?: ToastAction } = {}): number {
    const id = nextId++;
    const item: ToastItem = { id, message, tone: options.tone ?? 'info', ...(options.action ? { action: options.action } : {}) };
    // Keep at most three visible so messages never cover the screen; plain messages make way
    // before ones with a button (an "Undo" must not vanish because another message came).
    let kept = [...items, item];
    while (kept.length > MAX_VISIBLE) {
      const drop = kept.find((entry) => !entry.action && entry.id !== id) ?? kept[0]!;
      forget(drop.id);
      kept = kept.filter((entry) => entry !== drop);
    }
    items = kept;
    emit();
    // A message with a button (e.g. "Undo") stays until it is closed, so nobody has to race a clock
    // to use it (WCAG 2.2.1). One given a time of its own waits while it is pointed at or focused.
    const duration = options.durationMs ?? (options.action ? 0 : 3500);
    if (duration > 0) {
      remaining.set(id, { ms: duration, since: Date.now() });
      startTimer(id);
    }
    return id;
  },
  dismiss(id: number): void {
    forget(id);
    items = items.filter((item) => item.id !== id);
    emit();
  },
  /** Stop the clock of a message while the person points at it or has the focus in it. */
  hold(id: number): void {
    // Only a message with a button waits: a plain one under a resting mouse pointer still goes.
    if (held.has(id) || !items.some((item) => item.id === id && item.action)) return;
    held.add(id);
    const left = remaining.get(id);
    if (left && timers.has(id)) left.ms = Math.max(1500, left.ms - (Date.now() - left.since));
    stopTimer(id);
  },
  release(id: number): void {
    if (!held.delete(id)) return;
    startTimer(id);
  },
  /** The messages on screen, oldest first. */
  list(): readonly ToastItem[] {
    return items;
  },
  clear(): void {
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    remaining.clear();
    held.clear();
    items = [];
    emit();
  },
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const getSnapshot = () => items;
const EMPTY: readonly ToastItem[] = [];
const getServerSnapshot = () => EMPTY;

const TONE: Record<ToastTone, string> = {
  info: 'border-line',
  success: 'border-success',
  warning: 'border-warning',
  danger: 'border-danger',
};

/**
 * Renders the toast stack. Placed above the bottom navigation so it never hides controls. A phone
 * shows the newest message only (D-175): three of them covered the words and the reserve buttons.
 * The ones behind it keep their clocks; one with a button ("Undo") is back when the newest has gone.
 */
export function ToastViewport({ closeLabel }: { closeLabel: string }) {
  const list = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      data-testid="toast-viewport"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--gk-bottom-nav,0px)+12px)] z-[60] flex flex-col items-center gap-2 px-3"
    >
      {list.map((item) => (
        <div
          key={item.id}
          role="status"
          data-testid="toast"
          onPointerEnter={() => toast.hold(item.id)}
          onPointerLeave={() => toast.release(item.id)}
          onFocus={() => toast.hold(item.id)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) toast.release(item.id);
          }}
          className={cn('pointer-events-auto flex max-w-md items-center max-md:[&:not(:last-child)]:hidden gap-3 rounded-skin-md border bg-surface px-4 py-3 text-fg shadow-skin-lg', TONE[item.tone])}
        >
          <span className="min-w-0 flex-1 break-words">{item.message}</span>
          {item.action ? (
            <button
              type="button"
              data-testid="toast-action"
              onClick={() => {
                toast.dismiss(item.id);
                item.action?.onClick();
              }}
              className="gk-toast-action gk-focusable -my-2 inline-flex min-h-11 shrink-0 items-center rounded-skin-pill px-3 font-semibold text-primary-text hover:underline"
            >
              {item.action.label}
            </button>
          ) : null}
          <button type="button" aria-label={closeLabel} onClick={() => toast.dismiss(item.id)} className="gk-toast-close gk-focusable -my-2 -me-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-skin-pill text-muted hover:text-fg">
            <Icon name="close" />
          </button>
        </div>
      ))}
    </div>
  );
}
