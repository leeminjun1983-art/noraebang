'use client';

import { create } from 'zustand';
import {
  createMicReceiver,
  createMicSender,
  detectReceiverSupport,
  detectSenderSupport,
  readStats,
  type IncomingMic,
  type MicReceiver,
  type MicSender,
  type MicSenderState,
  type MicSignalKind,
  type MicSupport,
  type PeerLike,
} from '@gk/microphone';
import { createLiveVoice, type LiveVoice } from '@/lib/voice-audio';
import type { MicHold } from '@gk/user-prefs';
import { createMicLink } from '@/lib/mic-link';
import { createMicPlayer, type MicPlayer } from '@/lib/mic-player';
import { reportError } from '@/lib/report-error';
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

/** `ms` is null when the sounds were not heard; `before` is set when the screen was switched to a faster way (D-257). */
export type HeardState = { status: 'none' | 'running' } | { status: 'done'; ms: number | null; before: number | null };

interface MicStore {
  sender: MicSenderState;
  /** Phones: the open microphone, for whoever listens along on this phone (the singing score, D-254). */
  stream: MediaStream | null;
  /** Phones: echo and voice tones do not work here, so the plain voice is sent (D-249). */
  plainOnly: boolean;
  /** Phones: the real delay, heard by this phone's own microphone (D-252). */
  heard: HeardState;
  /** Screens: the microphones being played. */
  incoming: IncomingMic[];
  /** Screens: the browser refused to play sound before a press (autoplay rule). */
  blocked: boolean;
  /** Screens: volume per phone, 0–1. */
  volumes: Record<string, number>;
}

export const useMic = create<MicStore>(() => ({ sender: IDLE, stream: null, plainOnly: false, heard: { status: 'none' }, incoming: [], blocked: false, volumes: {} }));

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
/** What the connection said last about its own parts of the delay, in ms. */
const lastParts: { buffer: number | null; roundTrip: number | null } = { buffer: null, roundTrip: null };

/** Chrome on Android lists the ways a call can go; this one listens with the microphone at the mouth, not with the speakerphone's. */
const EARPIECE = /earpiece/i;
const earpieceId = async (): Promise<string | undefined> =>
  (await navigator.mediaDevices.enumerateDevices().catch(() => [])).find((device) => device.kind === 'audioinput' && EARPIECE.test(device.label))?.deviceId;

/**
 * D-253: the microphone for the way the phone is held. D-258: never with the processing for calls. It
 * turns everything down between the lines of a song and lets the voice in again late, as if the
 * microphone closed and opened each time; and it cannot know the TV's music, so it takes no echo away.
 * Asking for any of it also makes Android open the slower microphone for calls, and `latency` counts only without.
 */
async function openFor(hold: MicHold): Promise<MediaStream> {
  const open = (audio: MediaTrackConstraints) => navigator.mediaDevices.getUserMedia({ audio, video: false });
  const plain = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, latency: 0 } as MediaTrackConstraints;
  if (hold === 'speaker') return open(plain);
  const known = await earpieceId();
  const stream = await open(known ? { ...plain, deviceId: known } : plain);
  if (known) return stream;
  // The names are told only after the microphone was allowed.
  const found = await earpieceId();
  if (!found) return stream;
  stream.getTracks().forEach((track) => track.stop());
  return open({ ...plain, deviceId: found });
}
/** The microphone for the way this phone is held. */
export const openMicrophone = (): Promise<MediaStream> => openFor(usePrefs.getState().prefs.mic.hold);

/**
 * D-258: every packet also carries the sound of the one before it, so that a packet lost on the Wi-Fi
 * leaves no hole. Costs no delay. A browser that does not know it sends as before.
 */
function sendTwice(peer: RTCPeerConnection): void {
  const codecs = typeof RTCRtpSender.getCapabilities === 'function' ? (RTCRtpSender.getCapabilities('audio')?.codecs ?? []) : [];
  const isTwice = (codec: { mimeType: string }) => codec.mimeType.toLowerCase() === 'audio/red';
  if (!codecs.some(isTwice) || typeof peer.getTransceivers !== 'function') return;
  const order = [...codecs.filter(isTwice), ...codecs.filter((codec) => !isTwice(codec))];
  for (const transceiver of peer.getTransceivers()) {
    try {
      transceiver.setCodecPreferences(order);
    } catch {
      // as before
    }
  }
}

async function roundTripMs(peer: PeerLike): Promise<number | null> {
  const stats = await (peer as unknown as RTCPeerConnection).getStats();
  let found: number | null = null;
  stats.forEach((report: { type?: string; state?: string; nominated?: boolean; currentRoundTripTime?: number }) => {
    if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.nominated && typeof report.currentRoundTripTime === 'number') found = report.currentRoundTripTime * 1000;
  });
  lastParts.roundTrip = found ?? lastParts.roundTrip;
  return found;
}

