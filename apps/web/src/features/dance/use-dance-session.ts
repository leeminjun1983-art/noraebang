'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  PlaybackClock,
  STANCE,
  beatAt,
  choreographyTimeline,
  locate,
  nextMove,
  practiceTimeline,
  repeatSeek,
  sectionRange,
  timelinePerformPose,
  type DanceSupport,
  type DanceTimeline,
  type Pose,
  type RepeatRange,
  type Tempo,
  type TimelineMove,
} from '@gk/dance-coach';
import { useConfig } from '@/state/config';
import { useDance, type DanceStatus } from '@/state/dance';
import { usePlayer } from '@/state/player';
import { usePrefs } from '@/state/prefs';
import { playingEntry, useSession } from '@/state/session';

const POLL_MS = 200;
/** Practice speeds offered when the video supports them (work order §14.3). */
export const PRACTICE_SPEEDS = [0.5, 0.75, 1, 1.25] as const;

export interface DanceLive {
  playing: boolean;
  sectionIndex: number;
  move: TimelineMove | null;
  next: TimelineMove | null;
  /** 0 – 3: the count of the bar. */
  count: number;
  /** Whole beats since the first beat of the song (for tests and screen readers; never negative). */
  beat: number;
}

export interface DanceSession {
  videoId: string | null;
  status: DanceStatus;
  support: DanceSupport;
  /** What the coach dances; null without a song or when the song has no dance support. */
  timeline: DanceTimeline | null;
  tempo: Tempo;
  /** False when the tempo comes from registered choreography. */
  tempoEditable: boolean;
  live: DanceLive;
  /** Speeds the video on screen can play at (subset of PRACTICE_SPEEDS). */
  speeds: number[];
  /** Position of the video now, in seconds (carried on between readings of the player). */
  positionSec: () => number;
  /** The pose of the coach now, and a number that changes when the pose does. */
  frame: () => { pose: Pose; stamp: number };
  /** Beats per second at the current playback speed. */
  beatsPerSecond: () => number;
  seekToSection: (sectionIndex: number) => void;
}

const IDLE_LIVE: DanceLive = { playing: false, sectionIndex: 0, move: null, next: null, count: 0, beat: 0 };

/**
 * M12 — connects the dance coach to the song on screen. Only the official player API is used:
 * its position is read a few times per second, a part is repeated or started with `seekTo`, and
 * the practice speed is one of the speeds the player itself offers (work order §14.3). Nothing
 * is read from the video itself.
 */
