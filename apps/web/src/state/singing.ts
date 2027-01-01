'use client';

import { create } from 'zustand';
import { createSongListener, readLiveNotes, readSungSong, writeSungSong, type PathNote, type SongListener, type SungSong } from '@gk/microphone';
import { openEar, type Ear } from '@/lib/singing-ear';
import { SHOW, showTimes } from '@/lib/score-show';
import { useConfig } from './config';
import { openMicrophone, targetScreenId, useMic } from './microphone';
import { usePlayer } from './player';
import { onSignal, roomPosition, sendSignal, useRoom } from './room';
import { advance, useSession } from './session';

/**
 * D-254 — the singing score across the room. A phone whose microphone is on (or that only listens)
 * works the score out by itself; the screen asks nobody, it waits a moment after the song for the
 * phones that said they were singing, shows the result between two songs, and then moves on.
 */

export type EarStatus = 'off' | 'starting' | 'on' | 'denied' | 'failed';

export interface SingerResult {
  memberId: string;
  name: string;
  song: SungSong;
}
export interface ScoreShowState {
  entryId: string;
  /** Best first. */
  singers: SingerResult[];
  /** performance.now() when it began. */
  startedAt: number;
}
/** On every phone of the room while the screen shows a score. */
export interface Cheer {
  name: string;
  total: number | null;
  mine: boolean;
}

interface SingingStore {
  ear: EarStatus;
  /** The microphone is open for the score alone: nothing is sent to the screen's speakers. */
  scoreOnly: boolean;
  /** This phone's last song. */
  last: SungSong | null;
  cheer: Cheer | null;
  /** Screens: who is singing, and the last seconds of it. */
  live: Record<string, { notes: PathNote[]; at: number }>;
  show: ScoreShowState | null;
}

export const useSinging = create<SingingStore>(() => ({ ear: 'off', scoreOnly: false, last: null, cheer: null, live: {}, show: null }));

const enabled = (): boolean => {
  const { features } = useConfig.getState().config;
  return features.microphone && features.singingScore;
};

// ---- Phone: listening ------------------------------------------------------------------------------

const LIVE_EVERY_MS = 500;
/** Share of the song after which switching the microphone off is the end of singing it. */
const MOSTLY_SUNG = 0.6;
/** A jump back to the beginning is a new try. */
const RESTART = { fromSec: 20, toSec: 5 } as const;

let ear: Ear | null = null;
let hearing: MediaStream | null = null;
let ownStream: MediaStream | null = null;
let song: { entryId: string; listener: SongListener; playedSec: number } | null = null;

function onSound(samples: Float32Array, sampleRate: number): void {
  const entryId = useSession.getState().queue.current?.id;
  const { playback } = useRoom.getState();
  if (!entryId || playback?.entryId !== entryId || playback.status !== 'playing') return;
  if (song?.entryId !== entryId) song = { entryId, listener: createSongListener(sampleRate), playedSec: 0 };
  song.listener.hear(samples);
  song.playedSec = Math.max(song.playedSec, roomPosition());
}

function tellScreen(kind: 'sing-state' | 'sing-notes' | 'sing-score', data: string): void {
  const screen = targetScreenId();
  if (screen) sendSignal(screen, kind, data);
}

function finishSong(): void {
  const done = song;
  song = null;
  if (!done) return;
  const sung = done.listener.finish(done.playedSec);
  useSinging.setState({ last: sung });
  tellScreen('sing-score', writeSungSong(done.entryId, sung));
}

/** Listen to this microphone from now on (null: to none). */
function hear(stream: MediaStream | null): void {
  if (stream === hearing) return;
  ear?.close();
  ear = null;
  hearing = stream;
  if (!stream) {
    // Switched off while the last notes ring out: what was sung still counts.
    const length = useSession.getState().queue.current?.video.durationSec;
    if (song && length && song.playedSec >= length * MOSTLY_SUNG) finishSong();
    song = null;
    useSinging.setState({ ear: 'off' });
    tellScreen('sing-state', 'off');
    return;
  }
  useSinging.setState({ ear: 'starting' });
  openEar(stream, onSound).then(
    (opened) => {
      if (hearing !== stream) return opened.close();
      ear = opened;
      useSinging.setState({ ear: 'on' });
      tellScreen('sing-state', 'on');
    },
    () => {
      if (hearing !== stream) return;
      stopScoreOnly();
      hearing = null;
      useSinging.setState({ ear: 'failed' });
    },
  );
}

