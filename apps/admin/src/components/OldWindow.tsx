'use client';

import { useEffect } from 'react';
import { Notice } from '@gk/ui';
import { isWorking } from '@/lib/running';
import { useTx } from '@/lib/tx';
import { useSiteMap } from './map-context';

/**
 * D-201 — a window opened before the program was last changed goes on by the rules of then, and may
 * leave songs lying. Windows
 * opened since D-219 take up the new version by themselves; one from before must be reloaded by a person.
 */
export function OldWindow({ className }: { className?: string }) {
  const tx = useTx();
  const { sources } = useSiteMap();
  const old = sources?.running?.some((one) => one.old && !one.renews) ?? false;
  // D-219: nothing to do for these.
  const renews = !old && (sources?.running?.some((one) => one.old) ?? false);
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
  if (renews)
    return (
      <Notice tone="info" className={className} testId="window-renews" title={tx('새 버전이 나왔습니다', 'There is a new version')}>
        {tx('공장을 돌리는 창이 지금 하는 곡을 끝내고 스스로 새 버전으로 바꾼 뒤 이어서 일합니다. 하실 일은 없습니다.', 'The window that runs the factory finishes its song, takes up the new version by itself and goes on. Nothing for you to do.')}
      </Notice>
    );
  if (!old) return null;
  return (
    <Notice tone="warning" className={className} testId="old-window" title={tx('공장을 돌리는 창이 예전 버전입니다', 'The window that runs the factory has an old version')}>
      {isWorking() ? null : `${tx('이 창이 아니라 공장을 켜 둔 다른 창(다른 컴퓨터일 수 있음)의 이야기입니다.', 'This is about another window that runs the factory, maybe at another computer, not about this one.')} `}
      {tx('공장을 켜 둔 창을 새로고침하고 전원을 다시 켜 주세요. 그대로 두면 새로 할 수 있게 된 곡을 건너뜁니다.', 'Reload the window the factory runs in and switch the power on again. As it is, it passes over songs it could take on now.')}
    </Notice>
  );
}