function getSender(): MicSender {
  sender ??= createMicSender<MediaStream>({
    support: senderSupport(),
    getMicrophone: openMicrophone,
    stopStream: (stream) => {
      voice?.end();
      voice = null;
      useMic.setState({ stream: null });
      stream.getTracks().forEach((track) => track.stop());
    },
    setStreamMuted: (stream, muted) => stream.getAudioTracks().forEach((track) => (track.enabled = !muted)),
    createPeer: (stream) => {
      useMic.setState({ stream });
      const peer = new RTCPeerConnection({ iceServers: iceServers() });
      const main = stream.getAudioTracks().map((track) => peer.addTrack(track, stream))[0];
      // The echo travels beside the voice (D-249), so the voice itself is not held up. Always offered,
      // silent until wanted: turning the echo on in the middle of a song needs no new connection.
      // In the voice's own stream: a screen that still runs the version before this plays the voice as ever.
      const side = typeof peer.addTransceiver === 'function' ? peer.addTransceiver('audio', { direction: 'sendonly', streams: [stream] }).sender : null;
      sendTwice(peer);
      // Made before the offer, so that it needs no second one (D-257).
      const link = createMicLink(peer, () => voice?.apply(usePrefs.getState().prefs.mic));
      if (main) {
        voice = createLiveVoice(stream, usePrefs.getState().prefs.mic.hold, openFor, main, side, link, (plainOnly) => useMic.setState({ plainOnly }), () => useMic.setState({ stream: new MediaStream(stream.getAudioTracks()) }));
        voice.apply(usePrefs.getState().prefs.mic);
      }
      return peer as unknown as PeerLike;
    },
    readRoundTripMs: roundTripMs,
    send: (kind, data) => (sendingTo ? sendSignal(sendingTo, kind, data) : false),
    onChange: (state) => useMic.setState(state.status === 'connected' ? { sender: state } : { sender: state, heard: { status: 'none' } }),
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

/**
 * D-252 — hear the real delay: a few short tones go the way of the voice and come back to this
 * phone's microphone. The result is also kept in the operator's list (technical values only), with
 * what the connection itself reports, so that the slow part can be told from the rest.
 */
export async function measureMicDelay(): Promise<void> {
  const mine = voice;
  if (!mine || useMic.getState().heard.status === 'running') return;
  useMic.setState({ heard: { status: 'running' } });
  const heard = await mine.measure();
  if (voice !== mine) return;
  const kept = heard?.routes.find((way) => way.route === heard.route)?.heard?.ms ?? null;
  const first = heard?.routes[0];
  const before = first && first.route !== heard.route ? (first.heard?.ms ?? null) : null;
  useMic.setState({ heard: { status: 'done', ms: kept, before } });
  const { buffer, roundTrip } = lastParts;
  const number = (value: number | null) => (value === null ? '?' : String(Math.round(value)));
  const routes = heard?.routes.map((way) => `${way.route} ${way.heard ? `${way.heard.ms} ms (${way.heard.heard} tones)` : 'not heard'} [${way.note}]`).join(', ') ?? 'not measured';
  reportError(`Phone microphone: ${routes}, kept ${heard?.route ?? '?'}, held ${usePrefs.getState().prefs.mic.hold}, screen buffer ${number(buffer)}, round trip ${number(roundTrip)}`, { module: 'M09', code: 'MIC_DELAY', level: 'warn' });
}

// ---- Screen: receiving ---------------------------------------------------------------------------

let receiver: MicReceiver | null = null;
const players = new Map<string, MicPlayer>();

function playerOf(memberId: string): MicPlayer {
  const player = players.get(memberId) ?? createMicPlayer(useMic.getState().volumes[memberId] ?? 1);
  players.set(memberId, player);
  return player;
}
function play(memberId: string, track: MediaStreamTrack): void {
  const player = playerOf(memberId);
  player.addTrack(track);
  player.start().then(
    () => useMic.setState({ blocked: false }),
    // The browser plays sound only after a press on this page: the screen shows a button for it.
    () => useMic.setState({ blocked: true }),
  );
}

/** Sums at the last reading: how long sound waits now, not on average since the connection began (D-252). */
interface Reading {
  mid: string;
  delay: number;
  count: number;
  heard: Omit<Heard, 'waitMs'>;
}
const lastWait = new WeakMap<PeerLike, Reading>();

/** The player of each connection, for what only it knows. */
const playerOfPeer = new WeakMap<PeerLike, MicPlayer>();

/**
 * D-258 — holes in the voice as this screen heard it, kept for the operator when the microphone ends:
 * only the screen knows them, and nobody has to measure anything. Numbers only.
 */
interface Heard {
  samples: number;
  hole: number;
  holes: number;
  lost: number;
  waitMs: number;
}
const lastHeard = new WeakMap<MicPlayer, Heard>();
const HEARD_LEAST_SEC = 10;
function reportHoles(player: MicPlayer | undefined): void {
  const heard = player && lastHeard.get(player);
  const seconds = heard ? heard.samples / 48_000 : 0;
  if (!heard || seconds < HEARD_LEAST_SEC) return;
  reportError(`Microphone on the screen: ${Math.round(seconds)} s, ${heard.holes} holes, ${((100 * heard.hole) / heard.samples).toFixed(2)} % missing, ${heard.lost} packets lost, wait ${Math.round(heard.waitMs)} ms`, { module: 'M09', code: 'MIC_HOLES', level: 'warn' });
}

async function jitterBufferMs(peer: PeerLike): Promise<number | null> {
  const pieces = playerOfPeer.get(peer)?.waitingMs() ?? null;
  if (pieces !== null) return pieces;
  const stats = await (peer as unknown as RTCPeerConnection).getStats();
  // The voice is the first sound of the connection. With "hall only" (D-250) it is silent and the
  // second one is what is heard: whichever had a packet last, the voice when both are running.
  let found: Reading | null = null;
  let newest = -Infinity;
  stats.forEach((report: { type?: string; kind?: string; mid?: string; lastPacketReceivedTimestamp?: number; jitterBufferDelay?: number; jitterBufferEmittedCount?: number; totalSamplesReceived?: number; concealedSamples?: number; silentConcealedSamples?: number; concealmentEvents?: number; packetsLost?: number }) => {
    if (report.type !== 'inbound-rtp' || report.kind !== 'audio' || typeof report.jitterBufferDelay !== 'number' || typeof report.jitterBufferEmittedCount !== 'number' || report.jitterBufferEmittedCount === 0) return;
    const isVoice = report.mid === undefined || report.mid === '0';
    const at = (report.lastPacketReceivedTimestamp ?? 0) + (isVoice ? 1_000 : 0);
    if (at <= newest) return;
    newest = at;
    found = {
      mid: report.mid ?? '',
      delay: report.jitterBufferDelay,
      count: report.jitterBufferEmittedCount,
      heard: {
        samples: report.totalSamplesReceived ?? 0,
        hole: (report.concealedSamples ?? 0) - (report.silentConcealedSamples ?? 0),
        holes: report.concealmentEvents ?? 0,
        lost: report.packetsLost ?? 0,
      },
    };
  });
  const now = found as Reading | null;
  if (!now) return null;
  const before = lastWait.get(peer);
  lastWait.set(peer, now);
  const since = before && before.mid === now.mid && now.count > before.count ? before : { delay: 0, count: 0 };
  const waitMs = ((now.delay - since.delay) / (now.count - since.count)) * 1000;
  const player = playerOfPeer.get(peer);
  if (player) lastHeard.set(player, { ...now.heard, waitMs });
  return waitMs;
}

function getReceiver(): MicReceiver | null {
  if (typeof window === 'undefined' || !detectReceiverSupport({ peerConnection: typeof RTCPeerConnection === 'function' }).supported) return null;
  receiver ??= createMicReceiver({
    maxSenders: () => useConfig.getState().config.microphone.maxSenders,
    createPeer: (memberId) => {
      const peer = new RTCPeerConnection({ iceServers: iceServers() });
      playerOfPeer.set(peer as unknown as PeerLike, playerOf(memberId));
      peer.ontrack = (event) => play(memberId, event.track);
      peer.ondatachannel = (event) => playerOf(memberId).addChannel(event.channel);
      return peer as unknown as PeerLike;
    },
    release: (memberId) => {
      reportHoles(players.get(memberId));
      players.get(memberId)?.end();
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
  players.get(memberId)?.setVolume(value);
}
/** After a press on the screen: start the sound the browser held back. */
export function unblockIncoming(): void {
  let failed = false;
  const attempts = [...players.values()].map((player) => player.start().catch(() => void (failed = true)));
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
    else if (from === sendingTo) {
      if (kind === 'mic-stats') lastParts.buffer = readStats(data)?.jitterBufferMs ?? lastParts.buffer;
      sender?.handleSignal(kind as MicSignalKind, data);
    }
  });
  const stopWatching = useRoom.subscribe((state, previous) => {
    if (state.snapshot === previous.snapshot && state.phase === previous.phase) return;
    const online = new Set((state.snapshot?.members ?? []).filter((member) => member.online).map((member) => member.id));
    receiver?.keepOnly(online);
    // The screen this phone sings to is gone, or the room is over: the microphone goes off.
    const sending = useMic.getState().sender.status;
    if (sendingTo && !online.has(sendingTo) && (sending === 'connecting' || sending === 'connected' || sending === 'requesting')) sender?.stop();
  });
  // Another hold, echo or tone is heard at once, also in the middle of a song.
  const stopSound = usePrefs.subscribe((state, previous) => {
    const [now, before] = [state.prefs.mic, previous.prefs.mic];
    if (now.hold !== before.hold || now.echo !== before.echo || now.tone !== before.tone) voice?.apply(now);
  });
  return () => {
    stopWatching();
    stopSound();
    setSignalHandler(null);
    sender?.stop();
    receiver?.dispose();
  };
}
