import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

/** `gk-pieces` and `gk-player` of `apps/web/public/audio/voice.js`, run as they are, without a browser (D-255). */
const RATE = 48_000;
const PIECE = RATE / 100;
interface Port {
  posted: unknown[];
  onmessage: ((event: { data: ArrayBuffer }) => void) | null;
  postMessage(data: unknown): void;
}
type Processor = { port: Port; process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean };

function load(name: string): Processor {
  const found = new Map<string, new () => Processor>();
  runInNewContext(readFileSync(new URL('../../../apps/web/public/audio/voice.js', import.meta.url), 'utf8'), {
    sampleRate: RATE,
    AudioWorkletProcessor: class {
      port: Port = { posted: [], onmessage: null, postMessage: (data) => void this.port.posted.push(data) };
    },
    registerProcessor: (key: string, processor: new () => Processor) => found.set(key, processor),
  });
  return new (found.get(name)!)();
}

/** Play one-second-long tone pieces; `late(i)` is how many ms piece i takes, null = lost. */
function play(seconds: number, late: (piece: number) => number | null) {
  const player = load('gk-player');
  const arrivals: { at: number; data: ArrayBuffer }[] = [];
  for (let i = 0; i < seconds * 100; i += 1) {
    const wait = late(i);
    if (wait === null) continue;
    const piece = new Int16Array(PIECE + 1);
    piece[0] = (i + 65_500) & 0xffff; // passes the end of the numbers on the way
    for (let n = 0; n < PIECE; n += 1) piece[n + 1] = Math.sin((2 * Math.PI * 300 * (i * PIECE + n)) / RATE) * 16_000;
    arrivals.push({ at: (i + 1) * 10 + wait, data: piece.buffer });
  }
  arrivals.sort((a, b) => a.at - b.at);
  const output = new Float32Array(Math.floor((seconds * RATE) / 128) * 128);
  for (let at = 0; at < output.length; at += 128) {
    while (arrivals[0] && arrivals[0].at <= (at / RATE) * 1000) player.port.onmessage!({ data: arrivals.shift()!.data });
    player.process([], [[output.subarray(at, at + 128)]]);
  }
  const loud = (from: number, to: number) => {
    let quiet = 0;
    for (let at = from * RATE; at < to * RATE; at += 240) if (Math.max(...output.subarray(at, at + 240).map(Math.abs)) < 0.2) quiet += 1;
    return 1 - quiet / (((to - from) * RATE) / 240);
  };
  return { waiting: player.port.posted as number[], loud };
}

describe('M09 the screen plays sound pieces with a short wait [F-M09-08]', () => {
  it('cuts sound into numbered pieces of 10 ms', () => {
    const pieces = load('gk-pieces');
    const input = new Float32Array(128).fill(0.5);
    for (let i = 0; i < 15; i += 1) pieces.process([[input]], [[new Float32Array(128)]]);
    const made = pieces.port.posted.map((data) => new Int16Array(data as ArrayBuffer));
    expect(made.map((piece) => [piece[0], piece.length, piece[5]])).toEqual([0, 1, 2, 3].map((number) => [number, PIECE + 1, 16_383]));
  });

  it('plays without gaps and comes down to a short wait on a calm network', () => {
    const { waiting, loud } = play(8, () => 3);
    expect(loud(1, 7.9)).toBeGreaterThan(0.98);
    expect(waiting.at(-1)).toBeLessThanOrEqual(25);
  });

  it('waits longer when pieces come late, and a lost piece is only a short gap', () => {
    let seed = 5;
    const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
    const rough = play(20, (piece) => (piece % 50 === 7 ? null : 3 + random() * 25));
    expect(rough.loud(8, 19.9)).toBeGreaterThan(0.9);
    expect(rough.waiting.at(-1)).toBeLessThanOrEqual(70);
  });

  it('a stop of the network does not leave it late for good', () => {
    // Everything of half a second arrives at once.
    const { waiting, loud } = play(12, (piece) => (piece >= 300 && piece < 350 ? (350 - piece) * 10 : 3));
    expect(waiting.at(-1)).toBeLessThanOrEqual(40);
    expect(loud(4.5, 11.9)).toBeGreaterThan(0.97);
  });
});
