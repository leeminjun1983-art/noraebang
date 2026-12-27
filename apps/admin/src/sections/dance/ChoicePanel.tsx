'use client';

import { useEffect, useState } from 'react';
import type { FindLook, ScanChecks } from '@gk/dance-coach';
import { Badge, Button } from '@gk/ui';
import { minutes, type DanceFind, type FindSong } from '@/lib/learn/finds';
import { judge, judgeSoFar, type JudgeLevel, type Judged } from '@/lib/learn/judge';
import { useTx } from '@/lib/tx';
import { ChecksTable } from './ChecksTable';
import { CoverText } from './VideoTime';

/** What is done with the video on screen now; `hears`: which of the two videos plays while they are timed. */
export interface Choice {
  songVideoId: string;
  danceVideoId: string;
  step: 'look' | 'time' | 'scan';
  hears?: 'dance' | 'song' | undefined;
  /** The look as far as it has come. */
  seen?: { look: FindLook; checks: ScanChecks; share: number } | undefined;
}

const LEVELS: Record<JudgeLevel, { tone: 'success' | 'warning' | 'danger' | 'neutral'; text: [string, string] }> = {
  open: { tone: 'neutral', text: ['확인 전', 'Not yet'] },
  pass: { tone: 'success', text: ['합격', 'Pass'] },
  last: { tone: 'warning', text: ['예비', 'Spare'] },
  fail: { tone: 'danger', text: ['불합격', 'Fail'] },
  out: { tone: 'neutral', text: ['넘김', 'Passed over'] },
};
/** The verdict and what decided it, in one line. */
export function VerdictBadge({ judged }: { judged: Judged }) {
  const tx = useTx();
  return (
    <span className="flex items-center gap-2" data-testid="verdict" data-level={judged.level}>
      <Badge tone={LEVELS[judged.level].tone}>{tx(...LEVELS[judged.level].text)}</Badge>
      <span>{tx(...judged.why)}</span>
    </span>
  );
}
/** Pictures before the first word on a video: fewer say little. */
const EARLY = 4;

/** Where the video on screen is. */
function PlayTime({ clock }: { clock: () => { at: number; length: number } }) {
  const tx = useTx();
  const [now, setNow] = useState({ at: 0, length: 0 });
  useEffect(() => {
    const timer = setInterval(() => setNow(clock()), 500);
    return () => clearInterval(timer);
  }, [clock]);
  return (
    <p className="font-bold tabular-nums" data-testid="choice-time" data-at={now.at}>
      {tx('재생', 'At')} {minutes(now.at)} <span className="font-normal text-muted">/ {now.length > 0 ? minutes(now.length) : '-:--'}</span>
    </p>
  );
}

/** Passes over the video on screen, for the choice and for the scan. */
export function NextVideoButton({ onNext }: { onNext: () => void }) {
  const tx = useTx();
  return (
    <Button className="w-full" variant="primary" onClick={onNext} data-testid="choice-next">
      {tx('이 영상 아님, 다음 영상', 'Not this one, next')}
    </Button>
  );
}

/**
 * D-190 — beside the player while the program chooses a video: what is checked, what was measured,
 * whether the video passes and why, and what became of the videos before it. The program goes on by
 * itself; the operator can pass a video over, let one pass, or take that back.
 */
