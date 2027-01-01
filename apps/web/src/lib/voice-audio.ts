import { MIC_ROUTES, findDelay, probeRecordSec, probeSound, probeTimes, type HeardDelay, type MicRoute } from '@gk/microphone';
import type { MicLink } from './mic-link';
import type { MicEcho, MicHold, MicPrefs, MicTone } from '@gk/user-prefs';

/**
 * D-249 — echo and voice tones of the phone microphone, made on the phone with Web Audio.
 *
 * Delay comes first: the ordinary voice never goes through here. With only an echo, the screen gets
 * the untouched microphone as before, and the echo travels beside it as a second sound. Only a
 * changed voice takes the (slightly longer) way through the effects.
 */

const WORKLET_URL = '/audio/voice.js';

const TONES: Record<MicTone, { ratio: number; robot: boolean }> = {
  original: { ratio: 1, robot: false },
  high: { ratio: 1.26, robot: false },
  low: { ratio: 0.79, robot: false },
  child: { ratio: 1.6, robot: false },
  giant: { ratio: 0.63, robot: false },
  robot: { ratio: 1, robot: true },
};

/** `level`: loudness of the first repeat; `feedback`: how much of it is left in the next one. */
const ECHOES: Record<MicEcho, { level: number; feedback: number; seconds: number }> = {
  off: { level: 0, feedback: 0, seconds: 0.16 },
  weak: { level: 0.25, feedback: 0.25, seconds: 0.16 },
  medium: { level: 0.4, feedback: 0.4, seconds: 0.19 },
  strong: { level: 0.55, feedback: 0.55, seconds: 0.22 },
  // No repeats: the screen gets the sound of a hall and nothing else (see HALL).
  hall: { level: 0, feedback: 0, seconds: 0.16 },
  hallLoud: { level: 0, feedback: 0, seconds: 0.16 },
};

/**
 * D-250 — "hall only": the voice itself is heard in the room anyway, so the screen plays only how
 * it rings. A ringing that swells up softly has no clear beginning, so its lateness is not heard as
 * a second, late voice. `riseSec` is that swelling, `ringSec` the time until it has died away (-60 dB).
 *
 * D-252 — "hall, loud": about as loud as the voice itself. Loud beginnings are held down and the
 * sustained part is brought up, and a dense first part (`body`) gives the voice its weight.
 */
interface Hall {
  riseSec: number;
  ringSec: number;
  body: number;
  bodySec: number;
  lowHz: number;
  highHz: number;
  even: boolean;
  level: number;
}
const HALLS: Partial<Record<MicEcho, Hall>> = {
  hall: { riseSec: 0.06, ringSec: 1.4, body: 0, bodySec: 1, lowHz: 220, highHz: 3600, even: false, level: 0.8 },
  hallLoud: { riseSec: 0.07, ringSec: 1.6, body: 2, bodySec: 0.7, lowHz: 160, highHz: 5000, even: true, level: 3 },
};

function hallResponse(context: BaseAudioContext, hall: Hall): AudioBuffer {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, Math.round(rate * (hall.riseSec + hall.ringSec)), rate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) {
    const at = i / rate;
    const rise = at < hall.riseSec ? Math.sin(((Math.PI / 2) * at) / hall.riseSec) ** 2 : 1;
    data[i] = (Math.random() * 2 - 1) * rise * (hall.body * 10 ** ((-3 * at) / hall.bodySec) + 10 ** ((-3 * at) / hall.ringSec));
  }
  return buffer;
}

/** The nodes of one hall, from the voice to `output`; returns where the voice goes in. */
function createHall(context: BaseAudioContext, hall: Hall, output: AudioNode): AudioNode {
  const input = new BiquadFilterNode(context, { type: 'highpass', frequency: hall.lowHz });
  let last: AudioNode = input.connect(new BiquadFilterNode(context, { type: 'lowpass', frequency: hall.highHz }));
  if (hall.even) last = last.connect(new DynamicsCompressorNode(context, { threshold: -32, knee: 12, ratio: 6, attack: 0.002, release: 0.15 }));
  last
    .connect(new ConvolverNode(context, { buffer: hallResponse(context, hall) }))
    .connect(new GainNode(context, { gain: hall.level }))
    .connect(output);
  return input;
}

