'use client';

import { useEffect, useRef, useState } from 'react';
import { CHARACTERS, CharacterStage, createCanvas2dRenderer, type StageEnvironment } from '@gk/dance-characters';
import { learnedPose, solvePose, type LearnedDance } from '@gk/dance-coach';
import { createPlayerController, followStep, initialFollowState, steadyAgain, type FollowerStatus, type PlayerController, type PlayerStatus } from '@gk/youtube-player';
import { Button } from '@gk/ui';
import { drawPose } from '@/lib/learn/draw';
import { useAdminLang, useTx } from '@/lib/tx';
import { clock } from './QualityPanel';

const FOLLOW_MS = 200;
const DRAW_MS = 50;

const followerStatus = (status: PlayerStatus): FollowerStatus =>
  status === 'playing' || status === 'paused' || status === 'buffering' || status === 'ended' || status === 'cued' ? status : 'other';

/**
 * D-122 — the four views of one learned dance played together, to see at a glance whether it is
 * right: the noraebang video (heard), the dance video following it (D-095 follow, silent), the
 * learned moves as a stick figure and the coach's character, both at noraebang time + the start
 * shift (dance time = noraebang time + offsetSec). Both videos are the official players, uncovered.
 */
export function CheckView({ songVideoId, danceVideoId, offsetSec, dance }: { songVideoId: string | null; danceVideoId: string; offsetSec: number; dance: LearnedDance | null }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const songBox = useRef<HTMLDivElement>(null);
  const danceBox = useRef<HTMLDivElement>(null);
  const motion = useRef<HTMLCanvasElement>(null);
  const characterBox = useRef<HTMLDivElement>(null);
  const main = useRef<PlayerController | null>(null);
  const follower = useRef<PlayerController | null>(null);
  const follow = useRef(initialFollowState());
  const live = useRef({ dance, offsetSec, songVideoId });
  live.current = { dance, offsetSec, songVideoId };
  const [time, setTime] = useState({ now: 0, duration: 0, playing: false });

  // The two players live as long as the view; their videos change with the item.
  useEffect(() => {
    if (!songBox.current || !danceBox.current) return;
    const song = createPlayerController({ container: songBox.current, locale: lang, autoplay: false });
    const other = createPlayerController({ container: danceBox.current, locale: lang, muted: true, autoplay: false });
    main.current = song;
    follower.current = other;
    return () => {
      main.current = null;
      follower.current = null;
      song.destroy();
      other.destroy();
    };
  }, [lang]);

  useEffect(() => {
    follow.current = initialFollowState();
    // Without a linked noraebang video the dance video plays alone (the moves at its own time).
    if (songVideoId) main.current?.load(songVideoId);
    follower.current?.load(danceVideoId);
  }, [songVideoId, danceVideoId]);

  useEffect(() => {
    follow.current = steadyAgain(follow.current);
  }, [offsetSec]);

  // The dance video follows the noraebang video (play, pause, jumps) with the start shift.
  useEffect(() => {
    const timer = setInterval(() => {
      const lead = main.current;
      const other = follower.current;
      if (!lead || !other || !live.current.songVideoId) return;
      const status = other.getState().status;
      if (status === 'error' || status === 'idle') return;
      const leadStatus = lead.getState().status;
      const step = followStep(follow.current, {
        now: performance.now(),
        main: { playing: leadStatus === 'playing' || leadStatus === 'buffering', buffering: leadStatus === 'buffering', timeSec: lead.getCurrentTime(), rate: lead.getPlaybackRate() },
        follower: { status: followerStatus(status), timeSec: other.getCurrentTime(), durationSec: other.getDuration(), rate: other.getPlaybackRate(), rates: other.getAvailablePlaybackRates() },
        offsetSec: live.current.offsetSec,
      });
      follow.current = step.state;
      for (const action of step.actions) {
        if (action.type === 'play') other.play();
        else if (action.type === 'pause') other.pause();
        else if (action.type === 'seek') other.seekTo(action.toSec);
        else other.setPlaybackRate(action.rate);
      }
    }, FOLLOW_MS);
    return () => clearInterval(timer);
  }, []);

  // The character (2D: light enough beside two players), drawn from the same moves.
  const poseNow = () => {
    const { dance: moves, offsetSec: shift, songVideoId: song } = live.current;
    if (!moves) return null;
    const lead = song ? main.current : follower.current;
    const at = (lead?.getCurrentTime() ?? 0) + (song ? shift : 0);
    return learnedPose(moves, at, 'hard');
  };
  useEffect(() => {
    const element = characterBox.current;
    if (!element) return;
    let disposed = false;
    let stage: CharacterStage | null = null;
    let raf = 0;
    const env: StageEnvironment = {
      createCanvas() {
        element.querySelector('canvas')?.remove();
        const canvas = document.createElement('canvas');
        canvas.className = 'h-full w-full';
        canvas.setAttribute('aria-hidden', 'true');
        element.appendChild(canvas);
        return canvas;
      },
      supports3d: () => false,
      create3d: () => Promise.reject(new Error('2D only')),
      create2d: createCanvas2dRenderer,
    };
    const spec = CHARACTERS[0]!;
    void CharacterStage.create(env, { prefer3d: false, colors: { outlineColor: getComputedStyle(element).color } }).then((created) => {
      if (disposed) return created.dispose();
      stage = created;
      const box = element.getBoundingClientRect();
      created.resize(Math.max(1, box.width), Math.max(1, box.height), window.devicePixelRatio || 1);
      created.setCharacter(spec);
      let last = 0;
      const loop = (now: number) => {
        raf = requestAnimationFrame(loop);
        if (document.hidden || now - last < DRAW_MS) return;
        last = now;
        const pose = poseNow();
        if (pose) created.draw(solvePose(pose, spec.proportions), false);
      };
      raf = requestAnimationFrame(loop);
    });
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      stage?.dispose();
      element.querySelector('canvas')?.remove();
    };
  }, []);

  // The stick figure and the shared time bar.
  useEffect(() => {
    const timer = setInterval(() => {
      drawPose(motion.current, poseNow());
      const lead = live.current.songVideoId ? main.current : follower.current;
      if (!lead) return;
      const status = lead.getState().status;
      setTime({ now: lead.getCurrentTime(), duration: lead.getDuration(), playing: status === 'playing' || status === 'buffering' });
    }, DRAW_MS);
    return () => clearInterval(timer);
  }, []);

  const lead = () => (live.current.songVideoId ? main.current : follower.current);
  const playPause = () => {
    const player = lead();
    if (!player) return;
    if (time.playing) {
      player.pause();
      if (songVideoId) follower.current?.pause();
      return;
    }
    player.play();
    // The operator pressed play: the dance video starts too, and from then on follows.
    if (songVideoId) follower.current?.play();
  };

  const tiles = 'flex min-w-0 flex-col gap-1';
  const label = 'text-sm font-bold text-muted';
  return (
    <section className="flex flex-col gap-3" data-testid="check-view" data-song={songVideoId ?? ''} data-dance={danceVideoId} data-offset={offsetSec} aria-label={tx('네 화면으로 확인', 'Check with four views')}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className={tiles}>
          <span className={label}>{tx('노래방 영상', 'Noraebang video')}</span>
          {/* The official players, uncovered, at least 200×200 (YouTube API terms). */}
          <div className="aspect-video min-h-[200px] w-full overflow-hidden rounded-skin-sm bg-canvas" ref={songBox} data-testid="check-song-player" />
          {songVideoId ? null : <span className="text-sm text-muted">{tx('연결한 노래방 영상이 없습니다.', 'No noraebang video is linked.')}</span>}
        </div>
        <div className={tiles}>
          <span className={label}>{tx('안무 영상', 'Dance video')}</span>
          <div className="aspect-video min-h-[200px] w-full overflow-hidden rounded-skin-sm bg-canvas" ref={danceBox} data-testid="check-dance-player" />
        </div>
        <div className={tiles}>
          <span className={label}>{tx('모션', 'Motion')}</span>
          <canvas ref={motion} width={480} height={270} className="aspect-video w-full rounded-skin-sm border border-line bg-surface text-accent" data-testid="check-motion" aria-hidden="true" />
        </div>
        <div className={tiles}>
          <span className={label}>{tx('캐릭터', 'Character')}</span>
          <div ref={characterBox} className="aspect-video w-full overflow-hidden rounded-skin-sm border border-line bg-surface text-fg" data-testid="check-character" aria-hidden="true" />
        </div>
      </div>
      <div className="flex items-center gap-3 rounded-skin-md border border-line bg-surface p-2">
        <Button variant="primary" onClick={playPause} aria-pressed={time.playing} data-testid="check-play">
          {time.playing ? tx('일시정지', 'Pause') : tx('네 칸 함께 재생', 'Play all four')}
        </Button>
        <input
          type="range"
          min={0}
          max={Math.max(1, Math.round(time.duration))}
          step={1}
          value={Math.round(time.now)}
          onChange={(event) => lead()?.seekTo(Number(event.target.value))}
          className="min-w-0 flex-1 accent-[var(--gk-color-primary)]"
          aria-label={tx('재생 위치', 'Position')}
          data-testid="check-seek"
        />
        <span className="font-mono text-sm text-muted" data-testid="check-time">
          {clock(time.now)} / {clock(time.duration)}
        </span>
      </div>
    </section>
  );
}