export function ChoicePanel({ song, choice, before, clock, onNext, onPass, onBack }: { song: FindSong; choice: Choice; /** Videos of the song seen in this run, the last one first. */ before: readonly string[]; /** Of the player, the same function every time. */ clock: () => { at: number; length: number }; onNext: () => void; onPass: (danceVideoId: string) => void; onBack: (danceVideoId: string) => void }) {
  const tx = useTx();
  const find = song.finds.find((one) => one.danceVideoId === choice.danceVideoId);
  if (!find) return null;
  const { seen } = choice;
  const looking = choice.step === 'look';
  const now: Judged | null = !looking ? judge(find) : seen && seen.checks.pictures >= EARLY ? judgeSoFar(find, seen.look, seen.checks) : null;
  const doing = looking
    ? tx(`1인 안무인지 보는 중${seen ? ` (${Math.round(seen.share * 100)}%)` : ''}`, `Looking for one dancer${seen ? ` (${Math.round(seen.share * 100)}%)` : ''}`)
    : choice.hears === 'song'
      ? tx('노래와 시간이 맞는지 듣는 중 (지금은 노래방 영상)', 'Timing it with the song (the karaoke video plays now)')
      : tx('노래와 시간이 맞는지 듣는 중', 'Timing it with the song');
  const earlier = before.flatMap((id) => (id === find.danceVideoId ? [] : (song.finds.find((one) => one.danceVideoId === id) ?? [])));
  const row = (one: DanceFind) => {
    const { level, why } = judge(one);
    return (
      <li key={one.danceVideoId} className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line py-1.5 first:border-t-0" data-testid="choice-before" data-video-id={one.danceVideoId} data-level={level}>
        <Badge tone={LEVELS[level].tone}>{tx(...LEVELS[level].text)}</Badge>
        <span className="min-w-0 flex-1 truncate" translate="no" title={one.title}>{one.title || one.danceVideoId}</span>
        <span className="w-full text-xs text-muted">{tx(...why)}</span>
        {level === 'out' ? (
          <Button size="sm" variant="ghost" onClick={() => onBack(one.danceVideoId)} data-testid="choice-back">{tx('되돌리기', 'Take back')}</Button>
        ) : one.kind === 'dance' && one.solo !== true && one.look !== null && one.sound !== 'none' && one.sound !== 'drift' && (level === 'fail' || level === 'last') ? (
          <Button size="sm" variant="ghost" onClick={() => onPass(one.danceVideoId)} data-testid="choice-pass-before">{tx('합격 주기', 'Let it pass')}</Button>
        ) : null}
      </li>
    );
  };
  return (
    <aside className="flex min-w-0 flex-col gap-3 rounded-skin-md border border-line bg-surface p-3 text-sm" aria-label={tx('영상 검사', 'Video check')} data-testid="choice-panel" data-step={choice.step} data-video-id={find.danceVideoId} data-level={now?.level ?? ''}>
      <div className="flex flex-col gap-1">
        <p className="line-clamp-2 font-bold" translate="no">{find.title || find.danceVideoId}</p>
        <p className="text-xs text-muted">{tx(`길이 ${minutes(find.durationSec)} · 노래방 ${minutes(song.durationSec)}`, `Length ${minutes(find.durationSec)} · karaoke ${minutes(song.durationSec)}`)}</p>
        {find.kind === 'dance' ? <CoverText songSec={song.durationSec} danceSec={find.durationSec} offsetSec={find.offsetSec} timed={find.sound === 'sure'} partial={find.partial} /> : null}
        <p className="font-semibold text-primary" data-testid="choice-doing">{doing}</p>
        <PlayTime clock={clock} />
      </div>
      <div className="flex flex-wrap items-center gap-2" data-testid="choice-verdict">
        {now ? <Badge tone={LEVELS[now.level].tone}>{looking ? tx(`지금까지 ${LEVELS[now.level].text[0]}`, `So far: ${LEVELS[now.level].text[1]}`) : tx(...LEVELS[now.level].text)}</Badge> : <Badge tone="neutral">{tx('판정 전', 'No verdict yet')}</Badge>}
        <span className="min-w-0 flex-1">{now ? tx(...now.why) : tx('화면을 읽는 대로 판정합니다', 'Told as soon as enough was read')}</span>
      </div>
      <div className="flex flex-col gap-2">
        <NextVideoButton onNext={onNext} />
        {looking && find.kind === 'dance' ? (
          <Button className="w-full" variant="secondary" onClick={() => onPass(find.danceVideoId)} data-testid="choice-pass">
            {tx('1인 안무 맞음, 합격', 'One person: let it pass')}
          </Button>
        ) : null}
        <p className="text-xs text-muted">{tx('누르지 않아도 저절로 판정하고 이어집니다.', 'It goes on by itself without a press.')}</p>
      </div>
      {find.kind === 'dance' ? <ChecksTable checks={looking ? seen?.checks : find.checks} live figures reading={looking} testId="choice-checks" /> : null}
      {earlier.length > 0 ? (
        <section aria-label={tx('앞에서 본 영상', 'Videos before')}>
          <h4 className="font-bold">{tx(`앞에서 본 영상 ${earlier.length}개`, `${earlier.length} videos before`)}</h4>
          <ul>{earlier.map(row)}</ul>
        </section>
      ) : null}
    </aside>
  );
}
