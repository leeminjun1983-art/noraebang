/**
 * D-252 — the real delay of the phone microphone, heard instead of guessed: known sounds are put
 * into the microphone's connection, the screen plays them, and the phone's microphone hears them
 * come back. What is in between is the whole way a voice takes: connection, screen, loudspeaker
 * and the phone's own microphone.
 */

/** A short rising tone: easy to find again also when a song is playing. One channel, -1…1. */
export function probeSound(rate: number): Float32Array {
  const seconds = 0.08;
  const [low, high] = [500, 3000];
  const sound = new Float32Array(Math.round(rate * seconds));
  for (let i = 0; i < sound.length; i += 1) {
    const at = i / rate;
    const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (sound.length - 1));
    sound[i] = Math.sin(2 * Math.PI * (low * at + ((high - low) * at * at) / (2 * seconds))) * window * 0.7;
  }
  return sound;
}

/** How the probes are played: this many, this far apart (not quite even, so that a beat cannot pass for one). */
export const PROBE_COUNT = 6;
export const probeTimes = (count = PROBE_COUNT): number[] => Array.from({ length: count }, (_, index) => 0.3 + index * 0.75 + (index % 3) * 0.06);
/** A way back longer than this is not looked for. */
export const PROBE_LONGEST_SEC = 0.6;
/** Seconds of recording that are needed. */
export const probeRecordSec = (count = PROBE_COUNT): number => 0.3 + count * 0.75 + 0.12 + PROBE_LONGEST_SEC;

export interface HeardDelay {
  ms: number;
  /** In how many of the probes the same delay was found. */
  heard: number;
}

/** Peak against the middle of everything around it: below this a probe was not heard. */
const CLEAR = 6;
const AGREE_MS = 25;

/**
 * @param recording what the microphone heard, from the moment the probe times count from
 * @param starts when each probe was played, in seconds
 */
export function findDelay(recording: Float32Array, rate: number, starts: readonly number[]): HeardDelay | null {
  // Every second sample is enough for a sound below 3 kHz and takes a quarter of the work.
  const every = rate >= 32_000 ? 2 : 1;
  const probe = probeSound(rate).filter((_, index) => index % every === 0);
  const longest = Math.round((PROBE_LONGEST_SEC * rate) / every);
  const found: number[] = [];
  for (const start of starts) {
    const from = Math.round(start * rate);
    if (from + longest * every + probe.length * every > recording.length) continue;
    const match = new Float32Array(longest);
    let best = 0;
    for (let lag = 0; lag < longest; lag += 1) {
      let sum = 0;
      for (let i = 0; i < probe.length; i += 1) sum += probe[i]! * recording[from + (lag + i) * every]!;
      match[lag] = Math.abs(sum);
      if (match[lag]! > match[best]!) best = lag;
    }
    const middle = [...match].sort((a, b) => a - b)[longest >> 1]!;
    if (match[best]! > 0 && match[best]! > middle * CLEAR) found.push((best * every * 1000) / rate);
  }
  if (found.length === 0) return null;
  const centre = found.sort((a, b) => a - b)[found.length >> 1]!;
  const agreeing = found.filter((ms) => Math.abs(ms - centre) <= AGREE_MS);
  if (agreeing.length < Math.ceil(starts.length / 2)) return null;
  return { ms: Math.round(agreeing[agreeing.length >> 1]!), heard: agreeing.length };
}
