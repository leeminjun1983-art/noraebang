'use client';

import { Badge } from '@gk/ui';
import { ConfirmButton } from '@/components/fields';
import { adminApi } from '@/lib/api';
import type { DanceChannel } from '@/lib/learn/types';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';

/** D-113 — the registered channels of one person dancing songs (D-122: in the settings; a channel is added in the box at the top). */
export function ChannelList({ channels, onChanged }: { channels: DanceChannel[] | null; onChanged: () => Promise<void> }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  return (
    <section className="flex flex-col gap-1 rounded-skin-md border border-line p-3" data-testid="inbox-channels">
        <h4 className="text-sm font-bold">{tx('등록한 채널', 'Registered channels')}</h4>
        {channels && channels.length === 0 ? <p className="text-sm text-muted">{tx('없습니다.', 'None.')}</p> : null}
        <ul className="flex flex-col divide-y divide-line rounded-skin-md border border-line">
          {(channels ?? []).map((item) => (
            <li key={item.channelId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm" data-testid="inbox-channel-item" data-channel-id={item.channelId}>
              <span className="min-w-0 flex-1 truncate font-semibold" translate="no">
                {item.title || item.channelId}
              </span>
              <Badge tone="primary">{tx(`대기 ${item.counts.ready}`, `waiting ${item.counts.ready}`)}</Badge>
              <Badge tone={item.counts.no_song > 0 ? 'warning' : 'neutral'}>{tx(`곡 확인 ${item.counts.no_song}`, `song to pick ${item.counts.no_song}`)}</Badge>
              <span className="text-muted">{item.checkedAt ? tx(`확인 ${formatDateTime(item.checkedAt, lang)}`, `checked ${formatDateTime(item.checkedAt, lang)}`) : null}</span>
              {item.lastError ? <Badge tone="danger">{item.lastError}</Badge> : null}
              <ConfirmButton
                label={tx('등록 해제', 'Remove')}
                confirmLabel={tx('정말 해제', 'Really remove')}
                onConfirm={async () => {
                  await adminApi(`/dance/channels/${item.channelId}`, { method: 'DELETE' });
                  await onChanged();
                }}
                testId="inbox-channel-remove"
              />
            </li>
          ))}
        </ul>
      </section>
  );
}
