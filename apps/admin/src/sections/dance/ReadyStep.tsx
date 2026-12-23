'use client';

import { useState } from 'react';
import { ConfirmButton } from '@/components/fields';
import { adminApi } from '@/lib/api';
import type { InboxItem } from '@/lib/learn/types';
import { useTx } from '@/lib/tx';
import { VideoBox, youtubeUrl } from './VideoBox';
import { Workbench, type WorkRow } from './Workbench';

/**
 * "② 곡 찾은 영상" of 안무영상검수: the dance video beside the noraebang video it goes with, so the
 * operator sees at once whether it is really the choreography of that song. A right one is left as
 * it is; a wrong one (an introduction, another song) is taken off the lists for good.
 */
export function ReadyStep({ items, onChanged }: { items: InboxItem[]; onChanged: () => Promise<void> }) {
  const tx = useTx();
  const [selected, setSelected] = useState<string | null>(null);
  const index = Math.max(0, items.findIndex((entry) => entry.danceVideoId === selected));
  const item = items[index] ?? null;
  const rows: WorkRow[] = items.map((entry) => ({ id: entry.danceVideoId, title: entry.title, sub: entry.songTitle }));

  const main = item ? (
    <>
      <h3 className="font-display text-xl font-bold" translate="no">
        {item.title || item.danceVideoId}
      </h3>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <h4 className="font-bold">{tx('안무 영상', 'Dance video')}</h4>
          <VideoBox videoId={item.danceVideoId} testId="ready-dance-player" />
        </div>
        <div className="flex flex-col gap-1">
          <h4 className="font-bold">{tx('노래방 영상', 'Karaoke video')}</h4>
          <VideoBox videoId={item.songVideoId} testId="ready-song-player" />
          <p className="text-sm text-muted" translate="no">
            {item.songTitle}
          </p>
        </div>
      </div>
      <p className="text-sm text-muted">
        {tx('안무가 맞고 같은 노래면 그대로 두고 다음 영상으로 넘어가세요. 소개 영상이거나 다른 노래면 "목록에서 빼기"를 누르세요. 뺀 영상은 다시 나오지 않습니다.', 'If it is the dance of this song, leave it and go on. If it is an introduction or another song, take it off the list; it will not come back.')}
      </p>
    </>
  ) : (
    <p className="text-muted">{tx('없습니다.', 'Nothing.')}</p>
  );

  const actions = item ? (
    <>
      <ConfirmButton
        key={item.danceVideoId}
        label={tx('목록에서 빼기', 'Take off the list')}
        confirmLabel={tx('정말 빼기', 'Really take off')}
        onConfirm={async () => {
          await adminApi(`/dance/exclude/${item.danceVideoId}`, { method: 'POST', body: { songVideoId: item.songVideoId, title: item.title } });
          setSelected(items[index + 1]?.danceVideoId ?? null);
          await onChanged();
        }}
        testId="ready-exclude"
      />
      <span className="ms-auto" />
      <a href={youtubeUrl(item.danceVideoId)} target="_blank" rel="noopener noreferrer" className="gk-focusable inline-flex min-h-11 items-center rounded-skin-md border border-line bg-surface-alt px-4 font-semibold" data-testid="ready-youtube">
        {tx('유튜브에서 보기', 'Open on YouTube')}
      </a>
    </>
  ) : null;

  return (
    <Workbench
      testId="dance-ready"
      hint={tx('노래방 곡과 짝지은 안무 영상입니다. 진짜 안무인지 나란히 보고 확인하세요.', 'Dance videos paired with a karaoke song. See side by side whether each really is its dance.')}
      rows={rows}
      selected={item?.danceVideoId ?? null}
      onSelect={setSelected}
      empty={tx('없습니다.', 'Nothing.')}
      main={main}
      actions={actions}
    />
  );
}
