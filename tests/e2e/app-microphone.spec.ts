import { readFileSync } from 'node:fs';
import { expect, joinByLink, startTvRoom, test } from '../support/room-pages';

/**
 * D-256 — the Android trial app runs `mic-shim.js` in this site and sends the microphone itself.
 * Here the site is the real one and only the app is played by a stand-in, which answers the
 * messages of the shim with a connection of the browser. When the site starts to use more of a
 * connection than the shim knows, this test says so. The app's own end is tested on an emulator
 * (.github/workflows/android.yml).
 */

test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});

const SHIM = readFileSync('apps/android/app/src/main/assets/mic-shim.js', 'utf8');

/** Runs in the page: what TvMic.java does, with the browser's own microphone and connection. */
function standInForTheApp(): void {
  const Browser = window.RTCPeerConnection;
  const openMicrophone = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  const log: string[] = [];
  let peer: RTCPeerConnection | null = null;
  const native = {
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage(text: string) {
      const message = JSON.parse(text) as { op: string; id?: number; pc: number; sdp: string; candidate: string; sdpMid: string; sdpMLineIndex: number; muted: boolean; echo: string; tone: string };
      const send = (value: object) => native.onmessage?.({ data: JSON.stringify(value) });
      const answer = (value: unknown) => send({ id: message.id, value: value ?? null, error: null });
      const run = async () => {
        log.push(message.op === 'mute' ? `mute ${message.muted}` : message.op === 'sound' ? `sound ${message.echo} ${message.tone}` : message.op);
        switch (message.op) {
          case 'permission':
            return answer(true);
          case 'create': {
            const made = new Browser();
            peer = made;
            made.onicecandidate = ({ candidate }) => candidate && send({ event: 'ice', pc: message.pc, value: candidate.toJSON() });
            made.onconnectionstatechange = () => send({ event: 'state', pc: message.pc, value: made.connectionState });
            return;
          }
          case 'offer': {
            const voice = (await openMicrophone({ audio: true })).getAudioTracks()[0]!;
            peer!.addTransceiver(voice, { direction: 'sendonly' });
            return answer((await peer!.createOffer()).sdp);
          }
          case 'local':
            return answer(await peer!.setLocalDescription({ type: 'offer', sdp: message.sdp }));
          case 'remote':
            return answer(await peer!.setRemoteDescription({ type: 'answer', sdp: message.sdp }));
          case 'ice':
            return answer(await peer!.addIceCandidate({ candidate: message.candidate, sdpMid: message.sdpMid, sdpMLineIndex: message.sdpMLineIndex }));
          case 'stats':
            return answer(0.004);
          case 'measure':
            return send({ event: 'heard', value: 'App microphone: fast 300 ms, plain 340 ms, kept fast' });
          case 'close':
            return peer!.close();
        }
      };
      void run();
    },
  };
  Object.assign(window, { NoraebangNative: native, appLog: log });
}

test('the microphone of the Android app reaches the TV of a room through the unchanged site [F-M09-14]', async ({ page: tv, openDevice, pageErrors, deviceErrors }) => {
  const invite = await startTvRoom(tv);
  const phone = await openDevice('Mina', { permissions: ['microphone'] });
  await phone.addInitScript(standInForTheApp);
  await phone.addInitScript(SHIM);
  await joinByLink(phone, invite.link, 'Mina');
  const log = () => phone.evaluate(() => (window as unknown as { appLog: string[] }).appLog);

  await phone.getByTestId('open-mic').first().click();
  await phone.getByTestId('mic-on').click();
  await phone.getByTestId('mic-confirm-start').click();
  await expect(phone.getByTestId('mic-panel')).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });
  const incoming = tv.getByTestId('mic-incoming-item');
  await expect(incoming).toHaveAttribute('data-status', 'connected');
  await expect(phone.getByTestId('mic-latency')).toHaveAttribute('data-grade', /good|fair|poor/, { timeout: 15_000 });

  // The page's own button asks the app, which alone hears the microphone; the result goes to the operator's list.
  const kept = phone.waitForRequest((request) => request.url().endsWith('/api/errors') && (request.postData() ?? '').includes('App microphone'));
  await phone.getByTestId('mic-measure').click();
  await expect.poll(log).toContain('measure');
  expect((await (await kept).response())?.ok()).toBe(true);
  await expect(phone.getByTestId('mic-heard')).toHaveAttribute('data-status', 'none');

  // What does nothing in the app is not offered.
  for (const gone of ['mic-hold', 'mic-sound-open', 'mic-sound-now']) await expect(phone.getByTestId(gone)).toBeHidden();
  await phone.getByTestId('mic-panel').screenshot({ path: '/tmp/app-panel.png' });

  await phone.getByTestId('mic-mute').click();
  await expect.poll(log).toContain('mute true');
  await phone.getByTestId('mic-mute').click();

  await phone.getByTestId('mic-off').click();
  await expect(incoming).toHaveCount(0);
  await expect.poll(log).toContain('close');
  expect(pageErrors).toEqual([]);
  expect(deviceErrors).toEqual([]);
});

test('echo and tone that the page offers reach the app once they are switched on [F-M09-14]', async ({ page: tv, openDevice }) => {
  const invite = await startTvRoom(tv);
  const phone = await openDevice('Mina', { permissions: ['microphone'] });
  await phone.addInitScript(standInForTheApp);
  await phone.addInitScript(SHIM.replace('EFFECTS = false', 'EFFECTS = true'));
  await joinByLink(phone, invite.link, 'Mina');
  const log = () => phone.evaluate(() => (window as unknown as { appLog: string[] }).appLog);
  await phone.getByTestId('open-mic').first().click();
  // Echo and tone are chosen in the page and made by the app; what cannot work in the app is not offered.
  await expect(phone.getByTestId('mic-hold')).toBeHidden();
  await phone.getByTestId('mic-sound-open').click();
  await phone.getByTestId('mic-echo').locator('[data-value="strong"]').click();
  await expect.poll(log).toContain('sound strong original');
  await phone.getByTestId('mic-echo').locator('[data-value="off"]').click();
  await phone.getByTestId('mic-tone').locator('[data-value="child"]').click();
  await expect.poll(async () => (await log()).at(-1)).toBe('sound off child');
  for (const gone of ['mic-sound-hold', 'mic-sound-live', 'mic-test']) await expect(phone.getByTestId(gone)).toBeHidden();
  await phone.keyboard.press('Escape');
  await expect(phone.getByTestId('mic-echo')).toBeHidden();
});
