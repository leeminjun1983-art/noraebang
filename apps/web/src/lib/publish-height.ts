'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Publish the height of an element as a CSS custom property on the page (`<html>`), so that a
 * layout elsewhere can leave room for it (e.g. the phone lyrics view under the notices). The
 * property is removed when the element goes away, so the stylesheet's fallback applies again.
 */
export function usePublishedHeight(ref: RefObject<HTMLElement | null>, property: `--gk-${string}`, key: unknown = null): void {
  useEffect(() => {
    const element = ref.current;
    const root = document.documentElement;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const publish = () => root.style.setProperty(property, `${Math.ceil(element.getBoundingClientRect().height)}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty(property);
    };
    // `key` changes when the element may have been mounted or replaced (it can render nothing at first).
  }, [ref, property, key]);
}
