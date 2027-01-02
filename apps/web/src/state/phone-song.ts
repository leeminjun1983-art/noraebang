'use client';

import { create } from 'zustand';
import { usePlayer } from './player';
import { onSignal, sendRoomCommand, sendSignal, useRoom } from './room';
import { useSession } from './session';
import { stopMic, targetScreenId } from './microphone';

/**
 * D-262 — singing over Bluetooth at home: the phone plays the song and the voice on whatever it is
 * connected to, and the screen of the room shows the same video without a sound. Only inside the
 * Android app, which alone can open a microphone that goes straight to Bluetooth.
 *
 * The phone asks the screen once a second where it is. The questions are also what keeps the screen
 * silent: when they stop (the phone is gone, asleep, or out of the room), its sound comes back.
 */

/** Offered by the app (`mic-shim.js`). `start` ends when the microphone sounds on the Bluetooth device. */
interface NativeBluetooth {
  start: () => Promise<unknown>;
  stop: () => void;
  onstop: (() => void) | null;
}
const native = (): NativeBluetooth | null => (typeof window === 'undefined' ? null : ((window as unknown as { NoraebangBluetooth?: NativeBluetooth }).NoraebangBluetooth ?? null));
export const canSingOverBluetooth = (): boolean => native() !== null;

export type PhoneSongError = 'not-connected' | 'old-screen' | 'denied' | 'microphone' | 'ended';
interface PhoneSongStore {
  status: 'off' | 'starting' | 'on';
  error: PhoneSongError | null;
  /** How far the song is ahead of the picture, chosen by ear. */
  shiftMs: number;
}
const SHIFT_KEY = 'gk.phone-song.shift';
export const SHIFT = { stepMs: 50, mostMs: 1000 } as const;

export const usePhoneSong = create<PhoneSongStore>(() => ({ status: 'off', error: null, shiftMs: 0 }));

const ASK_MS = 1000;
/** The screen sounds again when nobody has asked for this long. */
const FORGOTTEN_MS = 6000;
const ANSWER_MS = 5000;

