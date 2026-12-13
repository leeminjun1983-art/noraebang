import { readCandidate, readDescription, type IceCandidateLike, type MicSignalKind, type MicStopReason, type PeerLike } from './signals';
import { systemTimers, type TimerApi } from './sender';

/** The screen's end: it answers the phones' offers and plays what arrives. */

export interface IncomingMic {
  memberId: string;
  status: 'connecting' | 'connected';
}

export interface MicReceiverDeps {
  /** Microphones played at once; an offer beyond that is answered with "busy". */
  maxSenders(): number;
  /** A new connection for one phone. What it receives is played by the caller (see `onTrack` there). */
  createPeer(memberId: string): PeerLike;
  /** The connection of this phone is gone: stop playing it. */
  release(memberId: string): void;
  /** How long this connection buffers sound, in ms, or null when not known yet. */
  readJitterBufferMs(peer: PeerLike): Promise<number | null>;
  send(to: string, kind: MicSignalKind, data: string): boolean;
  onChange(list: IncomingMic[]): void;
  timers?: TimerApi;
  statsIntervalMs?: number;
  /** A connection that does not come up within this time is dropped. */
  connectTimeoutMs?: number;
}

export interface MicReceiver {
  list(): IncomingMic[];
  handleSignal(from: string, kind: MicSignalKind, data: string): void;
  /** End one microphone (the screen's choice). */
  disconnect(memberId: string, reason?: MicStopReason): void;
  /** Members that are no longer in the room lose their connection. */
  keepOnly(memberIds: ReadonlySet<string>): void;
  /** End everything (the page leaves the room). */
  dispose(): void;
}

interface Entry {
  peer: PeerLike;
  status: 'connecting' | 'connected';
  remoteSet: boolean;
  waiting: IceCandidateLike[];
  timer: unknown;
}

export function createMicReceiver(deps: MicReceiverDeps): MicReceiver {
  const timers = deps.timers ?? systemTimers;
  const statsIntervalMs = deps.statsIntervalMs ?? 2_000;
  const connectTimeoutMs = deps.connectTimeoutMs ?? 20_000;
  const entries = new Map<string, Entry>();
  let statsTimer: unknown = null;

  const list = (): IncomingMic[] => [...entries].map(([memberId, entry]) => ({ memberId, status: entry.status }));
  const changed = () => deps.onChange(list());

  const reportStats = () => {
    for (const [memberId, entry] of entries) {
      if (entry.status !== 'connected') continue;
      void deps
        .readJitterBufferMs(entry.peer)
        .then((ms) => {
          if (ms !== null && entries.get(memberId) === entry) deps.send(memberId, 'mic-stats', JSON.stringify({ jitterBufferMs: Math.round(ms) }));
        })
        .catch(() => {});
    }
  };
  const syncTimer = () => {
    if (entries.size > 0 && statsTimer === null) statsTimer = timers.setInterval(reportStats, statsIntervalMs);
    if (entries.size === 0 && statsTimer !== null) {
      timers.clearInterval(statsTimer);
      statsTimer = null;
    }
  };

  const drop = (memberId: string, tell: MicStopReason | null) => {
    const entry = entries.get(memberId);
    if (!entry) return;
    entries.delete(memberId);
    if (entry.timer !== null) timers.clearTimeout(entry.timer);
    entry.peer.onicecandidate = null;
    entry.peer.onconnectionstatechange = null;
    try {
      entry.peer.close();
    } catch {
      // already closed
    }
    deps.release(memberId);
    if (tell) deps.send(memberId, 'mic-stop', tell);
    syncTimer();
    changed();
  };

  const accept = (from: string, data: string) => {
    const offer = readDescription(data, 'offer');
    if (!offer) return;
    // A new offer of the same phone replaces its old connection (it turned the microphone off and on).
    drop(from, null);
    if (entries.size >= deps.maxSenders()) {
      deps.send(from, 'mic-stop', 'busy');
      return;
    }
    let peer: PeerLike;
    try {
      peer = deps.createPeer(from);
    } catch {
      deps.send(from, 'mic-stop', 'unsupported');
      return;
    }
    const entry: Entry = { peer, status: 'connecting', remoteSet: false, waiting: [], timer: null };
    entries.set(from, entry);
    const live = () => entries.get(from) === entry;
    entry.timer = timers.setTimeout(() => {
      if (live() && entry.status === 'connecting') drop(from, 'ended');
    }, connectTimeoutMs);
    peer.onicecandidate = (event) => {
      if (live() && event.candidate) deps.send(from, 'mic-ice', JSON.stringify(event.candidate.toJSON()));
    };
    peer.onconnectionstatechange = () => {
      if (!live()) return;
      if (peer.connectionState === 'connected') {
        if (entry.status === 'connected') return;
        entry.status = 'connected';
        if (entry.timer !== null) timers.clearTimeout(entry.timer);
        entry.timer = null;
        changed();
      } else if (peer.connectionState === 'failed' || peer.connectionState === 'closed' || peer.connectionState === 'disconnected') {
        drop(from, 'ended');
      }
    };
    syncTimer();
    changed();

    void (async () => {
      await peer.setRemoteDescription(offer);
      if (!live()) return;
      entry.remoteSet = true;
      const queued = entry.waiting;
      entry.waiting = [];
      for (const candidate of queued) await peer.addIceCandidate(candidate).catch(() => {});
      const answer = await peer.createAnswer();
      if (!live()) return;
      if (typeof answer.sdp !== 'string') throw new Error('no answer');
      await peer.setLocalDescription({ type: 'answer', sdp: answer.sdp });
      if (live()) deps.send(from, 'mic-answer', JSON.stringify({ type: 'answer', sdp: answer.sdp }));
    })().catch(() => {
      if (live()) drop(from, 'ended');
    });
  };

  return {
    list,
    handleSignal(from, kind, data) {
      if (kind === 'mic-offer') {
        accept(from, data);
        return;
      }
      const entry = entries.get(from);
      if (!entry) return;
      if (kind === 'mic-ice') {
        const candidate = readCandidate(data);
        if (!candidate) return;
        if (!entry.remoteSet) entry.waiting.push(candidate);
        else void entry.peer.addIceCandidate(candidate).catch(() => {});
      } else if (kind === 'mic-stop') {
        drop(from, null);
      }
    },
    disconnect(memberId, reason = 'ended') {
      drop(memberId, reason);
    },
    keepOnly(memberIds) {
      for (const memberId of [...entries.keys()]) if (!memberIds.has(memberId)) drop(memberId, null);
    },
    dispose() {
      for (const memberId of [...entries.keys()]) drop(memberId, 'ended');
    },
  };
}
