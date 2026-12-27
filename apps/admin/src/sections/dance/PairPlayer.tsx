'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { sectionOffset, type TimeSection } from '@gk/dance-coach';
import { createPlayerController, followStep, initialFollowState, isVideoRefused, steadyAgain, type FollowerStatus, type PlayerController, type PlayerStatus } from '@gk/youtube-player';
import { Button, Notice } from '@gk/ui';
import { songMoment } from '@/lib/learn/cover';
import { troubleWatch, type Trouble } from '@/lib/learn/trouble';
import { useAdminLang, useTx } from '@/lib/tx';
import { TroubleNotice } from './PlayerTrouble';
import { VideoTime } from './VideoTime';

const FOLLOW_MS = 200;
/** D-190: how much of the end of the dance video is shown to tell a verse from the whole song. */
const END_SEC = 15;
const followerStatus = (status: PlayerStatus): FollowerStatus => (status === 'playing' || status === 'paused' || status === 'buffering' || status === 'ended' || status === 'cued' ? status : 'other');

/**
 * D-138 — the karaoke video (heard) and a dance video (silent) played together as visitors see
 * them: the dance follows the karaoke video at karaoke time + offsetSec. Two official players,
 * uncovered. `quiet`: both are held still (the program's own player is in use). `children`: the
 * decision, right under the videos.
 */