const numbers = (data: string): Record<string, unknown> => {
  try {
    const raw: unknown = JSON.parse(data);
    return typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

// ---- Phone -----------------------------------------------------------------------------------------

interface ScreenSong {
  entryId: string | null;
  status: string;
  timeSec: number;
  rate: number;
  /** performance.now() at which the song was there. */
  at: number;
  /** Counts the answers. */
  no: number;
}
let screenSong: ScreenSong | null = null;
let roundTripMs = 20;
let asking: ReturnType<typeof setInterval> | undefined;
let stopListening: (() => void) | null = null;
let answered: (() => void) | null = null;
let attempt = 0;

/** Where the screen is now; null when it has not answered for a while. */
export function songOnScreen(): (ScreenSong & { nowSec: number }) | null {
  if (!screenSong) return null;
  const age = performance.now() - screenSong.at;
  if (age > FORGOTTEN_MS) return null;
  return { ...screenSong, nowSec: screenSong.timeSec + (screenSong.status === 'playing' ? (age / 1000) * screenSong.rate : 0) };
}

function ask(on: boolean): void {
  const screen = targetScreenId();
  if (screen) sendSignal(screen, 'song-ask', JSON.stringify({ on, at: performance.now() }));
}

function end(error: PhoneSongError | null): void {
  attempt += 1;
  clearInterval(asking);
  asking = undefined;
  stopListening?.();
  stopListening = null;
  screenSong = null;
  ask(false);
  usePhoneSong.setState({ status: 'off', error });
}

export function stopPhoneSong(): void {
  if (usePhoneSong.getState().status === 'off') return;
  native()?.stop();
  end(null);
}

export async function startPhoneSong(): Promise<void> {
  const app = native();
  if (!app || usePhoneSong.getState().status !== 'off') return;
  const mine = ++attempt;
  const current = () => mine === attempt;
  const kept = Number(localStorage.getItem(SHIFT_KEY));
  usePhoneSong.setState({ status: 'starting', error: null, shiftMs: Number.isFinite(kept) ? Math.max(-SHIFT.mostMs, Math.min(SHIFT.mostMs, kept)) : 0 });
  // One microphone, one way at a time.
  stopMic();
  stopListening = onSignal((from, kind, data) => {
    if (kind !== 'song-at' || from !== targetScreenId()) return;
    const { at, entryId, status, timeSec, rate } = numbers(data);
    if (typeof status !== 'string' || !isTime(timeSec) || !isTime(rate)) return;
    const now = performance.now();
    if (isTime(at) && now >= at) roundTripMs = now - at;
    screenSong = { entryId: typeof entryId === 'string' ? entryId : null, status, timeSec, rate, at: now - roundTripMs / 2, no: (screenSong?.no ?? 0) + 1 };
    answered?.();
  });
  const heardOf = new Promise<boolean>((resolve) => {
    answered = () => resolve(true);
    setTimeout(() => resolve(false), ANSWER_MS);
  });
  ask(true);
  asking = setInterval(() => {
    // Out of the room: nothing to sing to.
    if (useRoom.getState().phase !== 'active') stopPhoneSong();
    else ask(true);
  }, ASK_MS);
  const reached = await heardOf;
  if (!current()) return;
  if (!reached) return end('old-screen');
  // The first time the app listens to its own tones: the song waits for it.
  const playing = songOnScreen()?.status === 'playing' && useRoom.getState().rights.playback;
  if (playing) await sendRoomCommand({ type: 'transport', action: 'pause' });
  if (!current()) return;
  app.onstop = () => {
    if (usePhoneSong.getState().status !== 'off') end('ended');
  };
  let error: PhoneSongError | null = null;
  try {
    await app.start();
  } catch (problem) {
    const why = (problem as { message?: string } | null)?.message;
    error = why === 'not-connected' || why === 'denied' ? why : 'microphone';
  }
  if (playing) void sendRoomCommand({ type: 'transport', action: 'play' });
  if (!current()) return;
  if (error) end(error);
  else usePhoneSong.setState({ status: 'on' });
}

export function shiftPhoneSong(byMs: number): void {
  const shiftMs = Math.max(-SHIFT.mostMs, Math.min(SHIFT.mostMs, usePhoneSong.getState().shiftMs + byMs));
  localStorage.setItem(SHIFT_KEY, String(shiftMs));
  usePhoneSong.setState({ shiftMs });
}

// ---- Screen ----------------------------------------------------------------------------------------

/** What a screen does for a phone that plays its song. Returns how to stop. */
export function attachSilentScreen(): () => void {
  let phone: { id: string; timer: ReturnType<typeof setTimeout> } | null = null;

  const answer = (at?: number) => {
    if (!phone) return;
    const { controller, state, entryId } = usePlayer.getState();
    const current = useSession.getState().queue.current;
    const loaded = current !== null && controller !== null && entryId === current.id;
    sendSignal(phone.id, 'song-at', JSON.stringify({ at, entryId: current?.id ?? null, status: !current ? 'idle' : loaded ? state.status : 'loading', timeSec: loaded ? controller.getCurrentTime() : 0, rate: loaded ? controller.getPlaybackRate() : 1 }));
  };
  const silent = () => usePlayer.getState().controller?.setSilent?.(phone !== null);
  const release = () => {
    clearTimeout(phone?.timer);
    phone = null;
    silent();
  };

  const stopSignals = onSignal((from, kind, data) => {
    if (kind !== 'song-ask' || useRoom.getState().me?.device !== 'screen') return;
    const { on, at } = numbers(data);
    if (on !== true) {
      if (phone?.id === from) release();
      return;
    }
    // The first phone keeps the song until it stops asking.
    if (phone && phone.id !== from) return;
    clearTimeout(phone?.timer);
    phone = { id: from, timer: setTimeout(release, FORGOTTEN_MS) };
    silent();
    answer(isTime(at) ? at : undefined);
  });
  const stopPlayer = usePlayer.subscribe((next, previous) => {
    if (!phone) return;
    if (next.controller !== previous.controller) silent();
    if (next.state.status !== previous.state.status || next.entryId !== previous.entryId) answer();
  });
  return () => {
    stopSignals();
    stopPlayer();
    release();
  };
}
