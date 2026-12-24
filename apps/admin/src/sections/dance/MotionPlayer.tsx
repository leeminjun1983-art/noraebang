'use client';

import { useEffect, useRef, useState } from 'react';
import { learnedPose, mirrorPose, type LearnedDance, type LimbName, type ReviewReason, type ReviewStretch } from '@gk/dance-coach';
import { createPlayerController, type PlayerController } from '@gk/youtube-player';
import { Button, cn } from '@gk/ui';
import { drawPose } from '@/lib/learn/draw';
import { troubleWatch, type Trouble } from '@/lib/learn/trouble';
import { useAdminLang, useTx } from '@/lib/tx';
import { CharacterView } from './CharacterView';
import { TroubleNotice } from './PlayerTrouble';
import { clock } from './QualityPanel';

const DRAW_MS = 50;
const LIMBS: Record<LimbName, [string, string]> = { armL: ['왼팔', 'left arm'], armR: ['오른팔', 'right arm'], legL: ['왼다리', 'left leg'], legR: ['오른다리', 'right leg'] };
const REASONS: Record<ReviewReason, [string, string]> = {
  unseen: ['사람이 안 보임', 'dancer not seen'],
  unsure: ['잘 안 보임', 'seen unsurely'],
  shaky: ['동작이 떨림', 'shaking'],
  differs: ['다른 영상과 다름', 'another video differs'],
};

/**
 * D-139 — a dance video (official player, uncovered) and beside it the moves read from it as a
 * stick figure or the coach's character (D-154) at the same moment, with the stretches to look at along the video. A mirrored video
 * was turned back when it was read: here the figure is mirrored again, to look like the video.
 */
