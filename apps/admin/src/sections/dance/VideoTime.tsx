'use client';

import { useEffect, useRef, useState } from 'react';
import { clockTenths, songCover } from '@/lib/learn/cover';
import { minutes } from '@/lib/learn/finds';
import { useTx } from '@/lib/tx';

const SEEK_AFTER_MS = 150;

/** D-190 — where a video is, how long it is, and a bar to go to another place of it. */
export function VideoTime({ name, at, length, disabled, onSeek, testId }: { name: string; at: number; /** 0: not known yet. */ length: number; disabled: boolean; onSeek: (seconds: number) => void; testId: string }) {
  const tx = useTx();
  /** Where the bar is held; the player is asked once it rests a moment. */
  const [held, setHeld] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const move = (seconds: number) => {
    setHeld(seconds);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      onSeek(seconds);
      // The player takes a moment to be there.
      timer.current = setTimeout(() => setHeld(null), 600);
    }, SEEK_AFTER_MS);
  };
  const now = Math.min(held ?? at, length || Number.POSITIVE_INFINITY);
  return (
    <div className="flex min-w-52 flex-1 items-center gap-2 text-sm">
      <span className="whitespace-nowrap font-bold tabular-nums" data-testid={`${testId}-time`} data-at={now} data-length={length}>
        {clockTenths(now)} <span className="font-normal text-muted">/ {length > 0 ? minutes(length) : '-:--'}</span>
      </span>
      <input type="range" min={0} max={length || 1} step={0.1} value={Math.min(now, length || 1)} disabled={disabled || length === 0} onChange={(event) => move(Number(event.target.value))} aria-label={tx(`${name} 재생 위치`, `Place in ${name}`)} aria-valuetext={clockTenths(now)} className="gk-focusable h-11 min-w-0 md:h-6 flex-1 accent-primary" data-testid={`${testId}-bar`} />
    </div>
  );
}

/** D-190 — whether a dance video has the whole song or a verse, as its length tells: said to be an estimate. */
export function CoverText({ songSec, danceSec, offsetSec, timed, partial }: { songSec: number | null; danceSec: number | null; offsetSec: number; /** Its start is known. */ timed: boolean; /** Its title says so. */ partial: boolean }) {
  const tx = useTx();
  const cover = songCover(songSec, danceSec, timed ? offsetSec : 0);
  if (!cover) return <p className="text-sm text-muted" data-testid="song-cover" data-cover="">{tx('길이를 몰라 1절인지 알 수 없습니다. 끝부분을 봐 주세요.', 'Its length is not known: look at its end.')}</p>;
  const until = `${minutes(cover.untilSec)} / ${minutes(songSec)}`;
  const text =
    cover.kind === 'whole'
      ? tx(`노래 끝까지 있음 (길이로 추정: 노래방 ${until}까지)`, `Has the whole song (by its length: to ${until})`)
      : cover.kind === 'verse'
        ? tx(`1절만 있는 영상으로 보임 (길이로 추정: 노래방 ${until}까지)`, `Seems to be the first verse only (by its length: to ${until})`)
        : tx(`노래보다 먼저 끝남 (길이로 추정: 노래방 ${until}까지)`, `Ends before the song (by its length: to ${until})`);
  return (
    <p className={cover.kind === 'whole' ? 'text-sm text-success' : 'text-sm font-semibold text-warning'} data-testid="song-cover" data-cover={cover.kind}>
      {text}
      {partial ? tx(' · 제목에 쇼츠·1절·다른 버전 표시가 있음', ' · its title says short, one verse or another version') : ''}
    </p>
  );
}
