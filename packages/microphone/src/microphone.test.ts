import { describe, expect, it } from 'vitest';
import {
  DEVICE_DELAY_MS,
  createLatencyMeter,
  createMicReceiver,
  createMicSender,
  defaultMicrophoneConfig,
  detectReceiverSupport,
  detectSenderSupport,
  estimateLatencyMs,
  latencyGrade,
  readCandidate,
  readDescription,
  readStats,
  readStopReason,
  sanitizeMicrophoneConfig,
  withShortPackets,
  type IncomingMic,
  type MicSenderState,
  type MicSignalKind,
  type PeerLike,
  type TimerApi,
} from './index';

/** Timers the test turns by hand. */
function manualTimers() {
  let nextId = 1;
  const timeouts = new Map<number, () => void>();
  const intervals = new Map<number, () => void>();
  const api: TimerApi = {
    setTimeout: (handler) => {
      timeouts.set(nextId, handler);
      return nextId++;
    },
    clearTimeout: (id) => void timeouts.delete(id as number),
    setInterval: (handler) => {
      intervals.set(nextId, handler);
      return nextId++;
    },
    clearInterval: (id) => void intervals.delete(id as number),
  };
  return {
    api,
    fireTimeouts: () => [...timeouts.values()].forEach((handler) => handler()),
    tick: () => [...intervals.values()].forEach((handler) => handler()),
    pending: () => ({ timeouts: timeouts.size, intervals: intervals.size }),
  };
}

/** A stand-in for RTCPeerConnection that records what is done with it. */
class FakePeer implements PeerLike {
  connectionState = 'new';
  closed = false;
  local: { type: string; sdp: string } | null = null;
  remote: { type: string; sdp: string } | null = null;
  candidates: string[] = [];
  onicecandidate: PeerLike['onicecandidate'] = null;
  onconnectionstatechange: PeerLike['onconnectionstatechange'] = null;
  constructor(private readonly name: string) {}
  async createOffer() {
    return { type: 'offer', sdp: `v=0 offer of ${this.name}` };
  }
  async createAnswer() {
    return { type: 'answer', sdp: `v=0 answer of ${this.name}` };
  }
  async setLocalDescription(description: { type: 'offer' | 'answer'; sdp: string }) {
    this.local = description;
  }
  async setRemoteDescription(description: { type: 'offer' | 'answer'; sdp: string }) {
    this.remote = description;
  }
  async addIceCandidate(candidate: { candidate: string }) {
    if (!this.remote) throw new Error('candidate before the remote description');
    this.candidates.push(candidate.candidate);
  }
  close() {
    this.closed = true;
    this.connectionState = 'closed';
  }
  found(candidate: string) {
    this.onicecandidate?.({ candidate: { toJSON: () => ({ candidate, sdpMid: '0', sdpMLineIndex: 0 }) } });
  }
  become(state: string) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}

const settle = async () => {
  for (let n = 0; n < 8; n += 1) await Promise.resolve();
};

/** A phone and a screen joined by a message list instead of a room. */
function pair(options: { maxSenders?: number; micError?: string; sendFails?: boolean } = {}) {
  const timers = manualTimers();
  const toScreen: Array<{ kind: MicSignalKind; data: string }> = [];
  const toPhone: Array<{ kind: MicSignalKind; data: string }> = [];
  const mic = { opened: 0, stopped: 0, muted: false };
  const states: MicSenderState[] = [];
  const lists: IncomingMic[][] = [];
  const phonePeers: FakePeer[] = [];
  const screenPeers: FakePeer[] = [];
  const released: string[] = [];
  let roundTrip: number | null = 40;
  let jitter: number | null = 30;

  const sender = createMicSender<{ id: number }>({
    support: { supported: true },
    getMicrophone: async () => {
      if (options.micError) throw Object.assign(new Error('no'), { name: options.micError });
      mic.opened += 1;
      return { id: mic.opened };
    },
    stopStream: () => void (mic.stopped += 1),
    setStreamMuted: (_stream, muted) => void (mic.muted = muted),
    createPeer: () => {
      const peer = new FakePeer('phone');
      phonePeers.push(peer);
      return peer;
    },
    readRoundTripMs: async () => roundTrip,
    send: (kind, data) => {
      if (options.sendFails) return false;
      toScreen.push({ kind, data });
      return true;
    },
    onChange: (state) => states.push(state),
    timers: timers.api,
  });
  const receiver = createMicReceiver({
    maxSenders: () => options.maxSenders ?? 2,
    createPeer: (memberId) => {
      const peer = new FakePeer(`screen for ${memberId}`);
      screenPeers.push(peer);
      return peer;
    },
    release: (memberId) => void released.push(memberId),
    readJitterBufferMs: async () => jitter,
    send: (to, kind, data) => {
      if (to === 'm_phone') toPhone.push({ kind, data });
      return true;
    },
    onChange: (list) => lists.push(list),
    timers: timers.api,
  });
  /** Deliver everything that is on its way, in order, until nothing is left. */
  const deliver = async () => {
    for (let round = 0; round < 10; round += 1) {
      await settle();
      if (toScreen.length === 0 && toPhone.length === 0) return;
      for (const message of toScreen.splice(0)) receiver.handleSignal('m_phone', message.kind, message.data);
      await settle();
      for (const message of toPhone.splice(0)) sender.handleSignal(message.kind, message.data);
    }
  };
  return { timers, sender, receiver, toScreen, toPhone, mic, states, lists, phonePeers, screenPeers, released, deliver, setRoundTrip: (ms: number | null) => void (roundTrip = ms), setJitter: (ms: number | null) => void (jitter = ms) };
}

