'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { readSections, sectionOffset } from '@gk/dance-coach';
import {
  createPlayerController,
  followStep,
  initialFollowState,
  isVideoRefused,
  steadyAgain,
  stopFollowing,
  type FollowerStatus,
  type PlayerController,
  type PlayerStatus,
} from '@gk/youtube-player';
import { Button, Notice } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { reportPlayback } from '@/lib/playback-report';
import { pairOf, useDanceVideo } from '@/state/dance-video';
import { usePlayer } from '@/state/player';

/** How often the choreography video is compared with the karaoke video. */
const FOLLOW_MS = 200;

const followerStatus = (status: PlayerStatus): FollowerStatus => {
  switch (status) {
    case 'playing':
    case 'paused':
    case 'buffering':
    case 'ended':
    case 'cued':
      return status;
    default:
      return 'other';
  }
};

/**
 * M12 choreography video (D-095): the song's dance practice video in a second, unmodified YouTube
 * player beside the karaoke video. It is never started by the app: the visitor presses its own
 * play button, and from then on it follows the karaoke video (play, pause, jumps, speed). It
 * starts muted so that the karaoke sound is heard; its own controls stay, sound included.
 */
export function DanceVideo({
  karaokeVideoId,
  danceVideoId,
  startSec,
  sections: received,
}: {
  karaokeVideoId: string;
  danceVideoId: string;
  /** D-138: the start the operator set for this pair; the visitor's own shift is added to it. */
  startSec: number;
  /** D-147: another version of the song: shifts on top of startSec for its parts. */
  sections?: unknown;
}) {
  const t = useT();
  const locale = useLocale();
  const host = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<PlayerController | null>(null);
  const followRef = useRef(initialFollowState());
  const [following, setFollowing] = useState(false);
  const [unsteady, setUnsteady] = useState(false);
  const offset = useDanceVideo((state) => state.offsets[pairOf(karaokeVideoId, danceVideoId)] ?? 0);
  const offsetRef = useRef(offset);
  offsetRef.current = startSec + offset;
  const sections = useMemo(() => readSections(received), [received]);
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;
  const sectionRef = useRef(0);

  // One player for the panel's life; its video changes with the song.
  useEffect(() => {
    const container = host.current;
    if (!container) return;
    const controller = createPlayerController({
      container,
      locale,
      muted: true,
      autoplay: false,
      onError: (error, videoId) => {
        if (!videoId || !isVideoRefused(error.code)) return;
        reportPlayback(videoId, 'blocked', locale, error.code);
        useDanceVideo.getState().refused(videoId);
      },
    });
    controllerRef.current = controller;
    return () => {
      controllerRef.current = null;
      controller.destroy();
    };
  }, [locale]);

  useEffect(() => {
    followRef.current = initialFollowState();
    setFollowing(false);
    setUnsteady(false);
    controllerRef.current?.load(danceVideoId);
  }, [danceVideoId, karaokeVideoId]);

  // A new shift chosen by the visitor is applied at once.
  useEffect(() => {
    followRef.current = steadyAgain(followRef.current);
    setUnsteady(false);
  }, [offset, startSec]);

  useEffect(() => {
    const timer = setInterval(() => {
      const follower = controllerRef.current;
      const { controller: main, state: mainState } = usePlayer.getState();
      if (!follower || !main) return;
      const status = follower.getState().status;
      if (status === 'error' || status === 'idle') return;
      // Hidden (another tab on a phone): a player nobody sees must not play. It waits for the
      // visitor to press play again.
      const box = host.current;
      if (box && box.getClientRects().length === 0) {
        if (status === 'playing' || status === 'buffering') follower.pause();
        if (followRef.current.following) {
          followRef.current = stopFollowing(followRef.current);
          setFollowing(false);
        }
        return;
      }
      const songSec = main.getCurrentTime();
      // A new section of the song: the video is put where that section is, at once.
      const section = sectionOffset(sectionsRef.current, songSec);
      if (section !== sectionRef.current) {
        sectionRef.current = section;
        followRef.current = steadyAgain(followRef.current);
      }
      const step = followStep(followRef.current, {
        now: performance.now(),
        main: {
          playing: mainState.status === 'playing' || mainState.status === 'buffering',
          buffering: mainState.status === 'buffering',
          timeSec: songSec,
          rate: main.getPlaybackRate(),
        },
        follower: {
          status: followerStatus(status),
          timeSec: follower.getCurrentTime(),
          durationSec: follower.getDuration(),
          rate: follower.getPlaybackRate(),
          rates: follower.getAvailablePlaybackRates(),
        },
        offsetSec: offsetRef.current + section,
      });
      followRef.current = step.state;
      for (const action of step.actions) {
        if (action.type === 'play') follower.play();
        else if (action.type === 'pause') follower.pause();
        else if (action.type === 'seek') follower.seekTo(action.toSec);
        else follower.setPlaybackRate(action.rate);
      }
      setFollowing(step.state.following);
      setUnsteady(step.state.unsteady);
    }, FOLLOW_MS);
    return () => clearInterval(timer);
  }, []);

  const { shift, resetShift } = useDanceVideo.getState();
  const shiftLabel =
    offset === 0
      ? t('dance.video.shift.none')
      : t('dance.video.shift.value', { seconds: (offset > 0 ? '+' : '') + offset.toFixed(1) });

  return (
    <div
      className="flex flex-col"
      data-testid="dance-video"
      data-video-id={danceVideoId}
      data-following={following}
      data-offset={offset}
      data-start={startSec}
    >
      {/* The official player, uncovered, with its own controls (YouTube API terms). */}
      <div className="gk-dance-video" ref={host} />
      {unsteady ? (
        <Notice tone="info" quiet className="mx-3 mt-2" testId="dance-video-unsteady">
          {t('dance.video.unsteady')}
        </Notice>
      ) : null}
      <div
        className="flex flex-wrap items-center gap-1.5 px-3 pt-2"
        role="group"
        aria-label={t('dance.video.shift')}
        data-testid="dance-video-shift"
      >
        <span className="me-1 text-sm font-medium text-muted">{t('dance.video.shift')}</span>
        <Button
          size="sm"
          variant="secondary"
          data-testid="dance-video-earlier-1"
          aria-label={t('dance.video.earlier', { seconds: 1 })}
          onClick={() => shift(-1)}
        >
          −1s
        </Button>
        <Button
          size="sm"
          variant="secondary"
          data-testid="dance-video-earlier"
          aria-label={t('dance.video.earlier', { seconds: 0.1 })}
          onClick={() => shift(-0.1)}
        >
          −0.1s
        </Button>
        <Button
          size="sm"
          variant="secondary"
          data-testid="dance-video-later"
          aria-label={t('dance.video.later', { seconds: 0.1 })}
          onClick={() => shift(0.1)}
        >
          +0.1s
        </Button>
        <Button
          size="sm"
          variant="secondary"
          data-testid="dance-video-later-1"
          aria-label={t('dance.video.later', { seconds: 1 })}
          onClick={() => shift(1)}
        >
          +1s
        </Button>
        <span className="text-sm tabular-nums" data-testid="dance-video-shift-value">
          {shiftLabel}
        </span>
        {offset !== 0 ? (
          <Button size="sm" variant="ghost" data-testid="dance-video-shift-reset" onClick={resetShift}>
            {t('dance.video.shift.reset')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
