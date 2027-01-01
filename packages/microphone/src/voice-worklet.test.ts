import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

/** The sound parts of `apps/web/public/audio/voice.js`, run as they are, without a browser (D-249). */
const RATE = 48_000;
type Processor = { process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean };

function load(): Map<string, new () => Processor> {
  const found = new Map<string, new () => Processor>();
  runInNewContext(readFileSync(new URL('../../../apps/web/public/audio/voice.js', import.meta.url), 'utf8'), {
    sampleRate: RATE,
    AudioWorkletProcessor: class {
      port = { postMessage: () => {} };
    },
    registerProcessor: (name: string, processor: new () => Processor) => found.set(name, processor),
  });
  return found;
}

function run(input: Float32Array, ratio: number, robot = 0): Float32Array {
  const voice = new (load().get('gk-voice')!)();
  const output = new Float32Array(input.length);
  for (let at = 0; at + 128 <= input.length; at += 128) {
    voice.process([[input.subarray(at, at + 128)]], [[output.subarray(at, at + 128)]], { ratio: Float32Array.of(ratio), robot: Float32Array.of(robot) });
  }
  return output;
}

/** A sung note: a base frequency with overtones. */
const note = (hz: number, seconds = 1) =>
  Float32Array.from({ length: Math.round((RATE * seconds) / 128) * 128 }, (_, n) => [1, 0.6, 0.4, 0.2].reduce((sum, gain, k) => sum + 0.2 * gain * Math.sin((2 * Math.PI * hz * (k + 1) * n) / RATE), 0));

/** Base frequency by autocorrelation. */
function pitch(sound: Float32Array): number {
  let best = 0;
  let bestLag = 1;
  for (let lag = Math.round(RATE / 600); lag < RATE / 60; lag += 1) {
    let sum = 0;
    for (let n = RATE / 2; n < RATE / 2 + 9_600; n += 1) sum += sound[n]! * sound[n - lag]!;
    if (sum > best * 1.02) {
      best = sum;
      bestLag = lag;
    }
  }
  return RATE / bestLag;
}

describe('M09 voice tones [F-M09-06]', () => {
  it('the ordinary voice passes untouched, without any delay', () => {
    const input = note(200);
    expect(run(input, 1)).toEqual(input);
  });

  it.each([
    [110, 1.26],
    [110, 0.79],
    [220, 1.6],
    [220, 0.63],
    [330, 1.26],
  ])('a note of %i Hz at ratio %f gets the new pitch, and stays as loud and free of clicks', (hz, ratio) => {
    const input = note(hz);
    const output = run(input, ratio);
    expect(pitch(output) / (hz * ratio)).toBeGreaterThan(0.97);
    expect(pitch(output) / (hz * ratio)).toBeLessThan(1.03);
    const loudness = (sound: Float32Array) => Math.sqrt(sound.subarray(RATE / 2).reduce((sum, value) => sum + value * value, 0) / (RATE / 2));
    expect(loudness(output) / loudness(input)).toBeGreaterThan(0.85);
    expect(loudness(output) / loudness(input)).toBeLessThan(1.15);
    const step = (sound: Float32Array) => sound.reduce((most, value, n) => (n > RATE / 2 ? Math.max(most, Math.abs(value - sound[n - 1]!)) : most), 0);
    expect(step(output)).toBeLessThan(step(input) * Math.max(1, ratio) * 1.5);
  });

  it('a changed voice starts within 20 ms', () => {
    for (const ratio of [1.26, 0.79, 1.6, 0.63]) {
      const silent = new Float32Array(RATE);
      const sung = note(200);
      const start = RATE / 2;
      silent.set(sung.subarray(0, start), start);
      const output = run(silent, ratio);
      const first = output.findIndex((value) => Math.abs(value) > 0.05);
      const heard = silent.findIndex((value) => Math.abs(value) > 0.05);
      expect(((first - heard) / RATE) * 1000, `ratio ${ratio}`).toBeLessThan(20);
    }
  });

  it('the robot changes the sound without delay, and silence stays silent', () => {
    const input = note(200);
    const output = run(input, 1, 1);
    expect(output).not.toEqual(input);
    expect(output.findIndex((value) => Math.abs(value) > 0.02)).toBeLessThan(RATE * 0.005);
    expect(run(new Float32Array(1_280), 1.6).every((value) => value === 0)).toBe(true);
  });
});
