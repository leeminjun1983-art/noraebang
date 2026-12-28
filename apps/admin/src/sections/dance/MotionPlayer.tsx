'use client';

import { useEffect, useRef, useState } from 'react';
import { learnedPose, mirrorPose, sectionOffset, type LearnedDance, type LimbName, type ReviewReason, type ReviewStretch, type TimeSection } from '@gk/dance-coach';
import { createPlayerController, followStep, initialFollowState, isVideoRefused, steadyAgain, type FollowerStatus, type PlayerController, type PlayerStatus } from '@gk/youtube-player';
import { Button, cn } from '@gk/ui';
import { drawPose } from '@/lib/learn/draw';
import type { DanceProblem, Fix, FoundProblem } from '@/lib/learn/problems';
import { troubleWatch, type Trouble } from '@/lib/learn/trouble';
import { useAdminLang, useTx } from '@/lib/tx';
import { CharacterView } from './CharacterView';
import { TroubleNotice } from './PlayerTrouble';
import { ProblemPanel } from './ProblemPanel';
import { clock } from './QualityPanel';

const DRAW_MS = 50;
const LIMBS: Record<LimbName, [string, string]> = { armL: ['왼팔', 'left arm'], armR: ['오른팔', 'right arm'], legL: ['왼다리', 'left leg'], legR: ['오른다리', 'right leg'] };
const REASONS: Record<ReviewReason, [string, string]> = {
  unseen: ['사람이 안 보임', 'dancer not seen'],
  unsure: ['잘 안 보임', 'seen unsurely'],
  shaky: ['동작이 떨림', 'shaking'],
  differs: ['다른 영상과 다름', 'another video differs'],
  off: ['본 것과 동작이 다름', 'moves not where they were seen'],
};

const FOLLOW_MS = 200;
const followerStatus = (status: PlayerStatus): FollowerStatus => (status === 'playing' || status === 'paused' || status === 'buffering' || status === 'ended' || status === 'cued' ? status : 'other');
const moving = (status: PlayerStatus | undefined): boolean => status === 'playing' || status === 'buffering';

/**
 * D-139, D-157 — four panels at the same moment of the dance: the karaoke video (heard), the dance
 * video (silent beside it), the moves read from it as a stick figure, and the character as visitors
 * see it, each with what is wrong in it. Two official players, uncovered. The dance follows the
 * karaoke video at its start; without one that plays, it goes by itself. A mirrored video was turned
 * back when it was read: the figure is mirrored again to look like the video, the character is not.
 */
