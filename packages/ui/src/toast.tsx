'use client';

import { useSyncExternalStore } from 'react';
import { cn } from './cn';
import { Icon } from './Icon';

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

let items: readonly ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit() {
  for (const listener of listeners) listener();
}

/** Global toast queue. Call from anywhere on the client: `toast.show('Reserved')`. */
export const toast = {
  show(message: string, options: { tone?: ToastTone; durationMs?: number } = {}): number {
    const id = nextId++;
    // Keep at most three visible so messages never cover the screen.
    items = [...items.slice(-2), { id, message, tone: options.tone ?? 'info' }];
    emit();
    const duration = options.durationMs ?? 3500;
    if (duration > 0) timers.set(id, setTimeout(() => toast.dismiss(id), duration));
    return id;
  },
  dismiss(id: number): void {
    const timer = timers.get(id);
    if (timer) clearTimeout(timer);
    timers.delete(id);
    items = items.filter((item) => item.id !== id);
    emit();
  },
  clear(): void {
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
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

/** Renders the toast stack. Placed above the bottom navigation so it never hides controls. */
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
          className={cn('pointer-events-auto flex max-w-md items-center gap-3 rounded-skin-md border bg-surface px-4 py-3 text-fg shadow-skin-lg', TONE[item.tone])}
        >
          <span className="min-w-0 flex-1 break-words">{item.message}</span>
          <button type="button" aria-label={closeLabel} onClick={() => toast.dismiss(item.id)} className="gk-focusable -my-2 -me-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-skin-pill text-muted hover:text-fg">
            <Icon name="close" />
          </button>
        </div>
      ))}
    </div>
  );
}
