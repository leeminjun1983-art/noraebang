/** D-259 — keeps the voice of a phone from getting later and later on this screen (`public/audio/late.js`). */

interface EncodedReceiver extends RTCRtpReceiver {
  createEncodedStreams(): { readable: ReadableStream; writable: WritableStream };
}

let worker: Worker | null = null;
let ready = false;

/** Load it before a phone connects. Without it, or in a browser that cannot do it, sound plays as before. */
export function prepareLate(): void {
  if (worker || typeof Worker !== 'function' || typeof RTCRtpReceiver !== 'function' || !('createEncodedStreams' in RTCRtpReceiver.prototype)) return;
  try {
    worker = new Worker('/audio/late.js');
    worker.onmessage = () => void (ready = true);
  } catch {
    // plays as before
  }
}

/** What a connection needs so that `leaveOutLate` can be used for each of its sounds; it must be then. */
export function lateConfiguration(): RTCConfiguration | null {
  return ready ? ({ encodedInsertableStreams: true } as RTCConfiguration) : null;
}

export function leaveOutLate(receiver: RTCRtpReceiver): void {
  const { readable, writable } = (receiver as EncodedReceiver).createEncodedStreams();
  worker!.postMessage({ readable, writable }, [readable, writable]);
}
