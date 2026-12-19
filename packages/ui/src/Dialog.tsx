'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './Button';
import { closeLayer, openLayer } from './back-stack';
import { cn } from './cn';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  closeLabel: string;
  children: ReactNode;
  footer?: ReactNode;
  /** `sheet` docks to the bottom on small screens (phone-friendly). */
  variant?: 'center' | 'sheet';
  size?: 'sm' | 'md' | 'lg';
  /** When false the dialog cannot be dismissed by Escape / backdrop (e.g. safety notice). */
  dismissible?: boolean;
  testId?: string;
}

/**
 * Accessible modal dialog: focus is moved inside, trapped while open, and restored on close.
 * Escape and the TV remote "Back" key close it.
 * Rendered in a portal on <body>, so it always covers the viewport no matter where it is declared
 * (a sticky / blurred header would otherwise become the containing block of a fixed element).
 */
export function Dialog({ open, onClose, title, closeLabel, children, footer, variant = 'center', size = 'md', dismissible = true, testId }: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // The phone's Back button closes the dialog (instead of leaving the app).
  useEffect(() => {
    if (!open || !dismissible) return;
    const layer = openLayer(() => onCloseRef.current());
    return () => closeLayer(layer);
  }, [open, dismissible]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>('[data-autofocus]') ?? panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      // 461 = webOS Back, 10009 = Tizen Back
      const isBack = event.key === 'Escape' || event.key === 'GoBack' || event.keyCode === 461 || event.keyCode === 10009;
      if (isBack && dismissible) {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const firstItem = items[0]!;
      const lastItem = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open, dismissible]);

  if (!open || typeof document === 'undefined') return null;
  const width = size === 'sm' ? 'max-w-sm' : size === 'lg' ? 'max-w-3xl' : 'max-w-xl';

  return createPortal(
    <div
      className={cn('fixed inset-0 z-50 flex bg-black/70 p-0 sm:p-4', variant === 'sheet' ? 'items-end sm:items-center' : 'items-center', 'justify-center')}
      onMouseDown={(event) => {
        if (dismissible && event.target === event.currentTarget) onClose();
      }}
      data-gk-dialog-backdrop
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid={testId}
        className={cn(
          'flex max-h-[92vh] w-full flex-col border border-line bg-surface text-fg shadow-skin-lg outline-none',
          width,
          variant === 'sheet' ? 'rounded-t-skin-lg sm:rounded-skin-lg' : 'm-3 rounded-skin-lg sm:m-0',
        )}
      >
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <h2 id={titleId} className="font-display text-xl font-bold">
            {title}
          </h2>
          {dismissible ? <Button variant="ghost" icon="close" iconOnly aria-label={closeLabel} onClick={onClose} /> : null}
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}
