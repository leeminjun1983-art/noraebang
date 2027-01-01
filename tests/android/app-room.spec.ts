import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, startTvRoom, test } from '../support/room-pages';

/**
 * What a person does at home, from the invitation to the result: the app on the phone joins the room,
 * switches its microphone on, chooses every echo, sings and presses the page's own "measure"
 * button. The TV has to ring as chosen and to play the tones. An emulator hears nothing, so the delay itself is measured at home only.
 */

const adb = promisify(execFile);

test.use({
  launchOptions: {
    args: [
      '--autoplay-policy=no-user-gesture-required',
      // The emulator cannot look up the made-up names that hide a browser's address.
      '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
  },
});

/** Runs in the TV page: how loud the voice was, and how evenly and how late its packets were played. */
function listenToTheScreen(): void {
  const heard = { loud: 0, packets: [] as number[], waitMs: [] as number[], concealed: 0, codec: '', bytes: 0, sung: [] as { ms: number; loud: number }[] };
  const Peer = window.RTCPeerConnection;
  const peers: RTCPeerConnection[] = [];
  window.RTCPeerConnection = class extends Peer {
    constructor(configuration?: RTCConfiguration) {
      super(configuration);
      peers.push(this);
    }
  };
  let from = 0;
  let last = 0;
  let loudest = 0;
  setInterval(() => {
    // One entry for everything that sounds without a pause of half a second.
    const level = Math.max(0, ...peers.flatMap((peer) => peer.getReceivers()).flatMap((receiver) => receiver.getSynchronizationSources().map((source) => source.audioLevel ?? 0)));
    const now = performance.now();
    if (level > 0.002) {
      from ||= now;
      last = now;
      loudest = Math.max(loudest, level);
    } else if (from && now - last > 500) {
      heard.sung.push({ ms: Math.round(last - from), loud: Number(loudest.toFixed(2)) });
      from = loudest = 0;
    }
  }, 20);
  setInterval(() => {
    for (const peer of peers) for (const receiver of peer.getReceivers()) for (const source of receiver.getSynchronizationSources()) heard.loud = Math.max(heard.loud, source.audioLevel ?? 0);
  }, 20);
  let before = { packets: 0, delay: 0, emitted: 0 };
  setInterval(() => {
    void peers.at(-1)?.getStats().then((report) =>
      report.forEach((one: { type: string; packetsReceived: number; jitterBufferDelay: number; jitterBufferEmittedCount: number; concealedSamples: number; bytesReceived: number }) => {
        if (one.type !== 'inbound-rtp') return;
        const now = { packets: one.packetsReceived, delay: one.jitterBufferDelay, emitted: one.jitterBufferEmittedCount };
        heard.packets.push(now.packets - before.packets);
        heard.waitMs.push(Math.round((1000 * (now.delay - before.delay)) / Math.max(1, now.emitted - before.emitted)));
        // The report names what is inside (opus); the first type of the answer is what is really sent.
        const sdp = peers.at(-1)?.currentLocalDescription?.sdp ?? '';
        heard.codec = new RegExp(`^a=rtpmap:${/^m=audio \d+ \S+ (\d+)/m.exec(sdp)?.[1]} ([^/\r\n]+)`, 'm').exec(sdp)?.[1] ?? '';
        heard.bytes = Math.round(one.bytesReceived / one.packetsReceived);
        heard.concealed = one.concealedSamples;
        before = now;
      }),
    );
  }, 1000);
  Object.assign(window, { heard });
}

test('at home: join, microphone on, choose an echo, sing, measure [F-M09-14]', async ({ page: tv, baseURL }) => {
  await tv.addInitScript(listenToTheScreen);
  const invite = await startTvRoom(tv);
  const site = new URL(baseURL!);
  execFileSync('adb', ['reverse', `tcp:${site.port}`, `tcp:${site.port}`]);

  const link = new URL(invite.link);
  const phone = adb('adb', ['shell', 'am', 'instrument', '-w', '-e', 'class', 'app.noraebang.trial.RoomTest', '-e', 'site', site.origin, '-e', 'invite', `'${link.pathname}${link.search}${link.hash}'`, 'app.noraebang.trial.test/androidx.test.runner.AndroidJUnitRunner'], { timeout: 200_000 });
  const done = phone.then(
    ({ stdout }) => stdout,
    (error: Error) => String(error),
  );
  await expect(tv.getByTestId('mic-incoming-item')).toHaveAttribute('data-status', 'connected', { timeout: 100_000 });
  const said = await done;
  console.log(said);
  const heard = await tv.evaluate(() => (window as unknown as { heard: { loud: number; packets: number[]; waitMs: number[]; concealed: number; codec: string; sung: { ms: number; loud: number }[] } }).heard);
  console.log('TRIAL on the TV', JSON.stringify(heard));
  expect(said).toContain('OK (1 test)');
  expect(heard.loud, 'the tones').toBeGreaterThan(0.1);
  const [off, weak, medium, strong, hall, hallLoud, offAgain] = heard.sung.map(({ ms }) => ms);
  expect(off, 'without an echo only the voice').toBeLessThan(600);
  expect(offAgain, 'switched off again').toBeLessThan(600);
  expect(weak).toBeGreaterThan(off!);
  expect(medium).toBeGreaterThan(weak!);
  expect(strong).toBeGreaterThan(medium!);
  for (const ringing of [hall, hallLoud]) expect(ringing).toBeGreaterThan(700);
  expect(heard.codec, 'every piece is sent twice').toBe('red');
  // 10 ms a packet.
  expect(Math.max(...heard.packets)).toBeGreaterThan(80);
});
