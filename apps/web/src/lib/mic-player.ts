import { ROUTE_CHANNEL, SOUND_CHANNEL, isMicRoute, readRouteRequest, type MicRoute, type RouteAnswer, type RouteRequest } from '@gk/microphone';

/** The screen's end of a phone microphone: it plays the voice in one of the ways of D-257. */
export interface MicPlayer {
  /** A sound of the connection: the voice first, then its echo (D-249). */
  addTrack(track: MediaStreamTrack): void;
  addChannel(channel: RTCDataChannel): void;
  setVolume(volume: number): void;
  /** Start what the browser held back; rejects when it still does. */
  start(): Promise<void>;
  /** How long the pieces of "direct" wait, in ms; null in the other ways. */
  waitingMs(): number | null;
  end(): void;
}

const WORKLET_URL = '/audio/voice.js';
const KEPT_ROUTE = 'gk.mic.route';

/** This screen's way from the last measurement. Nothing else is stored; a browser without storage starts over. */
function keptRoute(): MicRoute {
  try {
    const value = localStorage.getItem(KEPT_ROUTE);
    return isMicRoute(value) ? value : 'element';
  } catch {
    return 'element';
  }
}
function keepRoute(route: MicRoute): void {
  try {
    localStorage.setItem(KEPT_ROUTE, route);
  } catch {
    // measured again next time
  }
}

/** The graph of one way; gone when the way changes. */
interface Graph {
  context: AudioContext;
  gain: GainNode;
  add(track: MediaStreamTrack): void;
  sound(piece: ArrayBuffer): void;
  waitingMs: number | null;
}

async function createGraph(route: 'context' | 'direct', rate: number, volume: number): Promise<Graph> {
  const context = new AudioContext(route === 'direct' ? { latencyHint: 'interactive', sampleRate: rate } : { latencyHint: 'interactive' });
  try {
    if (context.state !== 'running') await Promise.race([context.resume(), new Promise((done) => setTimeout(done, 1_500))]);
    if ((context.state as AudioContextState) !== 'running') throw new Error('sound is held back');
    const gain = new GainNode(context, { gain: volume });
    gain.connect(context.destination);
    const graph: Graph = { context, gain, add: () => {}, sound: () => {}, waitingMs: null };
    if (route === 'context') {
      graph.add = (track) => void context.createMediaStreamSource(new MediaStream([track])).connect(gain);
    } else {
      await context.audioWorklet.addModule(WORKLET_URL);
      const player = new AudioWorkletNode(context, 'gk-player', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
      player.port.onmessage = ({ data }: MessageEvent<number>) => void (graph.waitingMs = data);
      player.connect(gain);
      graph.sound = (piece) => player.port.postMessage(piece, [piece]);
    }
    return graph;
  } catch (error) {
    void context.close().catch(() => {});
    throw error;
  }
}

const system = (): string => /Tizen [\d.]+|Web0S|Android [\d.]+/.exec(navigator.userAgent)?.[0] ?? 'other';

export function createMicPlayer(volume: number): MicPlayer {
  const elements: HTMLAudioElement[] = [];
  const tracks: MediaStreamTrack[] = [];
  let route: MicRoute = 'element';
  let graph: Graph | null = null;
  let ended = false;
  let queue = Promise.resolve();

  const use = async (wanted: MicRoute, rate: number) => {
    if (ended) return;
    const old = graph;
    graph = null;
    route = 'element';
    if (old) await old.context.close().catch(() => {});
    if (wanted !== 'element') {
      const fresh = await createGraph(wanted, rate, volume).catch(() => null);
      if (ended) {
        void fresh?.context.close().catch(() => {});
        return;
      }
      if (fresh) {
        tracks.forEach((track) => fresh.add(track));
        graph = fresh;
        route = wanted;
      }
    }
    // The element goes on without sound: some browsers hand a connection's sound to the graph only then.
    elements.forEach((audio) => (audio.muted = route !== 'element'));
  };
  const note = () => {
    const ms = (seconds: number | undefined) => (typeof seconds === 'number' ? String(Math.round(seconds * 1000)) : '-');
    return `${system()}${graph ? ` base ${ms(graph.context.baseLatency)} out ${ms(graph.context.outputLatency)} rate ${graph.context.sampleRate}` : ''}`;
  };

  return {
    addTrack(track) {
      const audio = new Audio();
      audio.autoplay = true;
      audio.volume = volume;
      audio.muted = route !== 'element';
      audio.srcObject = new MediaStream([track]);
      elements.push(audio);
      tracks.push(track);
      graph?.add(track);
    },
    addChannel(channel) {
      if (channel.label === SOUND_CHANNEL) {
        channel.binaryType = 'arraybuffer';
        channel.onmessage = ({ data }: MessageEvent<unknown>) => {
          if (data instanceof ArrayBuffer) graph?.sound(data);
        };
        return;
      }
      if (channel.label !== ROUTE_CHANNEL) return;
      const change = (request: RouteRequest) => {
        queue = queue
          .then(async () => {
            await use(request.route, request.rate);
            if (ended) return;
            if (request.keep) keepRoute(route);
            if (channel.readyState === 'open') channel.send(JSON.stringify({ route, note: note() } satisfies RouteAnswer));
          })
          .catch(() => {});
      };
      channel.onmessage = ({ data }: MessageEvent<unknown>) => {
        const request = readRouteRequest(data);
        if (request) change(request);
      };
      // The phone is told how this screen plays; for "direct" it answers with the rate of its sound.
      const greet = () => change({ route: keptRoute(), rate: 48_000, keep: false });
      if (channel.readyState === 'open') greet();
      else channel.onopen = greet;
    },
    setVolume(value) {
      volume = value;
      elements.forEach((audio) => (audio.volume = value));
      if (graph) graph.gain.gain.value = value;
    },
    async start() {
      const [main, ...others] = elements;
      others.forEach((audio) => void audio.play().catch(() => {})); // silent most of the time
      if (graph && graph.context.state !== 'running') void graph.context.resume().catch(() => {});
      await main?.play();
    },
    waitingMs: () => graph?.waitingMs ?? null,
    end() {
      ended = true;
      for (const audio of elements) {
        audio.pause();
        audio.srcObject = null;
      }
      void graph?.context.close().catch(() => {});
      graph = null;
    },
  };
}
