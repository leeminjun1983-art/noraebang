'use client';

import { useState } from 'react';
import { isAppError } from '@gk/shared-types';
import { Button, Notice } from '@gk/ui';
import { adminApi } from '@/lib/api';
import { hashTo } from '@/lib/focus';
import type { AgainSong, DoneSongs } from '@/lib/learn/songs';
import { useTx } from '@/lib/tx';

/** Notices shown at once; the others follow as these are answered. */
const SHOWN = 3;

/** D-158 — finished songs that came in once more with another karaoke video: put together with the finished one, or another song after all. */
export function AgainSongs({ data, disabled, onAnswered }: { data: DoneSongs; disabled?: boolean; onAnswered: (data: DoneSongs) => void }) {
  const tx = useTx();
  const [busy, setBusy] = useState(false);
  const [merged, setMerged] = useState<{ into: string; title: string } | null>(null);
  const [failed, setFailed] = useState('');
  const songOf = (key: string) => data.songs.find((song) => song.key === key);
  const answer = async (one: AgainSong, same: boolean) => {
    setBusy(true);
    setFailed('');
    setMerged(null);
    try {
      const { into, ...now } = await adminApi<DoneSongs & { into: string | null }>(`/dance/songs/again/${one.songVideoId}`, { method: 'POST', body: { same } });
      if (into) setMerged({ into, title: songOf(one.key)?.title ?? one.title });
      onAnswered(now);
    } catch (error) {
      setFailed(isAppError(error) ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {failed ? <Notice tone="danger">{tx(`하지 못했습니다. 잠시 뒤 다시 해 주세요. (${failed})`, `It did not work. Try again in a while. (${failed})`)}</Notice> : null}
      {merged ? (
        <Notice tone="success" testId="again-merged">
          {tx(`"${merged.title}"에 합쳤습니다. 옮긴 안무 영상이 있으면 이 곡에 시간을 다시 맞춰야 비교에 쓰입니다.`, `Put together with "${merged.title}". Dance videos that came along are to be timed against this song again.`)}{' '}
          <a href={hashTo('dance-videos', 'check', merged.into)} className="gk-focusable font-semibold underline">
            {tx('안무영상검수에서 보기', 'See it in "Dance video review"')}
          </a>
        </Notice>
      ) : null}
      {data.again.slice(0, SHOWN).map((one) => (
        <Notice
          key={one.songVideoId}
          tone="warning"
          testId="again-song"
          actionPlacement="end"
          title={tx('이미 완성된 노래가 또 들어왔습니다', 'A finished song came in once more')}
          action={
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={busy || disabled} onClick={() => void answer(one, true)} data-testid="again-merge">
                {tx('이 곡에 합치기', 'Same song: put together')}
              </Button>
              <Button variant="secondary" disabled={busy || disabled} onClick={() => void answer(one, false)} data-testid="again-apart">
                {tx('다른 노래임', 'Another song')}
              </Button>
            </div>
          }
        >
          {tx('새로 들어온 영상', 'New')}: <span translate="no">{one.title}{one.channelTitle ? ` (${one.channelTitle})` : ''}</span>
          <br />
          {tx('완성된 곡', 'Finished')}: <span translate="no">{[songOf(one.key)?.title, songOf(one.key)?.artist].filter(Boolean).join(' - ')}</span>
        </Notice>
      ))}
      {data.again.length > SHOWN ? <p className="text-sm text-muted">{tx(`같은 알림이 ${data.again.length - SHOWN}개 더 있습니다. 위의 것을 고르면 이어서 나옵니다.`, `${data.again.length - SHOWN} more follow once these are answered.`)}</p> : null}
    </>
  );
}