describe('M09 unsupported environments [F-M09-04]', () => {
  it('names what is missing: a secure page, the microphone API, WebRTC', () => {
    expect(detectSenderSupport({ secure: true, getUserMedia: true, peerConnection: true })).toEqual({ supported: true });
    expect(detectSenderSupport({ secure: false, getUserMedia: true, peerConnection: true })).toEqual({ supported: false, reason: 'insecure' });
    expect(detectSenderSupport({ secure: true, getUserMedia: false, peerConnection: true })).toEqual({ supported: false, reason: 'no-microphone-api' });
    expect(detectSenderSupport({ secure: true, getUserMedia: true, peerConnection: false })).toEqual({ supported: false, reason: 'no-webrtc' });
    expect(detectReceiverSupport({ peerConnection: false })).toEqual({ supported: false, reason: 'no-webrtc' });
    expect(detectReceiverSupport({ peerConnection: true })).toEqual({ supported: true });
  });

  it('an unsupported phone never asks for the microphone and says why', async () => {
    let asked = 0;
    const sender = createMicSender({
      support: { supported: false, reason: 'insecure' },
      getMicrophone: async () => {
        asked += 1;
        return {};
      },
      stopStream: () => {},
      setStreamMuted: () => {},
      createPeer: () => new FakePeer('x'),
      readRoundTripMs: async () => null,
      send: () => true,
      onChange: () => {},
    });
    expect(sender.state()).toMatchObject({ status: 'failed', error: 'unsupported', unsupported: 'insecure' });
    await sender.start();
    sender.stop();
    expect(asked).toBe(0);
    expect(sender.state()).toMatchObject({ status: 'failed', error: 'unsupported' });
  });
});

describe('M09 permission, on / off and connection status [F-M09-01]', () => {
  it('asks for the microphone, connects to the screen and both ends say "connected"', async () => {
    const room = pair();
    const started = room.sender.start();
    expect(room.sender.state().status).toBe('requesting');
    await started;
    expect(room.sender.state().status).toBe('connecting');
    expect(room.toScreen.map((message) => message.kind)).toEqual(['mic-offer']);
    // A candidate found before the answer arrived waits for it on the other side.
    room.phonePeers[0]!.found('candidate:phone-1');
    await room.deliver();
    const phone = room.phonePeers[0]!;
    const screen = room.screenPeers[0]!;
    expect(screen.remote).toEqual({ type: 'offer', sdp: 'v=0 offer of phone' });
    expect(phone.remote).toEqual({ type: 'answer', sdp: 'v=0 answer of screen for m_phone' });
    expect(screen.candidates).toEqual(['candidate:phone-1']);
    screen.found('candidate:screen-1');
    await room.deliver();
    expect(phone.candidates).toEqual(['candidate:screen-1']);
    expect(room.receiver.list()).toEqual([{ memberId: 'm_phone', status: 'connecting' }]);

    phone.become('connected');
    screen.become('connected');
    expect(room.sender.state()).toMatchObject({ status: 'connected', error: null });
    expect(room.receiver.list()).toEqual([{ memberId: 'm_phone', status: 'connected' }]);
    expect(room.states.map((state) => state.status).filter((status, index, all) => status !== all[index - 1])).toEqual(['requesting', 'connecting', 'connected']);
  });

  it('turning it off releases the microphone, closes the connection and tells the screen', async () => {
    const room = pair();
    await room.sender.start();
    await room.deliver();
    room.phonePeers[0]!.become('connected');
    room.screenPeers[0]!.become('connected');
    room.sender.stop();
    expect(room.sender.state()).toMatchObject({ status: 'idle', error: null, latencyMs: null });
    expect(room.mic).toMatchObject({ opened: 1, stopped: 1 });
    expect(room.phonePeers[0]!.closed).toBe(true);
    await room.deliver();
    expect(room.receiver.list()).toEqual([]);
    expect(room.screenPeers[0]!.closed).toBe(true);
    expect(room.released).toEqual(['m_phone']);
    expect(room.timers.pending()).toEqual({ timeouts: 0, intervals: 0 });
    // On again: a fresh microphone and a fresh connection.
    await room.sender.start();
    await room.deliver();
    expect(room.mic.opened).toBe(2);
    expect(room.screenPeers).toHaveLength(2);
  });

  it('a refused permission and a missing microphone are told apart, and nothing stays open', async () => {
    const denied = pair({ micError: 'NotAllowedError' });
    await denied.sender.start();
    expect(denied.sender.state()).toMatchObject({ status: 'failed', error: 'denied' });
    expect(denied.toScreen).toEqual([]);
    const missing = pair({ micError: 'NotFoundError' });
    await missing.sender.start();
    expect(missing.sender.state()).toMatchObject({ status: 'failed', error: 'no-device' });
    const broken = pair({ micError: 'NotReadableError' });
    await broken.sender.start();
    expect(broken.sender.state()).toMatchObject({ status: 'failed', error: 'device' });
  });

  it('muting keeps the connection and silences the microphone', async () => {
    const room = pair();
    await room.sender.start();
    room.sender.setMuted(true);
    expect(room.mic.muted).toBe(true);
    expect(room.sender.state()).toMatchObject({ status: 'connecting', muted: true });
    room.sender.setMuted(false);
    expect(room.mic.muted).toBe(false);
  });
});

