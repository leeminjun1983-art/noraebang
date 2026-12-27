import { useEffect } from 'react';

/** Keeps the screen on while `active`, where the browser offers it: a screen that turns off stops the work. */
export function useStayAwake(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    let lock: { release: () => Promise<void> } | null = null;
    let gone = false;
    const wakeLock = (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    const ask = () => {
      // The browser gives it back by itself whenever the tab is hidden.
      if (gone || document.visibilityState !== 'visible') return;
      wakeLock?.request('screen').then(
        (value) => {
          if (gone) void value.release().catch(() => undefined);
          else lock = value;
        },
        () => undefined,
      );
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}
