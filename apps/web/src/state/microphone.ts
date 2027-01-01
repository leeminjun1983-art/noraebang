'use client';

import { create } from 'zustand';
import {
  createMicReceiver,
  createMicSender,
  detectReceiverSupport,
  detectSenderSupport,
  type IncomingMic,
  type MicReceiver,
  type MicSender,
  type MicSenderState,
  type MicSignalKind,
  type MicSupport,
  type PeerLike,
} from '@gk/microphone';
import { createLiveVoice, type LiveVoice } from '@/lib/voice-audio';
import { useConfig } from './config';
import { usePrefs } from './prefs';
import { sendSignal, setSignalHandler, useRoom } from './room';

/**
 * M09 — the browser side of the experimental phone microphone: the real microphone, the real
 * RTCPeerConnection and the audio elements, handed to the logic of `@gk/microphone`.
 *
 * A phone sends to one screen of the room (the first one that is connected); a screen plays the
 * phones that ask. Sound never goes through the server — only the set-up messages do.
 */

const iceServers = (): RTCIceServer[] => {
  const urls = useConfig.getState().config.microphone.stunUrls;
  return urls.length > 0 ? [{ urls }] : [];
};

/** The first connected screen of the room that is not this page. */
export function targetScreenId(): string | null {
  const { snapshot, me } = useRoom.getState();
  if (!snapshot) return null;
  return snapshot.members.find((member) => member.device === 'screen' && member.online && member.id !== me?.id)?.id ?? null;
}

// ---- Phone: sending ------------------------------------------------------------------------------

const IDLE: MicSenderState = { status: 'idle', error: null, unsupported: null, muted: false, latencyMs: null, grade: null };

interface MicStore {
  sender: MicSenderState;
  /** Phones: echo and voice tones do not work here, so the plain voice is sent (D-249). */
  plainOnly: boolean;
  /** Screens: the microphones being played. */
  incoming: IncomingMic[];
  /** Screens: the browser refused to play sound before a press (autoplay rule). */
  blocked: boolean;
  /** Screens: volume per phone, 0–1. */
  volumes: Record<string, number>;
}

export const useMic = create<MicStore>(() => ({ sender: IDLE, plainOnly: false, incoming: [], blocked: false, volumes: {} }));

export function senderSupport(): MicSupport {
  if (typeof window === 'undefined') return { supported: false, reason: 'no-webrtc' };
  return detectSenderSupport({
    secure: window.isSecureContext,
    getUserMedia: typeof navigator.mediaDevices?.getUserMedia === 'function',
    peerConnection: typeof RTCPeerConnection === 'function',
  });
}

let sender: MicSender | null = null;
/** The screen this phone is sending to; messages of anyone else are not for the sender. */
let sendingTo: string | null = null;
/** Echo and voice tone of the microphone that is on. */
let voice: LiveVoice | null = null;

export const openMicrophone = (): Promise<MediaStream> =>
  navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });

async function roundTripMs(peer: PeerLike): Promise<number | null> {
  const stats = await (peer as unknown as RTCPeerConnection).getStats();
  let found: number | null = null;
  stats.forEach((report: { type?: string; state?: string; nominated?: boolean; currentRoundTripTime?: number }) => {
    if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.nominated && typeof report.currentRoundTripTime === 'number') found = report.currentRoundTripTime * 1000;
  });
  return found;
}

function getSender(): MicSender {
  sender ??= createMicSender<MediaStream>({
    support: senderSupport(),
    getMicrophone: openMicrophone,
    stopStream: (stream) => {
      voice?.end();
      voice = null;
      stream.getTracks().forEach((track) => track.stop());
    },
    setStreamMuted: (stream, muted) => stream.getAudioTracks().forEach((track) => (track.enabled = !muted)),
    createPeer: (stream) => {
      const peer = new RTCPeerConnection({ iceServers: iceServers() });
      const main = stream.getAudioTracks().map((track) => peer.addTrack(track, stream))[0];
      // The echo travels beside the voice (D-249), so the voice itself is not held up. Always offered,
      // silent until wanted: turning the echo on in the middle of a song needs no new connection.
      // In the voice's own stream: a screen that still runs the version before this plays the voice as ever.
      const side = typeof peer.addTransceiver === 'function' ? peer.addTransceiver('audio', { direction: 'sendonly', streams: [stream] }).sender : null;
      if (main) {
        voice = createLiveVoice(stream, main, side, (plainOnly) => useMic.setState({ plainOnly }));
        voice.apply(usePrefs.getState().prefs.mic);
      }
      return peer as unknown as PeerLike;
    },
    readRoundTripMs: roundTripMs,
    send: (kind, data) => (sendingTo ? sendSignal(sendingTo, kind, data) : false),
    onChange: (state) => useMic.setState({ sender: state }),
  });
  return sender;
}

/** What the phone shows before anything was pressed (also says whether this browser can do it at all). */
export function readSenderState(): void {
  useMic.setState({ sender: getSender().state() });
}

export async function startMic(): Promise<void> {
  sendingTo = targetScreenId();
  await getSender().start();
}
export function stopMic(): void {
  sender?.stop();
}
export function setMicMuted(muted: boolean): void {
  getSender().setMuted(muted);
}

// ---- Screen: receiving ---------------------------------------------------------------------------

let receiver: MicReceiver | null = null;
/** Per phone: the voice first, then its echo (D-249). */
const players = new Map<string, HTMLAudioElement[]>();