export function MotionPlayer({ danceVideoId, dance, mirrored, stretches }: { danceVideoId: string; dance: LearnedDance | null; mirrored: boolean; stretches: readonly ReviewStretch[] }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const box = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLCanvasElement>(null);
  const player = useRef<PlayerController | null>(null);
  const live = useRef({ dance, mirrored });
  live.current = { dance, mirrored };
  const [character, setCharacter] = useState(false);
  const [now, setNow] = useState<{ playing: boolean; at: number; trouble: Trouble | null }>({ playing: false, at: 0, trouble: null });

  useEffect(() => {
    if (!box.current) return;
    const controller = createPlayerController({ container: box.current, locale: lang, autoplay: false });
    player.current = controller;
    return () => {
      player.current = null;
      controller.destroy();
    };
  }, [lang]);
  useEffect(() => player.current?.load(danceVideoId), [danceVideoId, lang]);
  const poseNow = () => {
    const pose = live.current.dance ? learnedPose(live.current.dance, player.current?.getCurrentTime() ?? 0) : null;
    return pose && live.current.mirrored ? mirrorPose(pose) : pose;
  };
  useEffect(() => {
    const watch = troubleWatch();
    const timer = setInterval(() => {
      const controller = player.current;
      if (!controller) return;
      const time = controller.getCurrentTime();
      drawPose(figure.current, poseNow());
      const status = controller.getState().status;
      const playing = status === 'playing' || status === 'buffering';
      const at = Math.floor(time);
      const trouble = watch(controller.getState(), performance.now());
      setNow((before) => (before.playing === playing && before.at === at && before.trouble === trouble ? before : { playing, at, trouble }));
    }, DRAW_MS);
    return () => clearInterval(timer);
  }, []);

  const playFrom = (seconds: number) => {
    player.current?.seekTo(Math.max(0, seconds));
    player.current?.play();
  };
  const doubtful = stretches.filter((stretch) => stretch.reasons.length > 0);
  const why = (stretch: ReviewStretch) => {
    const limbs = stretch.limbs.map((limb) => tx(...LIMBS[limb])).join('·');
    return `${stretch.reasons.map((reason) => tx(...REASONS[reason])).join(', ')}${limbs ? ` (${limbs})` : ''}`;
  };
  return (
    <div className="flex flex-col gap-2" data-testid="motion-player" data-dance={danceVideoId} data-playing={now.playing}>
      <div className="grid gap-2 md:grid-cols-2">
        <figure className="flex min-w-0 flex-col gap-1">
          <figcaption className="flex min-h-11 items-center text-sm font-bold">{tx('안무 영상', 'Dance video')}</figcaption>
          <div ref={box} className="aspect-video min-h-[200px] w-full overflow-hidden rounded-skin-sm bg-black" data-testid="motion-video" />
        </figure>
        <figure className="flex min-w-0 flex-col gap-1">
          <figcaption className="flex min-h-11 flex-wrap items-center justify-between gap-2 text-sm font-bold">
            {tx('읽은 동작', 'Moves read')}
            <span className="flex gap-1" role="group" aria-label={tx('읽은 동작 보기', 'Show the moves as')}>
              {([
                [false, tx('막대 사람', 'Stick figure')],
                [true, tx('캐릭터로 보기', 'Character')],
              ] as const).map(([id, label]) => (
                <Button key={label} size="sm" variant={character === id ? 'primary' : 'secondary'} aria-pressed={character === id} onClick={() => setCharacter(id)} data-testid={id ? 'motion-as-character' : 'motion-as-figure'}>
                  {label}
                </Button>
              ))}
            </span>
          </figcaption>
          {character ? (
            <CharacterView pose={poseNow} label={tx('읽은 동작을 추는 캐릭터', 'Character dancing the moves read')} className="aspect-video min-h-[200px] w-full overflow-hidden rounded-skin-sm border border-line bg-surface text-fg" />
          ) : (
            <canvas ref={figure} width={480} height={270} className="aspect-video min-h-[200px] w-full rounded-skin-sm border border-line bg-surface text-accent" data-testid="motion-figure" aria-label={tx('읽은 동작을 추는 막대 사람', 'Stick figure dancing the moves read')} role="img" />
          )}
        </figure>
      </div>
      {now.trouble ? (
        <TroubleNotice
          trouble={now.trouble}
          name={tx('안무 영상', 'The dance video')}
          onRetry={() => {
            player.current?.retry();
            player.current?.play();
          }}
          testId="motion-trouble"
        />
      ) : null}
      <div className="flex items-center gap-2">
        <Button variant="secondary" onClick={() => (now.playing ? player.current?.pause() : player.current?.play())} data-testid="motion-play">
          {now.playing ? tx('❚❚ 멈춤', '❚❚ Pause') : tx('▶ 같이 재생', '▶ Play both')}
        </Button>
        {/* Five seconds each: the coloured ones are to be looked at. */}
        <div className="flex h-11 min-w-0 flex-1 gap-px" role="group" aria-label={tx('구간별 상태 (누르면 그곳부터 재생)', 'Stretches (press to play from there)')} data-testid="motion-timeline" data-count={stretches.length} data-doubtful={doubtful.length}>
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
        </div>
      </div>
      {dance ? (
        doubtful.length === 0 ? (
          <p className="text-sm text-success" data-testid="motion-clean">{tx('의심되는 구간이 없습니다. 그래도 한 번 재생해 보고 같은 춤인지 봐 주세요.', 'No doubtful stretch. Play it once all the same, to see that the dance is the same.')}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-1 text-sm" data-testid="motion-doubts">
            <span className="font-bold">{tx(`볼 곳 ${doubtful.length}군데`, `${doubtful.length} to look at`)}</span>
            {doubtful.slice(0, 8).map((stretch) => (
              <Button key={stretch.fromSec} size="sm" variant="ghost" onClick={() => playFrom(stretch.fromSec)}>
                {clock(stretch.fromSec)} {why(stretch)}
              </Button>
            ))}
            {doubtful.length > 8 ? <span className="text-muted">{tx(`외 ${doubtful.length - 8}군데는 위 노란 칸`, `and ${doubtful.length - 8} more above`)}</span> : null}
          </div>
        )
      ) : null}
    </div>
  );
}