export function stopScoreOnly(): void {
  ownStream?.getTracks().forEach((track) => track.stop());
  ownStream = null;
  useSinging.setState({ scoreOnly: false });
  hear(useMic.getState().stream);
}

/** Listen for the score without sending the voice anywhere. Call it from a press. */
export async function startScoreOnly(): Promise<void> {
  if (useSinging.getState().ear === 'on' || useSinging.getState().ear === 'starting') return;
  useSinging.setState({ ear: 'starting', scoreOnly: true });
  try {
    const stream = await openMicrophone();
    // Switched off, or the real microphone was turned on, while the browser was asking.
    if (!useSinging.getState().scoreOnly || useMic.getState().stream) {
      stream.getTracks().forEach((track) => track.stop());
      useSinging.setState({ scoreOnly: false });
      return;
    }
    ownStream = stream;
    hear(stream);
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    useSinging.setState({ scoreOnly: false, ear: name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'failed' });
  }
}

let cheerTimer: ReturnType<typeof setTimeout> | undefined;
export function endCheer(): void {
  clearTimeout(cheerTimer);
  useSinging.setState({ cheer: null });
}

const isTyping = (): boolean => document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;

function onShow(data: string): void {
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return;
  }
  if (typeof raw !== 'object' || raw === null) return;
  const { singer, total, hitMs } = raw as Record<string, unknown>;
  const { snapshot, me } = useRoom.getState();
  const name = snapshot?.members.find((member) => member.id === singer)?.name;
  if (name === undefined || typeof hitMs !== 'number' || !(hitMs >= 0 && hitMs <= 20_000)) return;
  const points = typeof total === 'number' && total >= 0 && total <= 100 ? Math.round(total) : null;
  const mine = singer === me?.id;
  clearTimeout(cheerTimer);
  cheerTimer = setTimeout(() => {
    // Somebody looking for the next song is not interrupted.
    if (points === null || (!mine && isTyping())) return;
    useSinging.setState({ cheer: { name, total: points, mine } });
    if (mine) navigator.vibrate?.([80, 60, 200]);
    cheerTimer = setTimeout(endCheer, SHOW.cheerMs);
  }, hitMs);
}

// ---- Screen: the show ------------------------------------------------------------------------------

/** Phones answer within a moment; a phone that does not is not waited for. */
const ANSWER_MS = 2_500;

let results: { entryId: string; songs: Map<string, SungSong> } = { entryId: '', songs: new Map() };
let waiting: { entryId: string; timer: ReturnType<typeof setTimeout> } | null = null;
let showTimer: ReturnType<typeof setTimeout> | undefined;

const onlineIds = (): Set<string> => new Set((useRoom.getState().snapshot?.members ?? []).filter((member) => member.online).map((member) => member.id));

/** The song on this screen is over: its score first, when somebody sang into a phone, and then the next song. */
export function songEnded(entryId: string | null): void {
  const singing = Object.keys(useSinging.getState().live);
  if (waiting || useSinging.getState().show) return;
  if (entryId === null || !enabled() || useRoom.getState().phase !== 'active' || (singing.length === 0 && results.entryId !== entryId)) {
    advance('ended', entryId);
    return;
  }
  waiting = { entryId, timer: setTimeout(startShow, ANSWER_MS) };
  if (everyoneAnswered(entryId)) startShow();
}

function everyoneAnswered(entryId: string): boolean {
  return results.entryId === entryId && Object.keys(useSinging.getState().live).every((id) => results.songs.has(id));
}

function startShow(): void {
  if (!waiting) return;
  const { entryId, timer } = waiting;
  clearTimeout(timer);
  waiting = null;
  const members = useRoom.getState().snapshot?.members ?? [];
  const singers = (results.entryId === entryId ? [...results.songs] : [])
    .map(([memberId, sung]) => ({ memberId, name: members.find((member) => member.id === memberId)?.name ?? '', song: sung }))
    .sort((a, b) => (b.song.score?.total ?? -1) - (a.song.score?.total ?? -1));
  const top = singers[0];
  if (!top) {
    advance('ended', entryId);
    return;
  }
  const times = showTimes(top.song.score !== null, matchMedia('(prefers-reduced-motion: reduce)').matches);
  useSinging.setState({ show: { entryId, singers, startedAt: performance.now() } });
  for (const member of members) if (member.online && member.device === 'remote') sendSignal(member.id, 'sing-show', JSON.stringify({ singer: top.memberId, total: top.song.score?.total ?? null, hitMs: Math.round(times.hit * 1000) }));
  clearTimeout(showTimer);
  showTimer = setTimeout(endShow, times.end * 1000);
}

