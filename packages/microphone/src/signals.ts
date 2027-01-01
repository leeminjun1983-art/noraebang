/** Payloads of the set-up messages two browsers exchange through the room. Everything is read defensively. */

export type MicSignalKind = 'mic-offer' | 'mic-answer' | 'mic-ice' | 'mic-stop' | 'mic-stats';

export interface SessionDescriptionLike {
  type: 'offer' | 'answer';
  sdp: string;
}
export interface IceCandidateLike {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment?: string | null;
}

export type MicStopReason = 'user' | 'busy' | 'ended' | 'unsupported';
const STOP_REASONS: readonly MicStopReason[] = ['user', 'busy', 'ended', 'unsupported'];

const SDP_MAX = 15_000;
const CANDIDATE_MAX = 2_000;

function parse(data: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(data);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function readDescription(data: string, type: 'offer' | 'answer'): SessionDescriptionLike | null {
  const value = parse(data);
  if (!value || value.type !== type || typeof value.sdp !== 'string' || value.sdp.length === 0 || value.sdp.length > SDP_MAX) return null;
  return { type, sdp: value.sdp };
}

export function readCandidate(data: string): IceCandidateLike | null {
  const value = parse(data);
  if (!value || typeof value.candidate !== 'string' || value.candidate.length > CANDIDATE_MAX) return null;
  const mid = typeof value.sdpMid === 'string' && value.sdpMid.length <= 64 ? value.sdpMid : null;
  const index = typeof value.sdpMLineIndex === 'number' && Number.isInteger(value.sdpMLineIndex) && value.sdpMLineIndex >= 0 && value.sdpMLineIndex < 16 ? value.sdpMLineIndex : null;
  const fragment = typeof value.usernameFragment === 'string' && value.usernameFragment.length <= 256 ? value.usernameFragment : null;
  return { candidate: value.candidate, sdpMid: mid, sdpMLineIndex: index, ...(fragment !== null ? { usernameFragment: fragment } : {}) };
}

export function readStopReason(data: string): MicStopReason {
  return STOP_REASONS.includes(data as MicStopReason) ? (data as MicStopReason) : 'ended';
}

/** The screen's report: how long it buffers this microphone, in ms. */
export function readStats(data: string): { jitterBufferMs: number } | null {
  const value = parse(data);
  const ms = value?.jitterBufferMs;
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && ms <= 10_000 ? { jitterBufferMs: ms } : null;
}

/** The parts of an RTCPeerConnection both ends use (the browser's own object fits; tests pass a stand-in). */
export interface PeerLike {
  createOffer(): Promise<{ type?: string; sdp?: string }>;
  createAnswer(): Promise<{ type?: string; sdp?: string }>;
  setLocalDescription(description: { type: 'offer' | 'answer'; sdp: string }): Promise<void>;
  setRemoteDescription(description: SessionDescriptionLike): Promise<void>;
  addIceCandidate(candidate: IceCandidateLike): Promise<void>;
  close(): void;
  readonly connectionState: string;
  onicecandidate: ((event: { candidate: { toJSON(): unknown } | null }) => void) | null;
  onconnectionstatechange: (() => void) | null;
}

/**
 * Ask the sender for 10 ms sound packets instead of the usual 20 ms (D-246). A packet can leave
 * only when it is full, and the screen's buffer counts in packets, so shorter ones arrive sooner.
 * Written into the description the phone is given; a browser that does not know it ignores it.
 */
export function withShortPackets(sdp: string): string {
  const opus = /^a=rtpmap:(\d+) opus\/48000\/2\r?$/im.exec(sdp)?.[1];
  if (!opus || /^a=ptime:/m.test(sdp)) return sdp;
  return sdp.replace(new RegExp(`^a=rtpmap:${opus} [^\\r\\n]*`, 'm'), (line) => `${line}\r\na=ptime:10\r\na=maxptime:10`);
}
