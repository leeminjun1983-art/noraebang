/**
 * M09 (D-259) — leaves out what of a phone microphone arrives too late, before the browser keeps it.
 *
 * When the Wi-Fi holds the sound for a moment and then hands it over all at once, the browser plays all
 * of it, late, and from then on waits that much longer for everything: the voice was 150 ms later for
 * half a minute. What is late is a hole either way; without it the wait stays as it was.
 *
 * Plain JavaScript in `public/`, because the browser loads it as a file of its own (Worker): in the
 * page itself every busy moment of the page would hold the sound.
 */
const MOST_LATE_MS = 80; // the browser waits about this long on an ordinary home network
const GIVE_IN_MS = 300; // late for longer than this: the way itself has become longer
const DRIFT_MS = 0.002; // two clocks never run alike: what counts as "on time" follows slowly

/** Tells for each piece (its time in samples of 48 kHz, and when it came, in ms) whether it is worth playing. */
function createJudge() {
  let last = null;
  let media = 0;
  let onTime = null;
  let lateSince = null;
  return (timestamp, now) => {
    if (last !== null) media += ((timestamp - last) | 0) / 48; // the counter starts over at 2^32
    last = timestamp;
    const came = now - media;
    onTime = onTime === null || came < onTime ? came : onTime + DRIFT_MS;
    if (came - onTime > MOST_LATE_MS) {
      lateSince ??= now;
      if (now - lateSince < GIVE_IN_MS) return false;
      onTime = came;
    }
    lateSince = null;
    return true;
  };
}

onmessage = ({ data: { readable, writable } }) => {
  const worthPlaying = createJudge();
  const check = new TransformStream({
    transform(piece, next) {
      if (worthPlaying(piece.timestamp, performance.now())) next.enqueue(piece);
    },
  });
  readable
    .pipeThrough(check)
    .pipeTo(writable)
    .catch(() => {}); // the microphone is off
};
postMessage('ready');