interface Effects {
  /** The voice itself, with its tone. */
  voice: AudioNode;
  /** The repeats or the hall only. */
  echo: AudioNode;
  set(sound: MicPrefs): void;
}

const canUseWorklet = (): boolean => typeof AudioContext === 'function' && 'audioWorklet' in AudioContext.prototype && typeof AudioWorkletNode === 'function';

async function createEffects(context: AudioContext, input: AudioNode): Promise<Effects> {
  await context.audioWorklet.addModule(WORKLET_URL);
  const voice = new AudioWorkletNode(context, 'gk-voice', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
  const highpass = new BiquadFilterNode(context, { type: 'highpass', frequency: 180 });
  const delay = new DelayNode(context, { maxDelayTime: 1 });
  const lowpass = new BiquadFilterNode(context, { type: 'lowpass', frequency: 3800 });
  const feedback = new GainNode(context, { gain: 0 });
  const echo = new GainNode(context, { gain: 0 });
  input.connect(voice);
  voice.connect(highpass).connect(delay).connect(lowpass).connect(echo);
  lowpass.connect(feedback).connect(delay);
  const extra = new GainNode(context);
  echo.connect(extra);
  // Made and connected only when wanted: a hall is the one effect that takes real work.
  const halls = new Map<MicEcho, AudioNode>();
  let inHall: AudioNode | null = null;
  const setHall = (echoKind: MicEcho) => {
    const wanted = HALLS[echoKind];
    if (wanted && !halls.has(echoKind)) halls.set(echoKind, createHall(context, wanted, extra));
    const next = halls.get(echoKind) ?? null;
    if (next === inHall) return;
    if (inHall) voice.disconnect(inHall);
    if (next) voice.connect(next);
    inHall = next;
  };
  return {
    voice,
    echo: extra,
    set(sound) {
      const tone = TONES[sound.tone];
      voice.parameters.get('ratio')!.value = tone.ratio;
      voice.parameters.get('robot')!.value = tone.robot ? 1 : 0;
      const wanted = ECHOES[sound.echo];
      delay.delayTime.value = wanted.seconds;
      feedback.gain.value = wanted.feedback;
      echo.gain.value = wanted.level;
      setHall(sound.echo);
    },
  };
}

/** Start the context; false when the browser keeps it stopped (it must not hold the voice back). */
async function wake(context: AudioContext): Promise<boolean> {
  if (context.state !== 'running') await Promise.race([context.resume().catch(() => {}), new Promise((done) => setTimeout(done, 1_500))]);
  return (context.state as AudioContextState) === 'running';
}

const close = (context: AudioContext | null): void => {
  if (context && context.state !== 'closed') void context.close().catch(() => {});
};

// ---- While singing -------------------------------------------------------------------------------

export interface LiveVoice {
  /** Follow the sound settings; safe to call at any time. */
  apply(sound: MicPrefs): void;
  /**
   * Send known sounds instead of the voice for a few seconds and listen for them (D-252), for every way
   * the screen can play them (D-255); the fastest stays on. Null when it cannot be done here.
   */
  measure(): Promise<MeasuredDelay | null>;
  end(): void;
}

/** One way of playing on the screen (D-255) and its delay (null: not heard). */
export interface HeardRoute {
  route: MicRoute;
  heard: HeardDelay | null;
  /** What the screen says about it, for the record. */
  note: string;
}

export interface MeasuredDelay {
  /** In the order they were tried: the way in use first. */
  routes: HeardRoute[];
  /** The way that stays on. */
  route: MicRoute;
}

/** A smaller gain is not worth changing how the screen plays. */
const FASTER_MS = 10;

/** Play the tones into `target` and look for them in each of `tracks`. */
async function hearProbes(context: AudioContext, target: AudioNode, tracks: MediaStreamTrack[], count?: number): Promise<(HeardDelay | null)[]> {
  const starts = probeTimes(count);
  const seconds = probeRecordSec(count);
  const length = Math.ceil(seconds * context.sampleRate);
  const first = Math.round((context.currentTime + 0.4) * context.sampleRate);
  const recordings = tracks.map((track) => {
    const heard = new Float32Array(length);
    const ear = new AudioWorkletNode(context, 'gk-stopwatch', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
    ear.port.onmessage = ({ data }: MessageEvent<{ frame: number; samples: Float32Array }>) => {
      const at = data.frame - first;
      if (at >= 0 && at + data.samples.length <= length) heard.set(data.samples, at);
    };
    context.createMediaStreamSource(new MediaStream([track])).connect(ear).connect(context.destination); // silent
    return heard;
  });
  const sound = probeSound(context.sampleRate);
  const buffer = context.createBuffer(1, sound.length, context.sampleRate);
  buffer.getChannelData(0).set(sound);
  for (const start of starts) {
    const source = new AudioBufferSourceNode(context, { buffer });
    source.connect(target);
    source.start(first / context.sampleRate + start);
  }
  await new Promise((done) => setTimeout(done, (0.4 + seconds + 0.3) * 1000));
  return recordings.map((recording) => findDelay(recording, context.sampleRate, starts));
}

/** What the page adds by playing into a track and listening to a track is measured beside it and taken off. */
async function hearDelay(context: AudioContext, microphone: MediaStreamTrack, main: RTCRtpSender): Promise<HeardDelay | null> {
  const out = new MediaStreamAudioDestinationNode(context, { channelCount: 1 });
  const sent = out.stream.getAudioTracks()[0]!;
  await main.replaceTrack(sent);
  const [total, page] = await hearProbes(context, out, [microphone, sent]);
  await main.replaceTrack(null); // the screen is quiet until the next sound
  return total ? { ms: Math.max(0, total.ms - (page?.ms ?? 0)), heard: total.heard } : null;
}

/** The same with the sound pieces of "direct". They start where the microphone's sound would, so nothing is taken off. */
async function hearPieces(context: AudioContext, microphone: MediaStreamTrack, link: MicLink): Promise<HeardDelay | null> {
  const pieces = createPieces(context, link);
  const [total] = await hearProbes(context, pieces, [microphone]);
  pieces.disconnect();
  return total ?? null;
}

/** What goes in here is sent to the screen as numbered pieces (D-255). */
function createPieces(context: AudioContext, link: MicLink): AudioWorkletNode {
  const pieces = new AudioWorkletNode(context, 'gk-pieces', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
  pieces.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => link.sendSound(data);
  pieces.connect(context.destination); // silent; keeps it running
  return pieces;
}

/**
 * @param main carries the voice, @param side carries the echo (null where the browser has no second
 * sound). `onFallback(true)` says that the effects do not work here and the plain voice is sent.
 * @param link reaches the screen for the ways of D-255 (null where the browser has no data channels).
 * @param onReopened says that the stream has another track now.
 * @param open opens the microphone for a way of holding the phone; @param hold is the one `stream` was opened for.
 */
export function createLiveVoice(stream: MediaStream, hold: MicHold, open: (hold: MicHold) => Promise<MediaStream>, main: RTCRtpSender, side: RTCRtpSender | null, link: MicLink | null, onFallback: (fallback: boolean) => void, onReopened: () => void): LiveVoice {
  let microphone = stream.getAudioTracks()[0] ?? null;
  let wanted: MicPrefs | null = null;
  let ended = false;
  let context: AudioContext | null = null;
  let effects: { set: Effects['set']; voice: MediaStreamTrack; echo: MediaStreamTrack; direct: ((voice: boolean) => void) | null } | null = null;
  let queue = Promise.resolve();

  const plain = async () => {
    if (main.track !== microphone) await main.replaceTrack(microphone);
    if (side?.track) await side.replaceTrack(null);
  };
  const drop = () => {
    if (context) context.onstatechange = null;
    close(context);
    context = null;
    effects = null;
  };

  const follow = async () => {
    const sound = wanted;
    if (ended || !sound || !microphone) return;
    // Another way of holding the phone, or a microphone that did not come back.
    if (sound.hold !== hold || microphone.readyState === 'ended') {
      if (!(await reopen(sound.hold)) && !ended) await reopen(sound.hold === 'near' ? 'speaker' : 'near');
      if (ended) return;
    }
    const direct = link?.route() === 'direct';
    if (!direct && sound.tone === 'original' && sound.echo === 'off') {
      await plain();
      drop();
      onFallback(false);
      return;
    }
    try {
      if (!canUseWorklet()) throw new Error('no audio worklet');
      if (effects && (effects.direct !== null) !== direct) drop();
      if (!context || !effects) {
        const fresh = new AudioContext({ latencyHint: 'interactive' });
        context = fresh;
        const made = await createEffects(fresh, fresh.createMediaStreamSource(new MediaStream([microphone])));
        const voice = new MediaStreamAudioDestinationNode(fresh, { channelCount: 1 });
        const echo = new MediaStreamAudioDestinationNode(fresh, { channelCount: 1 });
        made.voice.connect(voice);
        made.echo.connect(echo);
        let gate: ((voice: boolean) => void) | null = null;
        if (direct && link) {
          const pieces = createPieces(fresh, link);
          const open = new GainNode(fresh, { gain: 0 });
          made.voice.connect(open).connect(pieces);
          made.echo.connect(pieces);
          gate = (on) => (open.gain.value = on ? 1 : 0);
          // The screen has to play the pieces at the rate they are made here.
          if ((await link.ask({ route: 'direct', rate: fresh.sampleRate, keep: false }))?.route !== 'direct') throw new Error('the screen cannot play pieces');
        }
        effects = { set: made.set, voice: voice.stream.getAudioTracks()[0]!, echo: echo.stream.getAudioTracks()[0]!, direct: gate };
        // A phone call or the system can stop the effects: the plain voice takes over until they run again.
        fresh.onstatechange = () => {
          if (!ended) run();
        };
      }
      effects.set(sound);
      if (!(await wake(context))) throw new Error('audio is held back');
      if (ended) return;
      const hallOnly = HALLS[sound.echo] !== undefined;
      if (effects.direct) {
        // The pieces carry voice and echo together; the connection's own sounds are silent.
        effects.direct(!hallOnly);
        if (main.track) await main.replaceTrack(null);
        if (side?.track) await side.replaceTrack(null);
        onFallback(false);
        return;
      }
      if (hallOnly && !side) throw new Error('no second sound');
      const echo = sound.echo === 'off' ? null : effects.echo;
      if (side && side.track !== echo) await side.replaceTrack(echo);
      const voice = hallOnly ? null : sound.tone === 'original' ? microphone : effects.voice;
      if (main.track !== voice) await main.replaceTrack(voice);
      onFallback(false);
    } catch {
      if (ended) return;
      // Nothing can be sent as pieces here: the screen goes back to the connection's own sound.
      if (direct) await link?.ask({ route: 'element', rate: 48_000, keep: false });
      await plain();
      if (!effects) drop();
      onFallback(true);
    }
  };
  /**
   * Open the microphone for the other way of holding the phone. The old one is given back first: while a phone holds it for a
   * call, a second one is no faster. The new track joins the same stream, so that muting and
   * switching off reach it.
   */
  const reopen = async (next: MicHold): Promise<boolean> => {
    const old = microphone;
    if (!old) return false;
    drop();
    old.stop();
    const fresh = (await open(next).catch(() => null))?.getAudioTracks()[0] ?? null;
    if (!fresh) return false;
    fresh.enabled = old.enabled;
    stream.removeTrack(old);
    stream.addTrack(fresh);
    microphone = fresh;
    if (ended) fresh.stop();
    else {
      hold = next;
      onReopened();
    }
    return !ended;
  };

  const measure = async (): Promise<MeasuredDelay | null> => {
    if (ended || !microphone || !canUseWorklet()) return null;
    const ears = new AudioContext({ latencyHint: 'interactive' });
    try {
      await ears.audioWorklet.addModule(WORKLET_URL);
      if (!(await wake(ears))) return null;
      if (side?.track) await side.replaceTrack(null);
      if (main.track) await main.replaceTrack(null);
      drop(); // also ends the pieces of the voice
      const routes: HeardRoute[] = [];
      const first = link?.route() ?? 'element';
      for (const route of [first, ...MIC_ROUTES.filter((other) => other !== first)]) {
        const answer = (await link?.ask({ route, rate: ears.sampleRate, keep: false })) ?? null;
        if (ended) return null;
        // A screen that does not answer, or cannot play this way, is measured only the way it is.
        if (route !== first && answer?.route !== route) continue;
        const heard = (answer?.route ?? 'element') === 'direct' && link ? await hearPieces(ears, microphone, link) : await hearDelay(ears, microphone, main);
        routes.push({ route: answer?.route ?? 'element', heard, note: answer?.note ?? 'no answer' });
        if (ended) return null;
        if (!answer) break;
      }
      const best = routes.reduce((now, other) => (other.heard && (!now.heard || other.heard.ms < now.heard.ms - FASTER_MS) ? other : now));
      const kept = await link?.ask({ route: best.route, rate: ears.sampleRate, keep: best.heard !== null });
      return { routes, route: kept?.route ?? best.route }; // `follow` goes back to the voice
    } finally {
      close(ears);
    }
  };

  function run(): void {
    queue = queue.then(follow).catch(() => {});
  }

  return {
    apply(sound) {
      wanted = { ...sound };
      run();
    },
    measure() {
      const result = queue.then(measure);
      queue = result.then(() => {}).catch(() => {});
      run(); // and back to the voice as it was set
      return result.catch(() => null);
    },
    end() {
      ended = true;
      drop();
    },
  };
}

// ---- Microphone test -----------------------------------------------------------------------------

export type MicTestStatus = 'idle' | 'starting' | 'recording' | 'ready' | 'playing';
export type MicTestProblem = 'denied' | 'no-device' | 'device' | 'quiet' | 'unavailable';
export interface MicTestState {
  status: MicTestStatus;
  problem: MicTestProblem | null;
  /** How loud the microphone is right now, 0–1. */
  level: number;
  secondsLeft: number;
}
export const MIC_TEST_IDLE: MicTestState = { status: 'idle', problem: null, level: 0, secondsLeft: 0 };
export const MIC_TEST_SECONDS = 6;
/** Below this peak nothing was said. */
const QUIET_PEAK = 0.01;

export interface MicTest {
  /** Record a few seconds (call it from a press), then play them with the current sound. */
  record(): Promise<void>;
  /** End the recording early. */
  finish(): void;
  play(): void;
  stop(): void;
  /** Change the sound; heard at once while playing, otherwise the recording is played again. */
  setSound(sound: MicPrefs): void;
  dispose(): void;
}

/**
 * Hear yourself before singing. Recorded first and played afterwards, because playing a microphone
 * through the speaker of the same phone howls. The recording stays in this page's memory.
 */
export function createMicTest(getMicrophone: () => Promise<MediaStream>, initial: MicPrefs, onChange: (state: MicTestState) => void): MicTest {
  let state = MIC_TEST_IDLE;
  let sound = { ...initial };
  let context: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let recording: AudioBuffer | null = null;
  let effects: { input: GainNode; set: Effects['set'] } | null = null;
  let source: AudioBufferSourceNode | null = null;
  let finishRecording: (() => void) | null = null;
  let disposed = false;

  const set = (patch: Partial<MicTestState>) => {
    state = { ...state, ...patch };
    if (!disposed) onChange(state);
  };
  const release = () => {
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
  };
  const silence = () => {
    if (!source) return;
    source.onended = null;
    source.stop();
    source.disconnect();
    source = null;
  };
  const play = () => {
    if (!context || !recording || !effects || disposed) return;
    silence();
    effects.set(sound);
    source = new AudioBufferSourceNode(context, { buffer: recording });
    source.connect(effects.input);
    source.onended = () => {
      source = null;
      set({ status: 'ready' });
    };
    source.start();
    set({ status: 'playing' });
  };

  return {
    async record() {
      if (state.status === 'starting' || state.status === 'recording') return;
      silence();
      if (!canUseWorklet()) {
        set({ status: 'idle', problem: 'unavailable' });
        return;
      }
      set({ status: 'starting', problem: null, level: 0, secondsLeft: MIC_TEST_SECONDS });
      // Made during the press: phones let a page play sound only then.
      const mine = (context ??= new AudioContext());
      const awake = wake(mine);
      let opened: MediaStream;
      try {
        opened = await getMicrophone();
      } catch (error) {
        const name = (error as { name?: string } | null)?.name;
        set({ status: recording ? 'ready' : 'idle', problem: name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'no-device' : 'device' });
        return;
      }
      stream = opened;
      if (disposed) {
        release();
        return;
      }
      try {
        if (!effects) {
          const input = new GainNode(mine);
          const made = await createEffects(mine, input);
          made.voice.connect(mine.destination);
          made.echo.connect(mine.destination);
          effects = { input, set: made.set };
        }
        // The microphone is open now, which is another reason for a phone to let the sound run.
        if (!(await awake) && !(await wake(mine))) throw new Error('audio is held back');
        if (disposed) return release();
        const chunks: Float32Array[] = [];
        const limit = MIC_TEST_SECONDS * mine.sampleRate;
        let length = 0;
        let peak = 0;
        let shown = 0;
        const microphone = mine.createMediaStreamSource(opened);
        const recorder = new AudioWorkletNode(mine, 'gk-recorder', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
        microphone.connect(recorder).connect(mine.destination); // its output is silent; connected so that it runs
        set({ status: 'recording' });
        await new Promise<void>((done) => {
          finishRecording = done;
          // A microphone that gives nothing at all must not leave the test waiting.
          const timer = setTimeout(done, (MIC_TEST_SECONDS + 2) * 1000);
          recorder.port.onmessage = (event: MessageEvent<Float32Array>) => {
            chunks.push(event.data);
            length += event.data.length;
            for (const sample of event.data) shown = Math.max(shown, Math.abs(sample));
            peak = Math.max(peak, shown);
            if (chunks.length % 32 === 0) {
              set({ level: Math.min(1, shown), secondsLeft: Math.max(0, Math.ceil((limit - length) / mine.sampleRate)) });
              shown = 0;
            }
            if (length >= limit) {
              clearTimeout(timer);
              done();
            }
          };
        });
        finishRecording = null;
        recorder.port.onmessage = null;
        microphone.disconnect();
        recorder.disconnect();
        release();
        if (disposed) return;
        if (length === 0 || peak < QUIET_PEAK) {
          recording = null;
          set({ status: 'idle', problem: 'quiet', level: 0 });
          return;
        }
        const buffer = mine.createBuffer(1, length, mine.sampleRate);
        const data = buffer.getChannelData(0);
        let at = 0;
        for (const chunk of chunks) {
          data.set(chunk, at);
          at += chunk.length;
        }
        recording = buffer;
        set({ level: 0 });
        play();
      } catch {
        release();
        set({ status: 'idle', problem: 'unavailable', level: 0 });
      }
    },
    finish: () => finishRecording?.(),
    play,
    stop() {
      silence();
      if (state.status === 'playing') set({ status: 'ready' });
    },
    setSound(next) {
      if (next.tone === sound.tone && next.echo === sound.echo) return;
      sound = { ...next };
      if (state.status === 'playing') effects?.set(sound);
      else if (state.status === 'ready') play();
    },
    dispose() {
      disposed = true;
      finishRecording?.();
      silence();
      release();
      close(context);
      context = null;
    },
  };
}
