/** D-254 — the microphone's sound for the singing score. It is heard in this page only: never kept, never sent. */
export interface Ear {
  close(): void;
}

/** Listen to a microphone that is already open. Throws where the browser cannot. */
export async function openEar(stream: MediaStream, onSound: (samples: Float32Array, sampleRate: number) => void): Promise<Ear> {
  const context = new AudioContext();
  try {
    await context.audioWorklet.addModule('/audio/ear.js');
    const ear = new AudioWorkletNode(context, 'gk-ear', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
    ear.port.onmessage = ({ data }: MessageEvent<Float32Array>) => onSound(data, context.sampleRate);
    context.createMediaStreamSource(stream).connect(ear).connect(context.destination); // silent; connected so that it runs
    // A phone call stops the sound of a page; go on when it is over.
    context.onstatechange = () => {
      if (context.state !== 'running' && context.state !== 'closed') void context.resume().catch(() => {});
    };
    void context.resume().catch(() => {});
    return {
      close: () => {
        context.onstatechange = null;
        ear.port.onmessage = null;
        if (context.state !== 'closed') void context.close().catch(() => {});
      },
    };
  } catch (error) {
    void context.close().catch(() => {});
    throw error;
  }
}
