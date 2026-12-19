'use client';

import { useCallback, useEffect, useSyncExternalStore, type RefObject } from 'react';
import media from './layout-media.json';

/**
 * Screen layout, in one place (work order §3.1, §16):
 *  - the screen-size switches, shared with the stylesheets (`@media (--gk-<name>)`, expanded by
 *    postcss-layout-media.cjs from layout-media.json);
 *  - the heights that parts of the page publish on `<html>` so that other parts leave room for them.
 */

export type LayoutMediaName = Exclude<keyof typeof media, '$comment'>;

export const LAYOUT_MEDIA: Readonly<Record<LayoutMediaName, string>> = media;

/** Whether a screen-size switch is on now (false where there is no window). */
export function matchesLayout(name: LayoutMediaName): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(LAYOUT_MEDIA[name]).matches;
}

/** The same switch, kept up to date while the screen turns or the window changes size (false before the page runs). */
export function useLayout(name: LayoutMediaName): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => undefined;
      const query = window.matchMedia(LAYOUT_MEDIA[name]);
      // Safari 13 only has the older addListener.
      if (typeof query.addEventListener === 'function') {
        query.addEventListener('change', changed);
        return () => query.removeEventListener('change', changed);
      }
      query.addListener(changed);
      return () => query.removeListener(changed);
    },
    [name],
  );
  return useSyncExternalStore(subscribe, () => matchesLayout(name), () => false);
}

/**
 * Heights published on `<html>` as CSS custom properties (in px, rounded up). Each is removed when
 * its part goes away, so the stylesheets' fallbacks apply again.
 */
export const LAYOUT_HEIGHTS = {
  /** Phone bottom tabs (globals.css has 0px; stage.css a first guess before they are measured). */
  bottomNav: '--gk-bottom-nav',
  /** The video block of the start screen (pinned on phones). */
  player: '--gk-player-h',
  /** Status lines above the start screen (connection, room, microphones). */
  status: '--gk-status-h',
  /** Notices under the video (cannot play, other videos, playing on YouTube). */
  playerNotices: '--gk-player-notices-h',
} as const;

export type LayoutHeight = (typeof LAYOUT_HEIGHTS)[keyof typeof LAYOUT_HEIGHTS];

/**
 * Publish the height of an element (see `LAYOUT_HEIGHTS`) while it is on the page, so that a
 * layout elsewhere can leave room for it (e.g. the phone lyrics view under the video and notices).
 */
export function usePublishedHeight(ref: RefObject<HTMLElement | null>, property: LayoutHeight, key: unknown = null): void {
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
