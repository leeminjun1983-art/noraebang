'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => undefined;

/**
 * False while the page is rendered on the server and during hydration, true afterwards.
 * Use it for content whose text depends on the browser (for example country names produced by
 * `Intl`, which can differ between the build machine and the user's browser).
 */
export function useMounted(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
