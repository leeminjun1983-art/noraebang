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

/** gk-pieces: cuts sound into numbered pieces of 10 ms for the data channel (D-257). Sound[0] is the number. */
class PiecesProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = Math.round(sampleRate / 100);
    this.piece = new Int16Array(this.size + 1);
    this.filled = 0;
    this.number = 0;
  }

  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    for (let n = 0; n < 128; n += 1) {
      this.filled += 1;
      this.piece[this.filled] = Math.max(-1, Math.min(1, input ? input[n] : 0)) * 32767;
      if (this.filled < this.size) continue;
      this.piece[0] = this.number;
      this.port.postMessage(this.piece.buffer, [this.piece.buffer]);
      this.number = (this.number + 1) & 0xffff;
      this.piece = new Int16Array(this.size + 1);
      this.filled = 0;
    }
    return true;
  }
}

/**
 * gk-player: plays those pieces as soon as it can (D-257). A little sound is kept waiting for pieces
 * that come late. When it runs out, the next wait is a bit longer; when more is waiting than was
 * needed for two seconds, the surplus is left out.
 */
const KEPT = 65536; // samples (a power of two)
class PlayerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    const ms = sampleRate / 1000;
    this.ms = ms;
    this.ring = new Float32Array(KEPT);
    this.read = 0;
    this.end = 0;
    this.last = null; // { number, index } of the newest piece
    this.target = 30 * ms;
    this.playing = false;
    this.lowest = Infinity;
    this.since = 0;
    this.level = 0; // fades in and out so that gaps do not click
    this.held = 0; // the last sample, let go slowly in a gap
    this.port.onmessage = ({ data }) => this.add(new Int16Array(data));
  }

  add(piece) {
    const size = piece.length - 1;
    const number = piece[0] & 0xffff;
    if (size < 1 || size > 2000) return;
    let index = 0;
    if (this.last) {
      const step = ((number - this.last.number + 0x8000) & 0xffff) - 0x8000;
      index = this.last.index + step;
      if (Math.abs(step) > 200) {
        this.last = null;
        index = 0;
      }
    }
    if (!this.last) {
      this.ring.fill(0);
      this.read = 0;
      this.end = 0;
      this.playing = false;
    }
    if (!this.last || index > this.last.index) this.last = { number, index };
    const start = index * size;
    if (start < this.read) return; // too late
    for (let n = 0; n < size; n += 1) this.ring[(start + n) & (KEPT - 1)] = piece[n + 1] / 32767;
    this.end = Math.max(this.end, start + size);
  }

  /** Move on to `next`; what is passed over must not be heard a round later. */
  skipTo(next) {
    for (let at = Math.max(this.read, next - KEPT); at < next; at += 1) this.ring[at & (KEPT - 1)] = 0;
    this.read = next;
  }

  process(_, outputs) {
    const output = outputs[0][0];
    const fade = 1 / (3 * this.ms);
    if (!this.playing && this.end - this.read >= this.target) {
      this.skipTo(Math.round(this.end - this.target));
      this.playing = true;
      this.level = 0;
      this.lowest = Infinity;
      this.since = 0;
    }
    if (this.playing && this.end - this.read < output.length) {
      this.playing = false;
      this.target = Math.min(150 * this.ms, this.target + 5 * this.ms);
    }
    for (let n = 0; n < output.length; n += 1) {
      if (!this.playing) {
        this.held *= 0.98;
        output[n] = this.held;
        continue;
      }
      const at = this.read & (KEPT - 1);
      this.level = Math.min(1, this.level + fade);
      this.held = this.ring[at] * this.level;
      output[n] = this.held;
      this.ring[at] = 0;
      this.read += 1;
    }
    if (this.playing) this.lowest = Math.min(this.lowest, this.end - this.read);
    this.since += output.length;
    if (this.since >= 2000 * this.ms) {
      if (this.playing && this.lowest > 8 * this.ms) {
        this.skipTo(this.read + Math.round(this.lowest - 5 * this.ms));
        this.level = 0;
        this.target = Math.max(15 * this.ms, this.target - 5 * this.ms);
      }
      this.port.postMessage(Math.round(Math.max(0, this.end - this.read) / this.ms));
      this.lowest = Infinity;
      this.since = 0;
    }
    return true;
  }
}

registerProcessor('gk-pieces', PiecesProcessor);
registerProcessor('gk-player', PlayerProcessor);
registerProcessor('gk-stopwatch', StopwatchProcessor);
registerProcessor('gk-voice', VoiceProcessor);
registerProcessor('gk-recorder', RecorderProcessor);
