import type { PathNote } from '@gk/microphone';
import type { ShowTimes } from '@/lib/score-show';

/** D-254 — the sound of the score, made here from plain tones: nothing is copied from a real machine. */
export function playShowSound(path: readonly PathNote[], tier: number, { hit, sheet }: ShowTimes): () => void {
  if (typeof AudioContext !== 'function') return () => {};
  const context = new AudioContext();
  const start = context.currentTime + 0.05;
  const out = new GainNode(context, { gain: 0.5 });
  out.connect(context.destination);

  const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
  const tone = (note: number, at: number, seconds: number, level = 0.15, type: OscillatorType = 'triangle') => {
    const wave = new OscillatorNode(context, { type, frequency: hz(note) });
    const loud = new GainNode(context, { gain: 0 });
    loud.gain.setValueAtTime(0, start + at);
    loud.gain.linearRampToValueAtTime(level, start + at + 0.015);
    loud.gain.exponentialRampToValueAtTime(0.001, start + at + seconds);
    wave.connect(loud).connect(out);
    wave.start(start + at);
    wave.stop(start + at + seconds + 0.05);
  };
  const hiss = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const data = hiss.getChannelData(0);
  for (let n = 0; n < data.length; n += 1) data[n] = Math.random() * 2 - 1;
  const noise = (at: number, seconds: number, level: number, frequency: number) => {
    const source = new AudioBufferSourceNode(context, { buffer: hiss });
    const loud = new GainNode(context, { gain: level });
    loud.gain.setValueAtTime(level, start + at);
    loud.gain.exponentialRampToValueAtTime(0.001, start + at + seconds);
    source.connect(new BiquadFilterNode(context, { type: 'bandpass', frequency })).connect(loud).connect(out);
    source.start(start + at, Math.random(), seconds);
  };

  if (tier === 0) {
    tone(64, 0.1, 0.4);
    tone(60, 0.4, 0.7);
  } else {
    if (hit > 0) {
      // The tune just sung, small and high.
      const some = path.filter((_, n) => n % Math.max(1, Math.ceil(path.length / 24)) === 0);
      some.forEach(([, , note], n) => tone(Math.round(note) + 12, (n / some.length) * 2.1, 0.5, 0.07, 'sine'));
      for (let n = 0; n < 16; n += 1) tone(72 + [0, 2, 4, 7, 9][n % 5]! + 12 * Math.floor(n / 5), 2.4 + n * 0.055, 0.5, 0.035, 'sine');
      for (let at = 3.7; at < hit - 0.38; at += 0.055) noise(at, 0.06, 0.1 + (0.3 * (at - 3.7)) / (hit - 4), 1700);
      tone(89, hit - 1.2, 0.12, 0.08, 'square');
    }
    noise(hit, 1.6, 0.6, 5000);
    tone(35, hit, 0.8, 0.6, 'sine');
    const chords = [[60, 64, 67], [65, 69, 72], [67, 71, 74], [72, 76, 79]];
    const fanfares: [number, number, number][][] = [
      [[0, 0, 0.3], [1, 0.35, 1.1]],
      [[0, 0, 0.3], [2, 0.32, 0.3], [3, 0.65, 1.2]],
      [[0, 0, 0.16], [0, 0.18, 0.16], [0, 0.36, 0.3], [1, 0.6, 0.3], [3, 0.9, 1.8]],
      [[0, 0, 0.16], [0, 0.18, 0.16], [0, 0.36, 0.3], [1, 0.6, 0.3], [2, 0.9, 0.3], [3, 1.2, 0.16], [3, 1.4, 0.16], [3, 1.6, 2.8]],
    ];
    for (const [chord, at, seconds] of fanfares[tier - 1]!) {
      for (const note of chords[chord]!) {
        tone(note, hit + at, seconds, 0.1, 'sawtooth');
        tone(note + 12, hit + at, seconds, 0.05, 'square');
      }
      tone(chords[chord]![0]! - 24, hit + at, seconds, 0.2);
    }
    // Hands clapping: more of them for more points.
    for (let n = 0; n < tier * tier * 20; n += 1) noise(hit + 0.25 + Math.random() * (1 + tier * 0.8), 0.035, 0.07 + Math.random() * 0.08, 900 + Math.random() * 1500);
    if (tier === 4) for (let n = 0; n < 20; n += 1) tone(84 + [0, 4, 7, 12][n % 4]!, hit + 1.7 + n * 0.09, 0.5, 0.05, 'sine');
    if (sheet > hit) [72, 76, 79, 84].forEach((note, n) => tone(note, sheet + 0.25 + n * 0.15, 0.5, 0.08, 'sine'));
  }
  return () => {
    if (context.state !== 'closed') void context.close().catch(() => {});
  };
}
