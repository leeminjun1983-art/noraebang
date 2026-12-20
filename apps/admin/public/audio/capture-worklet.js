// D-120: passes the shared tab's sound to the page in blocks (one channel), with the sound card's
// time of each block's first sample. Nothing is kept here; the page turns each block into
// features and drops it.
class GkCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(4096);
    this.filled = 0;
    this.start = 0;
  }

  process(inputs) {
    const channels = inputs[0];
    if (channels && channels.length > 0 && channels[0]) {
      const length = channels[0].length;
      if (this.filled === 0) this.start = currentTime;
      for (let i = 0; i < length; i += 1) {
        let sum = 0;
        for (let c = 0; c < channels.length; c += 1) sum += channels[c][i];
        this.block[this.filled] = sum / channels.length;
        this.filled += 1;
        if (this.filled === this.block.length) {
          this.port.postMessage({ start: this.start, samples: this.block }, [this.block.buffer]);
          this.block = new Float32Array(4096);
          this.filled = 0;
          this.start = currentTime + (i + 1) / sampleRate;
        }
      }
    }
    return true;
  }
}

registerProcessor('gk-capture', GkCapture);
