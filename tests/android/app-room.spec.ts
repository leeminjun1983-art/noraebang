import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, startTvRoom, test } from '../support/room-pages';

/**
 * What a person does at home, from the invitation to the result: the app on the phone joins the room,
 * switches its microphone on and presses the page's own "measure" button. The TV has to play the tones
 * in each of its three ways. An emulator hears nothing, so the delay itself is measured at home only.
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

/** Runs in the TV page: how loud each way of playing was. The graphs are listed in the order they were made. */
function listenToTheScreen(): void {
  const loud = { element: 0, graphs: [] as number[] };
  const Plain = window.AudioContext;
  const graphs: { analyser: AnalyserNode; at: number }[] = [];
  const connect = AudioNode.prototype.connect as (this: AudioNode, ...to: unknown[]) => unknown;
  AudioNode.prototype.connect = function (this: AudioNode, ...to: unknown[]) {
    if (to[0] instanceof AudioDestinationNode) {
      const analyser = new AnalyserNode(this.context, { fftSize: 2048 });
      connect.call(this, analyser);
      graphs.push({ analyser, at: loud.graphs.push(0) - 1 });
    }
    return connect.call(this, ...to);
  } as typeof AudioNode.prototype.connect;
  const Peer = window.RTCPeerConnection;
  const peers: RTCPeerConnection[] = [];
  const players: HTMLAudioElement[] = [];
  window.RTCPeerConnection = class extends Peer {
    constructor(configuration?: RTCConfiguration) {
      super(configuration);
      peers.push(this);
    }
  };
  const Player = window.Audio;
  window.Audio = class extends Player {
    constructor(source?: string) {
      super(source);
      players.push(this);
    }
  };
  const data = new Float32Array(2048);
  setInterval(() => {
    for (const { analyser, at } of graphs) {
      analyser.getFloatTimeDomainData(data);
      loud.graphs[at] = data.reduce((most, one) => Math.max(most, Math.abs(one)), loud.graphs[at]!);
    }
    if (players.some((player) => player.srcObject && !player.muted && !player.paused)) {
      for (const peer of peers) for (const receiver of peer.getReceivers()) for (const source of receiver.getSynchronizationSources()) loud.element = Math.max(loud.element, source.audioLevel ?? 0);
    }
  }, 20);
  Object.assign(window, { loud, Plain });
}

test('at home: join, microphone on, one press measures all three ways the TV can play [F-M09-14]', async ({ page: tv, baseURL }) => {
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
  const loud = await tv.evaluate(() => (window as unknown as { loud: { element: number; graphs: number[] } }).loud);
  console.log('TRIAL loudness on the TV', JSON.stringify(loud));
  expect(said).toContain('OK (1 test)');
  expect(loud.element, 'the ordinary player').toBeGreaterThan(0.1);
  expect(loud.graphs[0], 'the audio graph').toBeGreaterThan(0.1);
  expect(loud.graphs[1], 'the sound pieces').toBeGreaterThan(0.1);
});