function play(memberId: string, track: MediaStreamTrack): void {
  const list = players.get(memberId) ?? [];
  const audio = new Audio();
  audio.autoplay = true;
  const isVoice = list.length === 0;
  players.set(memberId, [...list, audio]);
  audio.volume = useMic.getState().volumes[memberId] ?? 1;
  audio.srcObject = new MediaStream([track]);
  const started = audio.play();
  if (!isVoice) {
    // Silent most of the time; whether sound is held back is read from the voice.
    started.catch(() => {});
    return;
  }
  started.then(
    () => useMic.setState({ blocked: false }),
    // The browser plays sound only after a press on this page: the screen shows a button for it.
    () => useMic.setState({ blocked: true }),
  );
}

async function jitterBufferMs(peer: PeerLike): Promise<number | null> {
  const stats = await (peer as unknown as RTCPeerConnection).getStats();
  // The voice is the first sound of the connection. With "hall only" (D-250) it is silent and the
  // second one is what is heard: whichever had a packet last, the voice when both are running.
  let found: number | null = null;
  let newest = -Infinity;
  stats.forEach((report: { type?: string; kind?: string; mid?: string; lastPacketReceivedTimestamp?: number; jitterBufferDelay?: number; jitterBufferEmittedCount?: number }) => {
    if (report.type !== 'inbound-rtp' || report.kind !== 'audio' || typeof report.jitterBufferDelay !== 'number' || typeof report.jitterBufferEmittedCount !== 'number' || report.jitterBufferEmittedCount === 0) return;
    const isVoice = report.mid === undefined || report.mid === '0';
    const at = (report.lastPacketReceivedTimestamp ?? 0) + (isVoice ? 1_000 : 0);
    if (at <= newest) return;
    newest = at;
    found = (report.jitterBufferDelay / report.jitterBufferEmittedCount) * 1000;
  });
  return found;
}

function getReceiver(): MicReceiver | null {
  if (typeof window === 'undefined' || !detectReceiverSupport({ peerConnection: typeof RTCPeerConnection === 'function' }).supported) return null;
  receiver ??= createMicReceiver({
    maxSenders: () => useConfig.getState().config.microphone.maxSenders,
    createPeer: (memberId) => {
      const peer = new RTCPeerConnection({ iceServers: iceServers() });
      peer.ontrack = (event) => play(memberId, event.track);
      return peer as unknown as PeerLike;
    },
    release: (memberId) => {
      const list = players.get(memberId);
      if (!list) return;
      for (const audio of list) {
        audio.pause();
        audio.srcObject = null;
      }
      players.delete(memberId);
      if (players.size === 0) useMic.setState({ blocked: false });
    },
    readJitterBufferMs: jitterBufferMs,
    send: (to, kind, data) => sendSignal(to, kind, data),
    onChange: (incoming) => useMic.setState({ incoming }),
  });
  return receiver;
}

export function endIncomingMic(memberId: string): void {
  receiver?.disconnect(memberId);
}
export function setIncomingVolume(memberId: string, volume: number): void {
  const value = Math.max(0, Math.min(1, volume));
  useMic.setState((state) => ({ volumes: { ...state.volumes, [memberId]: value } }));
  for (const audio of players.get(memberId) ?? []) audio.volume = value;
}
/** After a press on the screen: start the sound the browser held back. */
export function unblockIncoming(): void {
  let failed = false;
  const attempts = [...players.values()].map(([main, ...others]) => {
    others.forEach((audio) => void audio.play().catch(() => {}));
    return main?.play().catch(() => void (failed = true));
  });
  void Promise.all(attempts).then(() => useMic.setState({ blocked: failed }));
}

// ---- Wiring to the room --------------------------------------------------------------------------

const MIC_KINDS: readonly string[] = ['mic-offer', 'mic-answer', 'mic-ice', 'mic-stop', 'mic-stats'];

/**
 * Connect the microphone code to the room of this page. Returns how to disconnect it again
 * (which also ends every microphone connection of this page).
 */
export function attachMicrophone(): () => void {
  setSignalHandler((from, kind, data) => {
    if (!MIC_KINDS.includes(kind)) return;
    if (!useConfig.getState().config.features.microphone) return;
    const me = useRoom.getState().me;
    if (me?.device === 'screen') getReceiver()?.handleSignal(from, kind as MicSignalKind, data);
    else if (from === sendingTo) sender?.handleSignal(kind as MicSignalKind, data);
  });
  const stopWatching = useRoom.subscribe((state, previous) => {
    if (state.snapshot === previous.snapshot && state.phase === previous.phase) return;
    const online = new Set((state.snapshot?.members ?? []).filter((member) => member.online).map((member) => member.id));
    receiver?.keepOnly(online);
    // The screen this phone sings to is gone, or the room is over: the microphone goes off.
    const sending = useMic.getState().sender.status;
    if (sendingTo && !online.has(sendingTo) && (sending === 'connecting' || sending === 'connected' || sending === 'requesting')) sender?.stop();
  });
  // Another echo or tone is heard at once, also in the middle of a song.
  const stopSound = usePrefs.subscribe((state, previous) => {
    const [now, before] = [state.prefs.mic, previous.prefs.mic];
    if (now.echo !== before.echo || now.tone !== before.tone) voice?.apply(now);
  });
  return () => {
    stopWatching();
    stopSound();
    setSignalHandler(null);
    sender?.stop();
    receiver?.dispose();
  };
}