describe('M09 failure keeps karaoke going [F-M09-04]', () => {
  it('no screen to talk to, a connection that never comes up, and one that breaks all end in a named failure with the microphone released', async () => {
    const offline = pair({ sendFails: true });
    await offline.sender.start();
    expect(offline.sender.state()).toMatchObject({ status: 'failed', error: 'no-screen' });
    expect(offline.mic.stopped).toBe(1);

    const slow = pair();
    await slow.sender.start();
    slow.timers.fireTimeouts();
    expect(slow.sender.state()).toMatchObject({ status: 'failed', error: 'timeout' });
    expect(slow.mic.stopped).toBe(1);

    const breaking = pair();
    await breaking.sender.start();
    await breaking.deliver();
    breaking.phonePeers[0]!.become('connected');
    breaking.phonePeers[0]!.become('failed');
    expect(breaking.sender.state()).toMatchObject({ status: 'failed', error: 'connection' });
    expect(breaking.mic.stopped).toBe(1);
    await breaking.deliver();
    expect(breaking.receiver.list()).toEqual([]);
  });

  it('the screen plays only as many microphones as allowed, can end one, and forgets members who left', async () => {
    const room = pair({ maxSenders: 1 });
    room.receiver.handleSignal('m_other', 'mic-offer', JSON.stringify({ type: 'offer', sdp: 'v=0 other' }));
    await settle();
    await room.sender.start();
    await room.deliver();
    expect(room.sender.state()).toMatchObject({ status: 'failed', error: 'busy' });
    expect(room.receiver.list()).toEqual([{ memberId: 'm_other', status: 'connecting' }]);

    room.receiver.keepOnly(new Set(['m_phone']));
    expect(room.receiver.list()).toEqual([]);
    expect(room.released).toEqual(['m_other']);

    await room.sender.start();
    await room.deliver();
    room.phonePeers.at(-1)!.become('connected');
    room.screenPeers.at(-1)!.become('connected');
    room.receiver.disconnect('m_phone');
    await room.deliver();
    expect(room.sender.state()).toMatchObject({ status: 'idle', error: 'ended' });
    expect(room.mic.stopped).toBe(room.mic.opened);
    room.receiver.dispose();
    expect(room.timers.pending()).toEqual({ timeouts: 0, intervals: 0 });
  });

  it('unreadable set-up messages are ignored', async () => {
    const room = pair();
    room.receiver.handleSignal('m_phone', 'mic-offer', 'not json');
    room.receiver.handleSignal('m_phone', 'mic-offer', JSON.stringify({ type: 'answer', sdp: 'x' }));
    room.receiver.handleSignal('m_phone', 'mic-ice', JSON.stringify({ candidate: 'x' }));
    expect(room.receiver.list()).toEqual([]);
    expect(readDescription(JSON.stringify({ type: 'offer', sdp: 'x'.repeat(15_001) }), 'offer')).toBeNull();
    expect(readDescription(JSON.stringify({ type: 'offer', sdp: 'v=0' }), 'offer')).toEqual({ type: 'offer', sdp: 'v=0' });
    expect(readCandidate(JSON.stringify({ candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0, extra: 1 }))).toEqual({ candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 });
    expect(readCandidate('[]')).toBeNull();
    expect(readStopReason('busy')).toBe('busy');
    expect(readStopReason('whatever')).toBe('ended');
    expect(readStats(JSON.stringify({ jitterBufferMs: -1 }))).toBeNull();
  });
});

