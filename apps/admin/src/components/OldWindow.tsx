'use client';

import { useEffect } from 'react';
import { Notice } from '@gk/ui';
import { isWorking } from '@/lib/running';
import { useTx } from '@/lib/tx';
import { useSiteMap } from './map-context';

/**
 * D-201 — a window opened before the program was last changed goes on by the rules of then, and may
 * leave songs lying. It cannot reload itself: the shared tab would be lost, and only a press shares it again.
 */
export function OldWindow({ className }: { className?: string }) {
  const tx = useTx();
  const { sources } = useSiteMap();
  const old = sources?.running?.some((one) => one.old) ?? false;
  // While a video is read the notice is out of sight; the tab says it all the same.
  const title = tx('새로고침 필요', 'Reload needed');
  useEffect(() => {
    if (!old || !isWorking()) return;
    const before = document.title;
    document.title = `${title} · ${before}`;
    return () => {
      document.title = before;
    };
  }, [old, title]);
  if (!old) return null;
  return (
    <Notice tone="warning" className={className} testId="old-window" title={tx('공장을 돌리는 창이 예전 버전입니다', 'The window that runs the factory has an old version')}>
      {tx('공장을 켜 둔 창을 새로고침하고 전원을 다시 켜 주세요. 그대로 두면 새로 할 수 있게 된 곡을 건너뜁니다.', 'Reload the window the factory runs in and switch the power on again. As it is, it passes over songs it could take on now.')}
    </Notice>
  );
}
