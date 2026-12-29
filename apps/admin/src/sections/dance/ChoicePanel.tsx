'use client';

import { useEffect, useState, type ReactNode } from 'react';
import type { FindLook, ScanChecks } from '@gk/dance-coach';
import { Badge, Button } from '@gk/ui';
import { minutes, type DanceFind, type FindSong } from '@gk/dance-board';
import { judge, judgeSoFar, type JudgeLevel, type Judged } from '@/lib/learn/judge';
import { useTx } from '@/lib/tx';
import { ChecksTable } from './ChecksTable';
import { CoverText } from './VideoTime';

/** What is done with the video on screen now; `hears`: which of the two videos plays while they are timed. */
export interface Choice {
  songVideoId: string;
  danceVideoId: string;
  /** D-225: `next`: passed over, another video of the same song is taken; `karaoke`: the same for its karaoke video. */
  step: 'look' | 'time' | 'scan' | 'next' | 'karaoke';
  /** D-225: a finished dance is only heard again: it is not passed over here. */
  fixed?: boolean | undefined;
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

/** D-225: the karaoke video is none: another one of the same song takes its place. */
export function OtherKaraokeButton({ onOther, next = false }: { onOther: () => void; /** The play test: nothing takes its place, the next one is tested. */ next?: boolean }) {
  const tx = useTx();
  return (
    <Button className="w-full" variant="secondary" onClick={onOther} data-testid="choice-not-karaoke">
      {next ? tx('노래방 영상 아님, 다음 영상', 'No karaoke video, next') : tx('노래방 영상 아님, 바꾸기', 'Not this karaoke video, another')}
    </Button>
  );
}

/** What was looked for and is not there: a link from the operator, or the song waits (D-225). */
export interface Offer {
  kind: 'dance' | 'mv' | 'karaoke';
  /** busy: no searches are left today. */
  state: 'none' | 'busy';
  /** Seconds until the next song. */
  left: number;
  said: string;
}
const WANTED: Record<Offer['kind'], [string, string]> = { dance: ['안무 영상을', 'dance video'], mv: ['뮤직비디오를', 'music video'], karaoke: ['노래방 영상을', 'karaoke video'] };
export function OfferBox({ offer, onType, onGive, onSkip }: { offer: Offer; onType: () => void; onGive: (link: string) => void; onSkip: () => void }) {
  const tx = useTx();
  const [link, setLink] = useState('');
  const [ko, en] = WANTED[offer.kind];
  return (
    <form
      className="flex flex-col gap-2 rounded-skin-sm border border-warning p-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (link.trim()) onGive(link.trim());
      }}
      data-testid="choice-offer"
      data-state={offer.state}
    >
      <p className="font-semibold">
        {offer.state === 'busy'
          ? tx(`오늘 검색 횟수를 다 써서 이 곡의 다른 ${ko} 지금은 찾을 수 없습니다. 오후 5시가 지나면 이 곡부터 찾습니다.`, `Today's searches are used up. Another ${en} of this song is looked for first after 5 PM Korean time.`)
          : tx(`이 곡의 다른 ${ko} 찾지 못했습니다.`, `No other ${en} of this song was found.`)}
      </p>
      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted">{tx('아는 영상이 있으면 유튜브 링크를 넣어 주세요. 이 곡을 바로 이어서 합니다.', 'If you know one, paste its YouTube link: this song goes on at once.')}</span>
        <input
          value={link}
          onChange={(event) => {
            setLink(event.target.value);
            onType();
          }}
          className="gk-focusable min-h-11 min-w-0 rounded-skin-sm border border-line bg-canvas px-3 text-fg"
          data-testid="choice-offer-link"
        />
      </label>
      {offer.said ? <p className="text-warning" role="status" data-testid="choice-offer-said">{offer.said}</p> : null}
      <Button type="submit" variant="primary" disabled={!link.trim()} data-testid="choice-offer-give">{tx('이 영상으로 하기', 'Use this one')}</Button>
      <Button type="button" variant="ghost" onClick={onSkip} data-testid="choice-offer-skip">{tx(`이 곡은 나중에 (${offer.left}초)`, `This song later (by itself in ${offer.left} s)`)}</Button>
    </form>
  );
}

