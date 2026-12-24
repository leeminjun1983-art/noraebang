'use client';

import { useEffect, useState } from 'react';
import { cn } from '@gk/ui';
import { SectionHeader } from '@/components/Loadable';
import { adminApi } from '@/lib/api';
import type { DanceChannel, InboxItem, LearnAttempt } from '@/lib/learn/types';
import { useTx } from '@/lib/tx';
import { AttemptStep } from './dance/AttemptStep';
import { ChannelList } from './dance/ChannelList';
import { PasteBar } from './dance/PasteBar';
import { ReadyStep } from './dance/ReadyStep';
import { SongStep } from './dance/SongStep';

type InboxTab = 'song' | 'ready' | 'filtered' | 'channels';

/**
 * D-122, D-142 — the dance videos collected from links and registered channels: which song each is,
 * and what was left out. Nothing is scanned here: the automatic scan is in 댄스모션검수 (D-154).
 */
export function DanceInboxSection() {
  const tx = useTx();
  const [tab, setTab] = useState<InboxTab>('song');
  const [attempts, setAttempts] = useState<LearnAttempt[]>([]);
  const [inbox, setInbox] = useState<{ items: InboxItem[]; channels: DanceChannel[] } | null>(null);

  const reload = async () => {
    try {
      const [tried, now] = await Promise.all([adminApi<{ attempts: LearnAttempt[] }>('/dance/learn-attempts'), adminApi<{ items: InboxItem[]; channels: DanceChannel[] }>('/dance/inbox')]);
      setAttempts(tried.attempts);
      setInbox(now);
    } catch {
      setAttempts([]);
      setInbox({ items: [], channels: [] });
    }
  };
  useEffect(() => {
    void reload();
  }, [tab]);

  // D-117: left out automatically (by title or after a short look); the operator's own skips and
  // what was taken off for good (D-122) are not listed.
  const byOperator = (reason: string) => reason === 'operator' || reason === 'excluded';
  const filtered = attempts.filter((item) => item.status === 'skipped' && !byOperator(item.reason));
  const of = (status: InboxItem['status']) => (inbox?.items ?? []).filter((item) => item.status === status);
  const skipped = of('skipped').filter((item) => !byOperator(item.reason));
  const noSong = of('no_song');
  const ready = of('ready');
  const tabs: Array<{ id: InboxTab; label: string; count: number }> = [
    { id: 'song', label: tx('① 곡 확인', '① Song'), count: noSong.length },
    { id: 'ready', label: tx('② 곡 찾은 영상', '② Song found'), count: ready.length },
    { id: 'filtered', label: tx('③ 자동으로 거른 영상', '③ Left out'), count: filtered.length + skipped.length },
    { id: 'channels', label: tx('등록한 채널', 'Channels'), count: inbox?.channels.length ?? 0 },
  ];

  return (
    <div className="flex flex-col gap-4" data-testid="dance-inbox">
      <SectionHeader
        title={tx('채널·링크로 모은 영상', 'From channels and links')}
        description={tx(
          '등록한 채널이나 링크에서 가져온 영상의 노래를 찾습니다. 노래를 찾은 영상은 댄스모션검수의 "자동 스캔"이 차례로 스캔합니다.',
          'Finds the song of videos from registered channels and links. Those with their song found are scanned one after another by "Automatic scan" in Dance motion review.',
        )}
      />
      <PasteBar onChanged={reload} />
      <div role="tablist" aria-label={tx('모은 영상', 'Collected videos')} className="flex flex-wrap items-center gap-2" data-testid="dance-tabs">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`dance-tab-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls="dance-tab-panel"
            onClick={() => setTab(item.id)}
            className={cn('gk-focusable flex min-h-11 items-center gap-2 rounded-skin-pill border px-3 text-sm font-semibold', tab === item.id ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-fg hover:bg-surface-alt')}
            data-testid={`dance-tab-${item.id}`}
          >
            {item.label}
            <span className={tab === item.id ? '' : 'text-muted'} data-testid={`dance-tab-${item.id}-count`}>{item.count}</span>
          </button>
        ))}
      </div>
      <div id="dance-tab-panel" role="tabpanel" aria-labelledby={`dance-tab-${tab}`} className="flex flex-col gap-4" data-tab={tab}>
        {tab === 'song' ? <SongStep items={noSong} onChanged={reload} /> : null}
        {tab === 'ready' ? <ReadyStep items={ready} onChanged={reload} /> : null}
        {tab === 'filtered' ? <AttemptStep attempts={filtered} inbox={skipped} onChanged={reload} /> : null}
        {tab === 'channels' ? <ChannelList channels={inbox?.channels ?? null} onChanged={reload} /> : null}
      </div>
    </div>
  );
}
