import { describe, expect, it } from 'vitest';
import { PROBE_COUNT, findDelay, probeRecordSec, probeSound, probeTimes } from './echo-delay';

const RATE = 48_000;
/** What a microphone hears: the probes, late and quiet, in a room that is not silent. */
function room(delayMs: number, loudness: number, noise: number, shake = 0): Float32Array {
  const heard = new Float32Array(Math.round(RATE * probeRecordSec()));
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  for (let i = 0; i < heard.length; i += 1) heard[i] = random() * noise + Math.sin((i * 2 * Math.PI * 220) / RATE) * noise;
  const probe = probeSound(RATE);
  probeTimes().forEach((start, index) => {
    const at = Math.round((start + (delayMs + (index % 2 ? shake : 0)) / 1000) * RATE);
    for (let i = 0; i < probe.length && at + i < heard.length; i += 1) heard[at + i]! += probe[i]! * loudness;
  });
  return heard;
}

describe('M09 the real delay is heard, not guessed [F-M09-08]', () => {
  it('finds the delay of quiet probes in a noisy room, also when it wanders a little', () => {
    const clean = findDelay(room(213, 0.2, 0.02), RATE, probeTimes());
    expect(clean?.heard).toBe(PROBE_COUNT);
    expect(Math.abs(clean!.ms - 213)).toBeLessThanOrEqual(1);
    const rough = findDelay(room(320, 0.05, 0.08, 8), RATE, probeTimes());
    expect(Math.abs(rough!.ms - 324)).toBeLessThanOrEqual(6);
  });

  it('says nothing when nothing came back', () => {
    expect(findDelay(room(200, 0, 0.1), RATE, probeTimes())).toBeNull();
    expect(findDelay(new Float32Array(RATE), RATE, probeTimes())).toBeNull();
    expect(findDelay(new Float32Array(Math.round(RATE * probeRecordSec())), RATE, probeTimes())).toBeNull();
  });
});
