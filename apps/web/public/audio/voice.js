/**
 * M09 (D-249) — the two sound parts of the phone microphone that run in the browser's audio thread.
 * Plain JavaScript in `public/`, because the browser loads it as a file of its own (AudioWorklet).
 *
 * gk-voice: changes the pitch of a voice with as little delay as possible. It reads the sound a bit
 * faster or slower than it arrives; whenever it runs out of (or too far behind) the sound, it jumps
 * by a whole number of the voice's own waves, so that the joint is hard to hear. At ratio 1 it passes
 * the sound on untouched and without delay.
 */
const SIZE = 8192; // samples kept (a power of two)
const MASK = SIZE - 1;

class VoiceProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'ratio', defaultValue: 1, minValue: 0.5, maxValue: 2, automationRate: 'k-rate' },
      { name: 'robot', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.ring = new Float32Array(SIZE);
    this.write = 0;
    this.fade = Math.round(sampleRate * 0.005);
    this.minLag = Math.round(sampleRate * 0.0025);
    this.maxLag = Math.round(sampleRate * 0.014);
    this.window = Math.round(sampleRate * 0.01);
    /** How far behind the newest sample the reading point is. */
    this.delay = 8;
    /** The reading point being left during a jump. */
    this.oldDelay = 0;
    this.fading = 0;
    this.phase = 0;
  }

  at(delay) {
    const position = this.write - 1 - delay + SIZE;
    const index = Math.floor(position);
    const part = position - index;
    return this.ring[index & MASK] * (1 - part) + this.ring[(index + 1) & MASK] * part;
  }

  /** The jump (in samples) after which the sound continues most like before. `direction` 1 = further back. */
  bestLag(direction) {
    const end = this.write - 1 - Math.round(this.delay) + SIZE;
    const score = (lag, step) => {
      const shift = -direction * lag + SIZE;
      let product = 0;
      let energy = 1e-9;
      for (let n = 0; n < this.window; n += step) {
        const a = this.ring[(end - n) & MASK];
        const b = this.ring[(end - n + shift) & MASK];
        product += a * b;
        energy += b * b;
      }
      return product / Math.sqrt(energy);
    };
    let best = this.maxLag;
    let bestScore = score(best, 4);
    for (let lag = this.minLag; lag < this.maxLag; lag += 4) {
      const value = score(lag, 4);
      if (value > bestScore) {
        bestScore = value;
        best = lag;
      }
    }
    const around = best;
    bestScore = score(best, 2);
    for (let lag = Math.max(this.minLag, around - 3); lag <= Math.min(this.maxLag, around + 3); lag += 1) {
      const value = score(lag, 2);
      if (value > bestScore) {
        bestScore = value;
        best = lag;
      }
    }
    return best;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0] && inputs[0][0];
    const output = outputs[0][0];
    const ratio = parameters.ratio[0];
    const robot = parameters.robot[0] > 0.5;
    const shifting = Math.abs(ratio - 1) > 0.001;
    const nearest = this.fade * Math.max(0, ratio - 1) + 4;
    const farthest = this.maxLag + 8;
    for (let n = 0; n < output.length; n += 1) {
      const sample = input ? input[n] : 0;
      this.ring[this.write & MASK] = sample;
      this.write = (this.write + 1) % (SIZE * 1024);
      let value = sample;
      if (shifting) {
        this.delay += 1 - ratio;
        if (this.fading > 0) this.oldDelay += 1 - ratio;
        else if ((ratio > 1 && this.delay < nearest) || (ratio < 1 && this.delay > farthest)) {
          const direction = ratio > 1 ? 1 : -1;
          const lag = this.bestLag(direction);
          this.oldDelay = this.delay;
          this.delay += direction * lag;
          this.fading = this.fade;
        }
        value = this.at(this.delay);
        if (this.fading > 0) {
          const old = this.fading / this.fade;
          value = value * (1 - old) + this.at(Math.max(0, this.oldDelay)) * old;
          this.fading -= 1;
        }
      }
      if (robot) {
        value *= Math.sin(this.phase) * 1.4;
        this.phase = (this.phase + (2 * Math.PI * 55) / sampleRate) % (2 * Math.PI);
      }
      output[n] = value;
    }
    return true;
  }
}

/** gk-recorder: hands the sound of the microphone test to the page, which keeps it in memory only. */
class RecorderProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (input) this.port.postMessage(input.slice());
    return true;
  }
}

/** gk-stopwatch: what was heard, with the time of its first sample, for measuring the delay (D-252). */
class StopwatchProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (input) this.port.postMessage({ frame: currentFrame, samples: input.slice() });
    return true;
  }
}

registerProcessor('gk-stopwatch', StopwatchProcessor);
registerProcessor('gk-voice', VoiceProcessor);
registerProcessor('gk-recorder', RecorderProcessor);
