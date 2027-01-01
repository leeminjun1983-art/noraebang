/* gk-ear (D-254): hands the microphone to the page in pieces of about 40 ms, for the singing score. The sound stays on this phone. */
class EarProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.piece = new Float32Array(2048);
    this.filled = 0;
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (input) {
      this.piece.set(input, this.filled);
      this.filled += input.length;
      if (this.filled >= this.piece.length) {
        this.port.postMessage(this.piece.slice());
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor('gk-ear', EarProcessor);