describe('M09 delay is measured and told honestly [F-M09-02]', () => {
  it('estimates from the round trip and the buffer of the screen, never below what devices add', () => {
    expect(estimateLatencyMs({ roundTripMs: null, jitterBufferMs: 30 })).toBeNull();
    expect(estimateLatencyMs({ roundTripMs: 40, jitterBufferMs: 30 })).toBe(20 + 30 + DEVICE_DELAY_MS);
    expect(estimateLatencyMs({ roundTripMs: 0, jitterBufferMs: null })).toBe(DEVICE_DELAY_MS);
    expect(estimateLatencyMs({ roundTripMs: Number.NaN, jitterBufferMs: 0 })).toBeNull();
    expect(latencyGrade(80)).toBe('good');
    expect(latencyGrade(100)).toBe('good');
    expect(latencyGrade(180)).toBe('fair');
    expect(latencyGrade(250)).toBe('poor');
    expect(latencyGrade(900)).toBe('poor');
    const meter = createLatencyMeter(3);
    expect(meter.value()).toBeNull();
    expect(meter.add(100)).toBe(100);
    meter.add(900);
    expect(meter.add(110)).toBe(110);
  });

  it('the phone shows the measured delay once connected, and a slow connection is graded "poor"', async () => {
    const room = pair();
    await room.sender.start();
    await room.deliver();
    expect(room.sender.state().latencyMs).toBeNull();
    room.phonePeers[0]!.become('connected');
    room.screenPeers[0]!.become('connected');
    await settle();
    // Round trip 40 ms, nothing from the screen yet.
    expect(room.sender.state()).toMatchObject({ latencyMs: 20 + DEVICE_DELAY_MS, grade: 'good' });
    room.timers.tick();
    await room.deliver();
    expect(room.sender.state().latencyMs).toBeGreaterThanOrEqual(20 + DEVICE_DELAY_MS);

    room.setRoundTrip(400);
    room.setJitter(200);
    for (let n = 0; n < 6; n += 1) {
      room.timers.tick();
      await room.deliver();
    }
    expect(room.sender.state()).toMatchObject({ latencyMs: 200 + 200 + DEVICE_DELAY_MS, grade: 'poor' });
  });
});

describe('M09 operator settings', () => {
  it('keeps well-formed STUN addresses only and a sane number of microphones', () => {
    expect(defaultMicrophoneConfig()).toEqual({ stunUrls: [], maxSenders: 2 });
    expect(sanitizeMicrophoneConfig({ stunUrls: ['stun:stun.example.com:3478', 'turn:relay.example.com', 'https://x', 'stun:stun.example.com:3478', 5], maxSenders: 9 })).toEqual({ stunUrls: ['stun:stun.example.com:3478'], maxSenders: 2 });
    expect(sanitizeMicrophoneConfig({ maxSenders: 4 })).toEqual({ stunUrls: [], maxSenders: 4 });
    expect(sanitizeMicrophoneConfig('x')).toEqual(defaultMicrophoneConfig());
  });
});

describe('M09 short sound packets for a small delay [F-M09-02]', () => {
  const sdp = ['v=0', 'm=audio 9 UDP/TLS/RTP/SAVPF 63 96 0', 'a=rtpmap:63 red/48000/2', 'a=rtpmap:96 opus/48000/2', 'a=fmtp:96 minptime=10;useinbandfec=1', ''].join('\r\n');

  it('asks for 10 ms packets right after the Opus line, whatever number Opus has', () => {
    expect(withShortPackets(sdp)).toContain('a=rtpmap:96 opus/48000/2\r\na=ptime:10\r\na=maxptime:10\r\na=fmtp:96');
  });

  it('leaves a description alone that has no Opus or already says how long a packet is', () => {
    const other = sdp.replace('opus', 'speex');
    expect(withShortPackets(other)).toBe(other);
    const once = withShortPackets(sdp);
    expect(withShortPackets(once)).toBe(once);
  });
});