/**
 * D-190 — beside the player while the program chooses a video: what is checked, what was measured,
 * whether the video passes and why, and what became of the videos before it. The program goes on by
 * itself; the operator can pass a video over, let one pass, or take that back.
 */
export function ChoicePanel({ song, choice, before, clock, onNext, onPass, onBack, onOtherKaraoke, offer }: { song: FindSong; choice: Choice; /** Videos of the song seen in this run, the last one first. */ before: readonly string[]; /** Of the player, the same function every time. */ clock: () => { at: number; length: number }; onNext: () => void; onPass: (danceVideoId: string) => void; onBack: (danceVideoId: string) => void; onOtherKaraoke: () => void; /** D-225: in place of the buttons, when nothing else was found. */ offer?: ReactNode }) {
  const tx = useTx();
  const find = song.finds.find((one) => one.danceVideoId === choice.danceVideoId);
  if (!find) return null;
  const { seen } = choice;
  const looking = choice.step === 'look';
  const changing = choice.step === 'next' || choice.step === 'karaoke';
  const now: Judged | null = !looking ? judge(find) : seen && seen.checks.pictures >= EARLY ? judgeSoFar(find, seen.look, seen.checks) : null;
  const doing = choice.step === 'next'
    ? tx('넘겼습니다. 같은 곡의 다음 영상을 찾는 중', 'Passed over. Looking for the next video of the same song')
    : choice.step === 'karaoke'
      ? tx('노래방 영상을 뺐습니다. 같은 곡의 다른 노래방 영상을 찾는 중', 'Karaoke video taken out. Looking for another one of the same song')
      : looking
    ? tx(`1인 안무인지 보는 중${seen ? ` (${Math.round(seen.share * 100)}%)` : ''}`, `Looking for one dancer${seen ? ` (${Math.round(seen.share * 100)}%)` : ''}`)
    : choice.hears === 'song'
      ? tx('노래와 시간이 맞는지 듣는 중 (지금은 노래방 영상)', 'Timing it with the song (the karaoke video plays now)')
      : tx('노래와 시간이 맞는지 듣는 중', 'Timing it with the song');
  const earlier = before.flatMap((id) => (id === find.danceVideoId && choice.step !== 'next' ? [] : (song.finds.find((one) => one.danceVideoId === id) ?? [])));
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
        {offer ? null : <p className="font-semibold text-primary" role={changing ? 'status' : undefined} data-testid="choice-doing">{doing}</p>}
        {changing ? null : <PlayTime clock={clock} />}
      </div>
      {offer}
      {changing ? null : <div className="flex flex-wrap items-center gap-2" data-testid="choice-verdict">
        {now ? <Badge tone={LEVELS[now.level].tone}>{looking ? tx(`지금까지 ${LEVELS[now.level].text[0]}`, `So far: ${LEVELS[now.level].text[1]}`) : tx(...LEVELS[now.level].text)}</Badge> : <Badge tone="neutral">{tx('판정 전', 'No verdict yet')}</Badge>}
        <span className="min-w-0 flex-1">{now ? tx(...now.why) : tx('화면을 읽는 대로 판정합니다', 'Told as soon as enough was read')}</span>
      </div>}
      {changing ? null : <div className="flex flex-col gap-2">
        {choice.fixed ? null : <NextVideoButton onNext={onNext} />}
        {looking ? null : <OtherKaraokeButton onOther={onOtherKaraoke} />}
        {looking && find.kind === 'dance' ? (
          <Button className="w-full" variant="secondary" onClick={() => onPass(find.danceVideoId)} data-testid="choice-pass">
            {tx('1인 안무 맞음, 합격', 'One person: let it pass')}
          </Button>
        ) : null}
        <p className="text-xs text-muted">{tx('누르지 않아도 저절로 판정하고 이어집니다.', 'It goes on by itself without a press.')}</p>
      </div>}
      {find.kind === 'dance' && !changing ? <ChecksTable checks={looking ? seen?.checks : find.checks} live figures reading={looking} testId="choice-checks" /> : null}
      {earlier.length > 0 ? (
        <section aria-label={tx('앞에서 본 영상', 'Videos before')}>
          <h4 className="font-bold">{tx(`앞에서 본 영상 ${earlier.length}개`, `${earlier.length} videos before`)}</h4>
          <ul>{earlier.map(row)}</ul>
        </section>
      ) : null}
    </aside>
  );
}