/** The score has been seen: on to the next song. */
export function endShow(): void {
  const { show } = useSinging.getState();
  closeShow();
  if (show) advance('ended', show.entryId);
}

function closeShow(): void {
  clearTimeout(showTimer);
  if (useSinging.getState().show) useSinging.setState({ show: null });
}

// ---- Wiring ----------------------------------------------------------------------------------------

/** Connect the score to the room of this page. Returns how to disconnect it again. */
export function attachSinging(): () => void {
  const stopSignals = onSignal((from, kind, data) => {
    if (!enabled()) return;
    const isScreen = useRoom.getState().me?.device === 'screen';
    if (!isScreen) {
      if (kind === 'sing-show') onShow(data);
      return;
    }
    const { live } = useSinging.getState();
    if (kind === 'sing-state') {
      const rest = { ...live };
      delete rest[from];
      useSinging.setState({ live: data === 'on' ? { ...rest, [from]: { notes: [], at: performance.now() } } : rest });
    } else if (kind === 'sing-notes') {
      const notes = readLiveNotes(data);
      if (notes) useSinging.setState({ live: { ...live, [from]: { notes, at: performance.now() } } });
    } else if (kind === 'sing-score') {
      const answer = readSungSong(data);
      if (!answer) return;
      if (results.entryId !== answer.entryId) results = { entryId: answer.entryId, songs: new Map() };
      results.songs.set(from, answer.song);
      if (waiting && everyoneAnswered(waiting.entryId)) startShow();
    }
  });

  // The phone's open microphone is heard along; while it is on, "score only" is not needed.
  const followMic = (stream: MediaStream | null) => {
    if (!enabled()) return;
    if (stream && ownStream) stopScoreOnly();
    else if (!ownStream) hear(stream);
  };
  followMic(useMic.getState().stream);
  const stopMic = useMic.subscribe((state, previous) => {
    if (state.stream !== previous.stream) followMic(state.stream);
  });

  const stopSession = useSession.subscribe((state) => {
    const current = state.queue.current?.id ?? null;
    if (song && current !== song.entryId) finishSong();
    // Somebody went on to the next song while the score was on screen or awaited.
    const { show } = useSinging.getState();
    if (show && current !== show.entryId) closeShow();
    if (waiting && current !== waiting.entryId) {
      clearTimeout(waiting.timer);
      waiting = null;
    }
  });
  let screen = targetScreenId();
  const stopRoom = useRoom.subscribe((state, previous) => {
    if (state.playback !== previous.playback && song && state.playback?.entryId === song.entryId) {
      if (state.playback.status === 'ended') finishSong();
      else if (song.playedSec > RESTART.fromSec && state.playback.positionSec < RESTART.toSec && state.playback.status === 'playing') song = null;
    }
    if (state.snapshot === previous.snapshot) return;
    // A screen that came (back) does not know who is singing.
    const now = targetScreenId();
    if (now && now !== screen && ear) tellScreen('sing-state', 'on');
    screen = now;
    if (state.phase !== 'active' && ownStream) stopScoreOnly();
    const { live } = useSinging.getState();
    const online = onlineIds();
    if (Object.keys(live).some((id) => !online.has(id))) useSinging.setState({ live: Object.fromEntries(Object.entries(live).filter(([id]) => online.has(id))) });
  });
  // The song was started again on the screen: the score makes room for it.
  const stopPlayer = usePlayer.subscribe((state, previous) => {
    if (state.state.status === 'playing' && previous.state.status !== 'playing') {
      closeShow();
      if (waiting) clearTimeout(waiting.timer);
      waiting = null;
    }
  });
  const timer = setInterval(() => {
    if (song) tellScreen('sing-notes', JSON.stringify(song.listener.live()));
  }, LIVE_EVERY_MS);

  return () => {
    stopSignals();
    stopMic();
    stopSession();
    stopRoom();
    stopPlayer();
    clearInterval(timer);
    endCheer();
    if (waiting) clearTimeout(waiting.timer);
    waiting = null;
    closeShow();
    if (ownStream) stopScoreOnly();
    hear(null);
    useSinging.setState({ live: {} });
  };
}