export function useDanceSession(active: boolean): DanceSession {
  const videoId = useSession((state) => playingEntry(state)?.video.videoId ?? null);
  const status = useDance((state) => state.status);
  const info = useDance((state) => state.info);
  const loadedFor = useDance((state) => state.videoId);
  const savedTempo = useDance((state) => (videoId ? (state.tempos[videoId] ?? null) : null));
  const repeat = useDance((state) => state.repeat);
  const difficulty = usePrefs((state) => state.prefs.dance.difficulty);
  const speed = usePrefs((state) => state.prefs.dance.speed);
  const defaultBpm = useConfig((state) => state.config.dance.defaultBpm);
  const clock = useRef(new PlaybackClock()).current;
  const [live, setLive] = useState<DanceLive>(IDLE_LIVE);
  const [speeds, setSpeeds] = useState<number[]>([1]);

  useEffect(() => {
    useDance.getState().hydrateTempos();
  }, []);

  useEffect(() => {
    if (active) void useDance.getState().load(videoId);
  }, [active, videoId]);

  const current = active && videoId !== null && loadedFor === videoId;
  const choreography = current ? (info.choreography?.document ?? null) : null;
  const support: DanceSupport = current ? info.support : 'basic';
  const timeline = useMemo<DanceTimeline | null>(() => {
    if (!videoId || support === 'none') return null;
    return choreography ? choreographyTimeline(choreography, difficulty) : practiceTimeline(difficulty);
  }, [videoId, support, choreography, difficulty]);
  const tempo = useMemo<Tempo>(
    () => (choreography ? { bpm: choreography.bpm, firstBeatSec: choreography.firstBeatSec } : (savedTempo ?? { bpm: defaultBpm, firstBeatSec: 0 })),
    [choreography, savedTempo, defaultBpm],
  );

  // What is counted as practised belongs to one song at one difficulty.
  useEffect(() => {
    if (timeline && videoId) useDance.getState().trackProgress(`${videoId}:${timeline.source}:${timeline.difficulty}`, timeline);
  }, [timeline, videoId]);

  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const tempoRef = useRef(tempo);
  tempoRef.current = tempo;

  // The stretch of the video that is repeated: fixed when the repeat is switched on.
  const range = useRef<RepeatRange | null>(null);
  useEffect(() => {
    range.current = repeat !== null && timeline ? sectionRange(timeline, tempo, repeat, clock.now(performance.now())) : null;
  }, [repeat, timeline, tempo, clock]);

  // Read the player, follow the song.
  useEffect(() => {
    if (!active) {
      setLive(IDLE_LIVE);
      return;
    }
    const tick = () => {
      const { controller, state } = usePlayer.getState();
      const now = performance.now();
      const usable = controller !== null && state.status !== 'idle' && state.status !== 'loading' && state.status !== 'error';
      const playing = usable && state.status === 'playing';
      const position = usable ? controller.getCurrentTime() : 0;
      clock.sync({ positionSec: position, rate: usable ? controller.getPlaybackRate() : 1, playing }, now);

      if (usable) {
        const offered = controller.getAvailablePlaybackRates();
        const usableSpeeds = PRACTICE_SPEEDS.filter((value) => offered.includes(value));
        setSpeeds((previous) => (previous.join() === usableSpeeds.join() ? previous : usableSpeeds.length > 0 ? [...usableSpeeds] : [1]));
        if (range.current && playing) {
          const duration = controller.getDuration();
          const target = repeatSeek(range.current, position, duration > 0 ? duration : null);
          if (target !== null) {
            controller.seekTo(target);
            clock.sync({ positionSec: target, rate: controller.getPlaybackRate(), playing }, now);
          }
        }
      }

      const line = timelineRef.current;
      if (!line || !usable) {
        setLive((previous) => (previous === IDLE_LIVE ? previous : IDLE_LIVE));
        return;
      }
      const songBeat = beatAt(clock.now(now), tempoRef.current);
      const at = locate(line, Math.max(0, songBeat));
      if (playing && songBeat >= 0) useDance.getState().mark(line, songBeat);
      const beat = Math.max(0, Math.floor(songBeat));
      setLive((previous) =>
        previous.playing === playing && previous.move === at.move && previous.count === at.count && previous.beat === beat && previous.sectionIndex === at.section.index
          ? previous
          : { playing, sectionIndex: at.section.index, move: at.move, next: nextMove(line, at), count: at.count, beat },
      );
    };
    tick();
    const timer = setInterval(tick, POLL_MS);
    return () => clearInterval(timer);
  }, [active, clock]);

  // Practice speed: only speeds the player offers; back to normal when the coach is closed.
  const speedApplied = useRef(false);
  const playerReady = usePlayer((store) => store.controller !== null && (store.state.status === 'playing' || store.state.status === 'paused' || store.state.status === 'buffering'));
  useEffect(() => {
    const controller = usePlayer.getState().controller;
    if (!controller || !playerReady) return;
    if (active && timeline) {
      const wanted = speeds.includes(speed) ? speed : 1;
      if (controller.getPlaybackRate() !== wanted && (wanted !== 1 || speedApplied.current)) controller.setPlaybackRate(wanted);
      speedApplied.current = wanted !== 1;
    } else if (speedApplied.current) {
      controller.setPlaybackRate(1);
      speedApplied.current = false;
    }
  }, [active, timeline, speed, speeds, playerReady, videoId]);
  useEffect(
    () => () => {
      if (speedApplied.current) usePlayer.getState().controller?.setPlaybackRate(1);
    },
    [],
  );

  return useMemo<DanceSession>(
    () => ({
      videoId,
      status: active ? status : 'idle',
      support,
      timeline,
      tempo,
      tempoEditable: timeline !== null && timeline.source === 'practice',
      live,
      speeds,
      positionSec: () => clock.now(performance.now()),
      frame: () => {
        const line = timelineRef.current;
        if (!line) return { pose: STANCE, stamp: -1 };
        const songBeat = beatAt(clock.now(performance.now()), tempoRef.current);
        return { pose: timelinePerformPose(line, songBeat), stamp: songBeat };
      },
      beatsPerSecond: () => (tempoRef.current.bpm / 60) * clock.speed,
      seekToSection: (sectionIndex) => {
        const line = timelineRef.current;
        const controller = usePlayer.getState().controller;
        if (!line || !controller) return;
        const target = sectionRange(line, tempoRef.current, sectionIndex, clock.now(performance.now()));
        if (!target) return;
        controller.seekTo(target.startSec);
        if (useDance.getState().repeat !== null) range.current = { ...target };
        controller.play();
      },
    }),
    [videoId, active, status, support, timeline, tempo, live, speeds, clock],
  );
}
