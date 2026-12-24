'use client';

import { Button, Notice } from '@gk/ui';
import type { Trouble } from '@/lib/learn/trouble';
import { useTx } from '@/lib/tx';

const TEXTS: Record<Trouble, [string, string]> = {
  refused: ['이 영상은 우리 사이트에서 재생할 수 없습니다. 삭제됐거나 다른 사이트 재생이 막힌 영상입니다.', 'This video cannot be played on this site: it was removed, or playing it elsewhere is not allowed.'],
  offline: ['유튜브 플레이어를 불러오지 못했습니다. 인터넷 연결이나 광고 차단 프로그램을 확인해 주세요.', 'The YouTube player could not be loaded. Check the connection and any ad blocker.'],
  failed: ['유튜브 플레이어가 재생하지 못했다고 알려 왔습니다.', 'The YouTube player reported that it could not play this.'],
  blocked: ['재생을 눌렀지만 아직 시작되지 않았습니다. 광고가 나오는 중이면 끝날 때까지 기다리고, 화면이 검으면 다시 시도해 주세요.', 'Play was pressed but it has not started. If an advert is running, let it end; if the picture is black, try again.'],
  slow: ['영상을 불러오는 데 오래 걸리고 있습니다. 인터넷이 느리거나 영상이 멈춘 것일 수 있습니다.', 'The video is taking long to load: a slow connection, or it is stuck.'],
};

/** Under the videos, never over them: which one does not play, why, and a way to try again. */
export function TroubleNotice({ trouble, name, onRetry, testId }: { trouble: Trouble; name: string; onRetry: () => void; testId: string }) {
  const tx = useTx();
  return (
    <div data-testid={testId} data-trouble={trouble}>
      <Notice
        tone="warning"
        title={tx(`${name}이 재생되지 않습니다`, `${name} is not playing`)}
        action={
          trouble === 'refused' ? undefined : (
            <Button variant="secondary" onClick={onRetry} data-testid={`${testId}-retry`}>
              {tx('다시 시도', 'Try again')}
            </Button>
          )
        }
      >
        {tx(...TEXTS[trouble])}
      </Notice>
    </div>
  );
}