export function PairPlayer({ songVideoId, danceVideoId, offsetSec, sections = [], quiet, music = false, onSongRefused, onDanceRefused, refusedHelp, songSec = null, danceSec = null, children }: { songVideoId: string; danceVideoId: string; offsetSec: number; /** D-147: shifts on top of offsetSec for parts of the song. */ sections?: readonly TimeSection[]; quiet: boolean; /** D-139: the second one is the song's music video. */ music?: boolean; /** D-143: the karaoke video does not play inside this site. */ onSongRefused?: (songVideoId: string, code: string) => void; /** D-160: the dance video does not play inside this site, and what can be done about it. */ onDanceRefused?: (danceVideoId: string) => void; refusedHelp?: ReactNode; /** D-190: the lengths as known before the players tell them. */ songSec?: number | null; danceSec?: number | null; children?: ReactNode }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const songBox = useRef<HTMLDivElement>(null);
  const danceBox = useRef<HTMLDivElement>(null);
  const song = useRef<PlayerController | null>(null);
  const dance = useRef<PlayerController | null>(null);
  const follow = useRef(initialFollowState());
  const live = useRef({ offsetSec, sections, quiet, onSongRefused, onDanceRefused });
  live.current = { offsetSec, sections, quiet, onSongRefused, onDanceRefused };
  const section = useRef(0);
  /** D-145: the second one heard as well, so that a person can tell whether the two songs run together. */
  const [both, setBoth] = useState(false);
  const [now, setNow] = useState<{ playing: boolean; songTrouble: Trouble | null; danceTrouble: Trouble | null }>({ playing: false, songTrouble: null, danceTrouble: null });

  /** D-190: where each video is and how long it is, as its player says. */
  const [clock, setClock] = useState({ song: 0, dance: 0, songLength: 0, danceLength: 0 });

  useEffect(() => {
    if (!songBox.current || !danceBox.current) return;
    const lead = createPlayerController({
      container: songBox.current,
      locale: lang,
      autoplay: false,
      onError: (error, videoId) => {
        if (videoId && isVideoRefused(error.code)) live.current.onSongRefused?.(videoId, error.code);
      },
    });
    const other = createPlayerController({
      container: danceBox.current,
      locale: lang,
      muted: true,
      autoplay: false,
      onError: (error, videoId) => {
        if (videoId && isVideoRefused(error.code)) live.current.onDanceRefused?.(videoId);
      },
    });
    song.current = lead;
    dance.current = other;
    return () => {
      song.current = null;
      dance.current = null;
      lead.destroy();
      other.destroy();
    };
  }, [lang]);
  useEffect(() => {
    song.current?.load(songVideoId);
  }, [songVideoId, lang]);
  useEffect(() => {
    follow.current = initialFollowState();
    song.current?.pause();
    dance.current?.load(danceVideoId);
  }, [songVideoId, danceVideoId, lang]);
  useEffect(() => {
    dance.current?.setSound?.(both);
  }, [both, danceVideoId, lang]);
  useEffect(() => {
    follow.current = steadyAgain(follow.current);
  }, [offsetSec]);
  useEffect(() => {
    if (!quiet) return;
    song.current?.pause();
    dance.current?.pause();
  }, [quiet]);

  useEffect(() => {
    const watchSong = troubleWatch();
    const watchDance = troubleWatch();
    const timer = setInterval(() => {
      const lead = song.current;
      const other = dance.current;
      if (!lead || !other) return;
      const leadStatus = lead.getState().status;
      const status = other.getState().status;
      const playing = leadStatus === 'playing' || leadStatus === 'buffering';
      const songTrouble = watchSong(lead.getState(), performance.now());
      // The dance waits for the karaoke video to start: only what its player reports is said of it.
      const seen = watchDance(other.getState(), performance.now());
      const danceTrouble = seen === 'blocked' || seen === 'slow' ? null : seen;
      setNow((before) => (before.playing === playing && before.songTrouble === songTrouble && before.danceTrouble === danceTrouble ? before : { playing, songTrouble, danceTrouble }));
      const tenth = (value: number) => Math.round(value * 10) / 10;
      const times = { song: tenth(lead.getCurrentTime()), dance: tenth(other.getCurrentTime()), songLength: Math.round(lead.getDuration()), danceLength: Math.round(other.getDuration()) };
      setClock((before) => (before.song === times.song && before.dance === times.dance && before.songLength === times.songLength && before.danceLength === times.danceLength ? before : times));
      if (live.current.quiet || status === 'error' || status === 'idle') return;
      const songSec = lead.getCurrentTime();
      const shift = sectionOffset(live.current.sections, songSec);
      if (shift !== section.current) {
        section.current = shift;
        follow.current = steadyAgain(follow.current);
      }
      const step = followStep(follow.current, {
        now: performance.now(),
        main: { playing, buffering: leadStatus === 'buffering', timeSec: songSec, rate: lead.getPlaybackRate() },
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
    return () => clearInterval(timer);
  }, []);

  const toggle = () => {
    if (now.playing) {
      song.current?.pause();
      dance.current?.pause();
      return;
    }
    // The operator's press starts both; from then on the dance follows.
    song.current?.play();
    dance.current?.play();
  };
  /** Loaded anew and started: a player that stays black after a play that did not take gets a fresh start. */
  const retrySong = () => {
    song.current?.retry();
    song.current?.play();
    dance.current?.play();
  };
  const songLength = clock.songLength || (songSec ?? 0);
  const danceLength = clock.danceLength || (danceSec ?? 0);
  /** D-190: both go to a moment of the karaoke video, also while they stand still. */
  const goTo = (seconds: number) => {
    const at = Math.max(0, seconds);
    song.current?.seekTo(at);
    const danceAt = at + offsetSec + sectionOffset(sections, at);
    if (danceAt >= 0 && (danceLength === 0 || danceAt < danceLength)) dance.current?.seekTo(danceAt);
  };
  /** A moment of the dance video: the karaoke video goes along, unless the song has no such moment. */
  const goToDance = (seconds: number) => {
    const at = songMoment(seconds, songLength, offsetSec, sections);
    if (at !== null) {
      goTo(at);
      return;
    }
    song.current?.pause();
    dance.current?.seekTo(seconds);
  };
  const jump = (seconds: number) => goTo((song.current?.getCurrentTime() ?? 0) + seconds);
  const frame = 'aspect-video max-h-[222px] min-h-[200px] w-full overflow-hidden rounded-skin-sm bg-black';
  return (
    <div className="flex flex-col gap-2" data-testid="match-pair" data-song={songVideoId} data-dance={danceVideoId} data-playing={now.playing}>
      <div className="grid gap-2 md:grid-cols-2">
        <figure className="flex min-w-0 flex-col gap-1">
          <figcaption className="flex flex-wrap items-center gap-x-3 text-sm font-bold">
            {tx('노래방 영상 (소리 남)', 'Karaoke video (heard)')}
            <VideoTime name={tx('노래방 영상', 'the karaoke video')} at={clock.song} length={songLength} disabled={quiet} onSeek={goTo} testId="match-song" />
          </figcaption>
          <div ref={songBox} className={frame} data-testid="match-song-player" />
        </figure>
        <figure className="flex min-w-0 flex-col gap-1">
          <figcaption className="flex flex-wrap items-center gap-x-3 text-sm font-bold">
            {music ? (both ? tx('뮤직비디오 (소리 남)', 'Music video (heard)') : tx('뮤직비디오 (소리 끔)', 'Music video (silent)')) : both ? tx('안무 영상 (소리 남)', 'Dance video (heard)') : tx('안무 영상 (소리 끔)', 'Dance video (silent)')}
            <VideoTime name={music ? tx('뮤직비디오', 'the music video') : tx('안무 영상', 'the dance video')} at={clock.dance} length={danceLength} disabled={quiet} onSeek={goToDance} testId="match-dance" />
          </figcaption>
          <div ref={danceBox} className={frame} data-testid="match-dance-player" />
        </figure>
      </div>
      {now.songTrouble && !quiet ? <TroubleNotice trouble={now.songTrouble} name={tx('노래방 영상', 'The karaoke video')} onRetry={retrySong} testId="match-song-trouble" /> : null}
      {now.danceTrouble === 'refused' ? (
        <div className="flex flex-col gap-2" data-testid="match-dance-refused">
          <Notice tone="warning">{tx('이 영상은 우리 앱에서 재생할 수 없습니다. 다른 영상으로 바꿔 주세요.', 'This video cannot be played here. Change to another one.')}</Notice>
          {refusedHelp ? <div className="flex flex-wrap gap-2">{refusedHelp}</div> : null}
        </div>
      ) : now.danceTrouble && !quiet ? (
        <TroubleNotice trouble={now.danceTrouble} name={music ? tx('뮤직비디오 영상', 'The music video') : tx('안무 영상', 'The dance video')} onRetry={() => dance.current?.retry()} testId="match-dance-trouble" />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={quiet} onClick={toggle} data-testid="match-play">
          {now.playing ? tx('❚❚ 둘 다 멈춤', '❚❚ Pause both') : tx('▶ 같이 재생', '▶ Play both')}
        </Button>
        <Button size="sm" variant="ghost" disabled={quiet} onClick={() => jump(30)} aria-label={tx('30초 앞으로', 'Skip 30 s')} data-testid="match-jump">
          {tx('+30초', '+30 s')}
        </Button>
        <Button size="sm" variant="ghost" disabled={quiet || danceLength === 0} onClick={() => goToDance(Math.max(0, danceLength - END_SEC))} aria-label={tx('안무 영상의 끝 15초 보기', 'See the last 15 s of it')} data-testid="match-end">
          {tx('끝 15초', 'Last 15 s')}
        </Button>
        <Button size="sm" variant={both ? 'primary' : 'secondary'} aria-pressed={both} disabled={quiet} onClick={() => setBoth(!both)} data-testid="match-both">
          {both ? tx('♪ 둘 다 듣는 중', '♪ Hearing both') : tx('♪ 둘 다 소리 듣기', '♪ Hear both')}
        </Button>
        {children}
      </div>
      {both ? (
        <p className="text-sm text-muted" data-testid="match-both-help">
          {tx('두 노래가 하나처럼 겹치면 맞은 것입니다. 메아리처럼 들리면 아래 버튼으로 옮기고, 아예 다른 반주면 X를 누르세요.', 'Heard as one song: it fits. Like an echo: move it with the buttons below. Another arrangement: press X.')}
        </p>
      ) : null}
    </div>
  );
}