export function MotionPlayer({ songVideoId, danceVideoId, offsetSec, sections, dance, mirrored, stretches, found, tries, shown, locked, hear = false, onRefused, onFix }: {
  /** '' when its song is not known. */
  songVideoId: string;
  danceVideoId: string;
  offsetSec: number;
  sections: readonly TimeSection[];
  dance: LearnedDance | null;
  mirrored: boolean;
  stretches: readonly ReviewStretch[];
  found: readonly FoundProblem[];
  tries: (problem: DanceProblem) => number;
  /** Visitors have it. */
  shown: boolean;
  locked: boolean;
  /** D-167: whether the two run together is to be heard: both sound until one is switched off. */
  hear?: boolean;
  /** A video that does not play inside this site. */
  onRefused: (which: 'song' | 'dance', code: string) => void;
  /** `at`: the second of the dance video on screen. Left out: a finished dance is only watched (D-171), and starts by itself. */
  onFix?: (problem: DanceProblem, fix: Fix, link: string, at: number) => void;
}) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const watch = onFix === undefined;
  const songBox = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLCanvasElement>(null);
  const song = useRef<PlayerController | null>(null);
  const player = useRef<PlayerController | null>(null);
  const follow = useRef(initialFollowState());
  const live = useRef({ dance, mirrored, offsetSec, sections, onRefused });
  live.current = { dance, mirrored, offsetSec, sections, onRefused };
  const [now, setNow] = useState<{ playing: boolean; at: number; songTrouble: Trouble | null; trouble: Trouble | null }>({ playing: false, at: 0, songTrouble: null, trouble: null });
  const [both, setBoth] = useState(hear);
  /** The karaoke video, unless there is none or it is refused: then the dance goes by itself. */
  const lead = () => (song.current && song.current.getState().status !== 'error' ? song.current : null);

  useEffect(() => {
    if (!box.current) return;
    const make = (which: 'song' | 'dance', container: HTMLElement) =>
      createPlayerController({
        container,
        locale: lang,
        muted: which === 'dance' && songVideoId !== '',
        autoplay: watch,
        onError: (error, videoId) => {
          if (videoId && isVideoRefused(error.code)) live.current.onRefused(which, error.code);
        },
      });
    const own = make('dance', box.current);
    const first = songVideoId && songBox.current ? make('song', songBox.current) : null;
    player.current = own;
    song.current = first;
    follow.current = initialFollowState();
    own.load(danceVideoId);
    first?.load(songVideoId);
    return () => {
      player.current = null;
      song.current = null;
      own.destroy();
      first?.destroy();
    };
  }, [lang, songVideoId, danceVideoId, watch]);
  useEffect(() => {
    if (hear && songVideoId !== '') player.current?.setSound?.(both);
  }, [hear, both, lang, songVideoId, danceVideoId]);
  useEffect(() => {
    follow.current = steadyAgain(follow.current);
  }, [offsetSec]);
  const readPose = () => (live.current.dance ? learnedPose(live.current.dance, player.current?.getCurrentTime() ?? 0) : null);
  const poseNow = () => {
    const pose = readPose();
    return pose && live.current.mirrored ? mirrorPose(pose) : pose;
  };
  useEffect(() => {
    const watch = troubleWatch();
    const watchSong = troubleWatch();
    const timer = setInterval(() => {
      const controller = player.current;
      if (!controller) return;
      drawPose(figure.current, poseNow());
      const main = lead();
      const mainPlays = moving(main?.getState().status);
      const playing = main ? mainPlays : moving(controller.getState().status);
      const at = Math.floor(controller.getCurrentTime());
      const seen = watch(controller.getState(), performance.now());
      // While the karaoke video has not started the dance waits for it: that is no trouble of its own.
      const trouble = main && !mainPlays && (seen === 'blocked' || seen === 'slow') ? null : seen;
      const songTrouble = song.current ? watchSong(song.current.getState(), performance.now()) : null;
      setNow((before) => (before.playing === playing && before.at === at && before.trouble === trouble && before.songTrouble === songTrouble ? before : { playing, at, trouble, songTrouble }));
    }, DRAW_MS);
    let section = 0;
    const following = setInterval(() => {
      const other = player.current;
      const main = lead();
      const status = other?.getState().status;
      if (!other || !main || !status || status === 'error' || status === 'idle') return;
      const songSec = main.getCurrentTime();
      const shift = sectionOffset(live.current.sections, songSec);
      if (shift !== section) {
        section = shift;
        follow.current = steadyAgain(follow.current);
      }
      const mainStatus = main.getState().status;
      const step = followStep(follow.current, {
        now: performance.now(),
        main: { playing: moving(mainStatus), buffering: mainStatus === 'buffering', timeSec: songSec, rate: main.getPlaybackRate() },
        follower: { status: followerStatus(status), timeSec: other.getCurrentTime(), durationSec: other.getDuration(), rate: other.getPlaybackRate(), rates: other.getAvailablePlaybackRates() },
        offsetSec: live.current.offsetSec + shift,
      });
      follow.current = step.state;
      for (const action of step.actions) {
        if (action.type === 'play') other.play();
        else if (action.type === 'pause') other.pause();
        else if (action.type === 'seek') other.seekTo(action.toSec);
        else other.setPlaybackRate(action.rate);
      }
    }, FOLLOW_MS);
    return () => {
      clearInterval(timer);
      clearInterval(following);
    };
  }, []);

  /** On the press itself: before the player is ready it cannot be switched on. */
  const sound = () => {
    if (hear && songVideoId !== '') player.current?.setSound?.(both);
  };
  const toggle = () => {
    sound();
    for (const controller of [lead(), player.current]) {
      if (now.playing) controller?.pause();
      else controller?.play();
    }
  };
  const playFrom = (seconds: number) => {
    sound();
    const main = lead();
    // The part of the song this moment of the dance belongs to.
    const guess = seconds - offsetSec;
    main?.seekTo(Math.max(0, guess - sectionOffset(sections, guess)));
    player.current?.seekTo(Math.max(0, seconds));
    main?.play();
    player.current?.play();
  };
  const doubtful = stretches.filter((stretch) => stretch.reasons.length > 0);
  const why = (stretch: ReviewStretch) => {
    const limbs = stretch.limbs.map((limb) => tx(...LIMBS[limb])).join('·');
    return `${stretch.reasons.map((reason) => tx(...REASONS[reason])).join(', ')}${limbs ? ` (${limbs})` : ''}`;
  };
  const panel = { found, tries, shown, onFix: onFix ? (problem: DanceProblem, fix: Fix, link: string) => onFix(problem, fix, link, player.current?.getCurrentTime() ?? 0) : undefined };
  const video = 'h-[200px] w-full overflow-hidden rounded-skin-sm bg-black';
  const picture = cn(watch ? 'h-[200px]' : 'h-[clamp(5.75rem,calc(100vh-44.5rem),15rem)]', 'w-full overflow-hidden rounded-skin-sm border border-line bg-surface object-contain');
  const unread = dance ? undefined : watch ? tx('불러오는 중…', 'Loading…') : tx('스캔 전', 'Not scanned');
  return (
    <div className="flex flex-col gap-2" data-testid="motion-player" data-dance={danceVideoId} data-song={songVideoId} data-playing={now.playing}>
      <div className="flex items-center gap-2">
        <Button variant="secondary" onClick={toggle} data-testid="motion-play">
          {now.playing ? tx('❚❚ 멈춤', '❚❚ Pause') : tx('▶ 네 화면 같이 재생', '▶ Play all four')}
        </Button>
        {hear && songVideoId ? (
          <Button variant="secondary" aria-pressed={both} onClick={() => setBoth(!both)} data-testid="motion-both">
            {both ? tx('♪ 둘 다 듣는 중', '♪ Hearing both') : tx('♪ 둘 다 소리 듣기', '♪ Hear both')}
          </Button>
        ) : null}
        {/* Five seconds each: the coloured ones are to be looked at. */}
        {watch ? null : <div className="flex h-11 min-w-0 flex-1 gap-px" role="group" aria-label={tx('구간별 상태 (누르면 그곳부터 재생)', 'Stretches (press to play from there)')} data-testid="motion-timeline" data-count={stretches.length} data-doubtful={doubtful.length}>
          {stretches.map((stretch) => (
            <button
              key={stretch.fromSec}
              type="button"
              onClick={() => playFrom(stretch.fromSec)}
              title={`${clock(stretch.fromSec)} ${stretch.reasons.length ? why(stretch) : tx('정상', 'fine')}`}
              aria-label={`${clock(stretch.fromSec)} ${stretch.reasons.length ? why(stretch) : tx('정상', 'fine')}`}
              className={cn('gk-focusable min-w-0 flex-1 border-b-4', stretch.reasons.length ? 'bg-warning' : 'bg-success', now.at >= stretch.fromSec && now.at < stretch.toSec ? 'border-fg' : 'border-transparent')}
              data-testid="motion-stretch"
              data-reasons={stretch.reasons.join(' ')}
            />
          ))}
        </div>}
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <ProblemPanel id="song" {...panel} locked={locked || songVideoId === ''} note={songVideoId ? undefined : tx('노래 연결 필요', 'Song needed')} bottom={now.songTrouble ? (
          <TroubleNotice
            trouble={now.songTrouble}
            name={tx('노래방 영상', 'The karaoke video')}
            onRetry={() => {
              song.current?.retry();
              song.current?.play();
              player.current?.play();
            }}
            testId="motion-song-trouble"
          />
        ) : undefined}>
          {songVideoId ? <div ref={songBox} className={video} data-testid="motion-song" /> : <p className={cn(video, 'grid place-items-center bg-surface-alt p-3 text-center text-sm text-muted')}>{tx('어느 노래의 춤인지 아직 모릅니다. 위에서 노래방 영상 링크를 넣어 주세요.', 'Its song is not known yet: enter its link above.')}</p>}
        </ProblemPanel>
        <ProblemPanel id="dance" {...panel} locked={locked} bottom={now.trouble ? (
          <TroubleNotice
            trouble={now.trouble}
            name={tx('안무 영상', 'The dance video')}
            onRetry={() => {
              player.current?.retry();
              player.current?.play();
            }}
            testId="motion-trouble"
          />
        ) : undefined}>
          <div ref={box} className={video} data-testid="motion-video" />
        </ProblemPanel>
        <ProblemPanel id="motion" {...panel} locked={locked || !dance} note={unread} look={dance && doubtful.length > 0 ? tx(`볼 곳 ${doubtful.length}군데 ${clock(doubtful[0]!.fromSec)}`, `${doubtful.length} to look at ${clock(doubtful[0]!.fromSec)}`) : undefined}>
          <canvas ref={figure} width={480} height={270} className={cn(picture, 'text-accent')} data-testid="motion-figure" aria-label={tx('읽은 동작을 추는 막대 사람', 'Stick figure dancing the moves read')} role="img" />
        </ProblemPanel>
        <ProblemPanel id="character" {...panel} locked={locked || !dance} note={unread ?? (mirrored ? tx('좌우 반대 영상이라 바로잡음', 'Mirrored video, turned back') : undefined)}>
          <CharacterView pose={readPose} label={tx('손님이 보는 캐릭터', 'The character visitors see')} className={cn(picture, 'text-fg')} />
        </ProblemPanel>
      </div>
      {dance && !watch ? (
        doubtful.length === 0 ? (
          <p className="text-sm text-success" data-testid="motion-clean">{tx('의심되는 구간이 없습니다. 그래도 한 번 재생해 보고 동작이 맞는지 봐 주세요.', 'No doubtful stretch. Play it once all the same, to see that the moves are right.')}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-1 text-sm" data-testid="motion-doubts">
            <span className="font-bold">{tx(`볼 곳 ${doubtful.length}군데`, `${doubtful.length} to look at`)}</span>
            {doubtful.slice(0, 8).map((stretch) => (
              <Button key={stretch.fromSec} size="sm" variant="ghost" onClick={() => playFrom(stretch.fromSec)}>
                {clock(stretch.fromSec)} {why(stretch)}
              </Button>
            ))}
            {doubtful.length > 8 ? <span className="text-muted">{tx(`외 ${doubtful.length - 8}군데는 위 막대의 노란 칸`, `and ${doubtful.length - 8} more above`)}</span> : null}
          </div>
        )
      ) : null}
    </div>
  );
}
