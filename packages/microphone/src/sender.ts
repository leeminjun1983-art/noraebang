import { createLatencyMeter, estimateLatencyMs, latencyGrade, type LatencyGrade } from './latency';
import { readCandidate, readDescription, readStats, readStopReason, withShortPackets, type IceCandidateLike, type MicSignalKind, type PeerLike } from './signals';
import type { MicSupport, MicUnsupportedReason } from './support';

/** The phone's end: microphone → connection to the screen. */

export type MicSenderStatus = 'idle' | 'requesting' | 'connecting' | 'connected' | 'failed';
export type MicSenderError =
  /** This browser or page cannot do it (see `unsupported`). */
  | 'unsupported'
  /** The person, or the browser's settings, said no to the microphone. */
  | 'denied'
  | 'no-device'
  /** The microphone exists but could not be opened (in use, hardware error). */
  | 'device'
  /** No screen of the room is connected, or the room connection is down. */
  | 'no-screen'
  /** The audio connection could not be set up or broke (often: different networks without a relay server). */
  | 'connection'
  | 'timeout'
  /** The screen already plays as many microphones as the operator allows. */
  | 'busy'
  /** The screen ended this microphone. */
  | 'ended';

export interface MicSenderState {
  status: MicSenderStatus;
  error: MicSenderError | null;
  unsupported: MicUnsupportedReason | null;
  muted: boolean;
  /** Estimated delay in ms; null until measured. */
  latencyMs: number | null;
  grade: LatencyGrade | null;
}

