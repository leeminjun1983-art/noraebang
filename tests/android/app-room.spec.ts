import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, startTvRoom, test } from '../support/room-pages';

/**
 * What a person does at home, from the invitation to the result: the app on the phone joins the room,
 * switches its microphone on, chooses an echo and presses the page's own "measure" button. The TV has to
 * play the tones of both microphones. An emulator hears nothing, so the delay itself is measured at home only.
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
  const heard = { loud: 0, packets: [] as number[], waitMs: [] as number[], concealed: 0 };
  const Peer = window.RTCPeerConnection;
  const peers: RTCPeerConnection[] = [];
  window.RTCPeerConnection = class extends Peer {
    constructor(configuration?: RTCConfiguration) {
      super(configuration);
      peers.push(this);
    }
  };
  setInterval(() => {
    for (const peer of peers) for (const receiver of peer.getReceivers()) for (const source of receiver.getSynchronizationSources()) heard.loud = Math.max(heard.loud, source.audioLevel ?? 0);
  }, 20);
  let before = { packets: 0, delay: 0, emitted: 0 };
  setInterval(() => {
    void peers.at(-1)?.getStats().then((report) =>
      report.forEach((one: { type: string; packetsReceived: number; jitterBufferDelay: number; jitterBufferEmittedCount: number; concealedSamples: number }) => {
        if (one.type !== 'inbound-rtp') return;
        const now = { packets: one.packetsReceived, delay: one.jitterBufferDelay, emitted: one.jitterBufferEmittedCount };
        heard.packets.push(now.packets - before.packets);
        heard.waitMs.push(Math.round((1000 * (now.delay - before.delay)) / Math.max(1, now.emitted - before.emitted)));
        heard.concealed = one.concealedSamples;
        before = now;
      }),
    );
  }, 1000);
  Object.assign(window, { heard });
}

test('at home: join, microphone on, choose an echo, one press measures both microphones [F-M09-14]', async ({ page: tv, baseURL }) => {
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
  const heard = await tv.evaluate(() => (window as unknown as { heard: { loud: number; packets: number[]; waitMs: number[]; concealed: number } }).heard);
  console.log('TRIAL on the TV', JSON.stringify(heard));
  expect(said).toContain('OK (1 test)');
  expect(heard.loud, 'the tones').toBeGreaterThan(0.1);
  // 10 ms a packet.
  expect(Math.max(...heard.packets)).toBeGreaterThan(80);
});
