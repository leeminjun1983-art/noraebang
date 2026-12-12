'use client';

import { useEffect } from 'react';
import { handleSpatialKey } from './spatial';

/** Enable arrow-key (TV remote D-pad) focus navigation while `enabled` is true. */
export function useSpatialNavigation(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (handleSpatialKey(event)) event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