export interface TimerApi {
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  setInterval(handler: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
}
export const systemTimers: TimerApi = {
  setTimeout: (handler, ms) => setTimeout(handler, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  setInterval: (handler, ms) => setInterval(handler, ms),
  clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
};

export interface MicSenderDeps<Stream> {
  support: MicSupport;
  /** Ask for the microphone (this is what makes the browser show its permission prompt). */
  getMicrophone(): Promise<Stream>;
  /** Release the microphone: the browser's recording indicator goes off. */
  stopStream(stream: Stream): void;
  setStreamMuted(stream: Stream, muted: boolean): void;
  /** A new connection that sends this stream. */
  createPeer(stream: Stream): PeerLike;
  /** Round trip of the active path in ms, or null when not known yet. */
  readRoundTripMs(peer: PeerLike): Promise<number | null>;
  /** Send a set-up message to the screen. False when it cannot be sent right now. */
  send(kind: MicSignalKind, data: string): boolean;
  onChange(state: MicSenderState): void;
  timers?: TimerApi;
  connectTimeoutMs?: number;
  statsIntervalMs?: number;
}

export interface MicSender {
  state(): MicSenderState;
  /** Turn the microphone on. Never throws; the outcome is in the state. */
  start(): Promise<void>;
  /** Turn it off and release the microphone. */
  stop(): void;
  setMuted(muted: boolean): void;
  /** A set-up message from the screen. */
  handleSignal(kind: MicSignalKind, data: string): void;
}

const errorOfMicrophone = (error: unknown): MicSenderError => {
  const name = typeof error === 'object' && error !== null && 'name' in error ? String((error as { name: unknown }).name) : '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'no-device';
  return 'device';
};

export function createMicSender<Stream>(deps: MicSenderDeps<Stream>): MicSender {
  const timers = deps.timers ?? systemTimers;
  const connectTimeoutMs = deps.connectTimeoutMs ?? 15_000;
  const statsIntervalMs = deps.statsIntervalMs ?? 2_000;
  const meter = createLatencyMeter();

  let state: MicSenderState = {
    status: deps.support.supported ? 'idle' : 'failed',
    error: deps.support.supported ? null : 'unsupported',
    unsupported: deps.support.supported ? null : deps.support.reason,
    muted: false,
    latencyMs: null,
    grade: null,
  };
  /** Changes with every start and stop: results of an earlier attempt are ignored. */
  let attempt = 0;
  let stream: Stream | null = null;
  let peer: PeerLike | null = null;
  let remoteSet = false;
  let waiting: IceCandidateLike[] = [];
  let connectTimer: unknown = null;
  let statsTimer: unknown = null;
  let roundTripMs: number | null = null;
  let jitterBufferMs: number | null = null;

  const set = (patch: Partial<MicSenderState>) => {
    state = { ...state, ...patch };
    deps.onChange(state);
  };

  const release = () => {
    attempt += 1;
    if (connectTimer !== null) timers.clearTimeout(connectTimer);
    if (statsTimer !== null) timers.clearInterval(statsTimer);
    connectTimer = null;
    statsTimer = null;
    if (peer) {
      peer.onicecandidate = null;
      peer.onconnectionstatechange = null;
      try {
        peer.close();
      } catch {
        // already closed
      }
    }
    peer = null;
    if (stream !== null) deps.stopStream(stream);
    stream = null;
    remoteSet = false;
    waiting = [];
    roundTripMs = null;
    jitterBufferMs = null;
    meter.reset();
  };

  const end = (status: MicSenderStatus, error: MicSenderError | null, tellScreen: boolean) => {
    const wasLive = peer !== null;
    release();
    if (tellScreen && wasLive) deps.send('mic-stop', 'user');
    set({ status, error, latencyMs: null, grade: null });
  };

  const refreshLatency = () => {
    const estimate = estimateLatencyMs({ roundTripMs, jitterBufferMs });
    if (estimate === null) return;
    const ms = meter.add(estimate);
    set({ latencyMs: ms, grade: latencyGrade(ms) });
  };

  const watchStats = (mine: number, current: PeerLike) => {
    const read = () => {
      void deps
        .readRoundTripMs(current)
        .then((ms) => {
          if (mine !== attempt || ms === null) return;
          roundTripMs = ms;
          refreshLatency();
        })
        .catch(() => {});
    };
    read();
    statsTimer = timers.setInterval(read, statsIntervalMs);
  };

  return {
    state: () => state,

    async start() {
      if (!deps.support.supported) return;
      if (state.status === 'requesting' || state.status === 'connecting' || state.status === 'connected') return;
      release();
      const mine = attempt;
      set({ status: 'requesting', error: null, latencyMs: null, grade: null });

      let opened: Stream;
      try {
        opened = await deps.getMicrophone();
      } catch (error) {
        if (mine === attempt) end('failed', errorOfMicrophone(error), false);
        return;
      }
      if (mine !== attempt) {
        // Switched off while the browser was asking: give the microphone back at once.
        deps.stopStream(opened);
        return;
      }
      stream = opened;
      deps.setStreamMuted(opened, state.muted);
      set({ status: 'connecting' });

      try {
        const connection = deps.createPeer(opened);
        peer = connection;
        connection.onicecandidate = (event) => {
          if (mine !== attempt || !event.candidate) return;
          deps.send('mic-ice', JSON.stringify(event.candidate.toJSON()));
        };
        connection.onconnectionstatechange = () => {
          if (mine !== attempt) return;
          const now = connection.connectionState;
          if (now === 'connected') {
            if (connectTimer !== null) timers.clearTimeout(connectTimer);
            connectTimer = null;
            if (state.status !== 'connected') {
              set({ status: 'connected', error: null });
              watchStats(mine, connection);
            }
          } else if (now === 'failed' || now === 'closed') {
            end('failed', 'connection', true);
          }
        };
        connectTimer = timers.setTimeout(() => {
          if (mine === attempt && state.status === 'connecting') end('failed', 'timeout', true);
        }, connectTimeoutMs);

        const offer = await connection.createOffer();
        if (mine !== attempt) return;
        if (typeof offer.sdp !== 'string') throw new Error('no offer');
        await connection.setLocalDescription({ type: 'offer', sdp: offer.sdp });
        if (mine !== attempt) return;
        if (!deps.send('mic-offer', JSON.stringify({ type: 'offer', sdp: offer.sdp }))) end('failed', 'no-screen', false);
      } catch {
        if (mine === attempt) end('failed', 'connection', true);
      }
    },

    stop() {
      if (!deps.support.supported) return;
      end('idle', null, true);
    },

    setMuted(muted) {
      if (stream !== null) deps.setStreamMuted(stream, muted);
      set({ muted });
    },

    handleSignal(kind, data) {
      const current = peer;
      if (!current) return;
      const mine = attempt;
      if (kind === 'mic-answer') {
        const answer = readDescription(data, 'answer');
        if (!answer || remoteSet) return;
        remoteSet = true;
        void current
          .setRemoteDescription({ ...answer, sdp: withShortPackets(answer.sdp) })
          .then(async () => {
            const queued = waiting;
            waiting = [];
            for (const candidate of queued) await current.addIceCandidate(candidate).catch(() => {});
          })
          .catch(() => {
            if (mine === attempt) end('failed', 'connection', true);
          });
      } else if (kind === 'mic-ice') {
        const candidate = readCandidate(data);
        if (!candidate) return;
        if (!remoteSet) waiting.push(candidate);
        else void current.addIceCandidate(candidate).catch(() => {});
      } else if (kind === 'mic-stop') {
        const reason = readStopReason(data);
        end(reason === 'busy' ? 'failed' : reason === 'unsupported' ? 'failed' : 'idle', reason === 'busy' ? 'busy' : reason === 'unsupported' ? 'connection' : 'ended', false);
      } else if (kind === 'mic-stats') {
        const stats = readStats(data);
        if (!stats) return;
        jitterBufferMs = stats.jitterBufferMs;
        refreshLatency();
      }
    },
  };
}
