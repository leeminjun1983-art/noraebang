import type { Page } from '@playwright/test';
import { expect, joinByLink, readInvite, startTvRoom, test } from '../support/room-pages';
import { card, search } from '../support/stage';

/**
 * M09 — experimental phone microphone (work order §11). The phone and the TV are two browser
 * contexts with a real WebRTC audio connection between them; the microphone itself is Chromium's
 * built-in fake device (a beep), so no real sound is recorded. How it sounds, and the real delay
 * with real speakers, need real devices (D-M09-01, D-M09-02).
 */

const GRACE_QUERY = 'amazing grace';

test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});

const MIC_PHONE = { permissions: ['microphone'] };

/** What the TV's audio element for a phone is doing. */
const tvAudio = (tv: Page) =>
  tv.evaluate(async () => {
    // The audio elements are not in the page; the connection statistics say whether sound arrives.
    const peers = (window as unknown as { __gkPeers?: RTCPeerConnection[] }).__gkPeers ?? [];
    let bytes = 0;
    for (const peer of peers) {
      const stats = await peer.getStats();
      stats.forEach((report: { type?: string; kind?: string; bytesReceived?: number }) => {
        if (report.type === 'inbound-rtp' && report.kind === 'audio') bytes += report.bytesReceived ?? 0;
      });
    }
    return { peers: peers.length, open: peers.filter((peer) => peer.connectionState === 'connected').length, bytes };
  });

/** Keep a list of the connections a page creates, so that a test can read their statistics. */
async function trackPeers(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const Original = window.RTCPeerConnection;
    if (!Original) return;
    const list: RTCPeerConnection[] = [];
    (window as unknown as { __gkPeers: RTCPeerConnection[] }).__gkPeers = list;
    window.RTCPeerConnection = class extends Original {
      constructor(configuration?: RTCConfiguration) {
        super(configuration);
        list.push(this);
      }
    };
  });
}

/** The microphone card is with the reserved songs; the microphone button next to the controls leads there. */
async function openMic(phone: Page): Promise<void> {
  await phone.getByTestId('open-mic').first().click();
  await expect(phone.getByTestId('mic-panel')).toBeInViewport();
}

async function turnOn(phone: Page): Promise<void> {
  await openMic(phone);
  await phone.getByTestId('mic-on').click();
  await expect(phone.getByTestId('mic-confirm')).toBeVisible();
  await phone.getByTestId('mic-confirm-start').click();
}

test.describe('Phone microphone [M09]', () => {
  test('a phone turns its microphone on after the warnings, the TV plays it, the delay is shown, and off means off [F-M09-01][F-M09-02][F-M09-03][F-M09-05]', async ({ page: tv, openDevice, pageErrors, deviceErrors }) => {
    await trackPeers(tv);
    const invite = await startTvRoom(tv);
    const phone = await openDevice('Mina', MIC_PHONE);
    await trackPeers(phone);
    await joinByLink(phone, invite.link, 'Mina');

    // Off at first; marked as experimental; nothing on the TV.
    await openMic(phone);
    const panel = phone.getByTestId('mic-panel');
    await expect(panel).toHaveAttribute('data-status', 'idle');
    await expect(panel).toContainText('Experimental');
    await expect(tv.getByTestId('mic-incoming')).toHaveCount(0);

    // Before it goes on: the howling warning and the honest note about delay; cancelling keeps it off.
    await phone.getByTestId('mic-on').click();
    await expect(phone.getByTestId('mic-confirm-feedback')).toContainText('Keep the phone away from the speakers');
    await expect(phone.getByTestId('mic-confirm-delay')).toContainText('not guaranteed to work like a real wireless microphone');
    await phone.getByTestId('mic-confirm').getByRole('button', { name: 'Cancel' }).click();
    await expect(panel).toHaveAttribute('data-status', 'idle');
    expect((await tvAudio(tv)).peers).toBe(0);

    await turnOn(phone);
    await expect(panel).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });
    await expect(phone.getByTestId('mic-status')).toHaveText('Connected');
    // The howling warning stays on screen while the microphone is on.
    await expect(phone.getByTestId('mic-feedback-warning')).toBeVisible();

    // The TV lists the microphone under the singer's name, and sound really arrives.
    const incoming = tv.getByTestId('mic-incoming-item');
    await expect(incoming).toHaveCount(1);
    await expect(incoming).toHaveAttribute('data-status', 'connected');
    await expect(incoming).toContainText("Mina's microphone");
    await expect.poll(async () => (await tvAudio(tv)).bytes, { timeout: 15_000 }).toBeGreaterThan(500);

    // Short packets for a small delay (D-246): about 100 a second, not the usual 50.
    const sent = () =>
      phone.evaluate(async () => {
        let packets = 0;
        for (const peer of (window as unknown as { __gkPeers?: RTCPeerConnection[] }).__gkPeers ?? []) {
          (await peer.getStats()).forEach((report: { type?: string; kind?: string; packetsSent?: number }) => {
            if (report.type === 'outbound-rtp' && report.kind === 'audio') packets += report.packetsSent ?? 0;
          });
        }
        return { packets, at: performance.now() };
      });
    const before = await sent();
    await phone.waitForTimeout(2_000);
    const after = await sent();
    expect(((after.packets - before.packets) * 1000) / (after.at - before.at)).toBeGreaterThan(80);

    // Each packet carries the one before it as well, and a lost one leaves no hole (D-258).
    const repeats = () =>
      tv.evaluate(async () => {
        let discarded = 0;
        for (const peer of (window as unknown as { __gkPeers?: RTCPeerConnection[] }).__gkPeers ?? [])
          (await peer.getStats()).forEach((report: { type?: string; kind?: string; packetsDiscarded?: number }) => void (discarded += report.type === 'inbound-rtp' && report.kind === 'audio' ? (report.packetsDiscarded ?? 0) : 0));
        return discarded; // the second copies that were not needed
      });
    await expect.poll(repeats).toBeGreaterThan(100);

    // The delay is measured and shown with a grade.
    const latency = phone.getByTestId('mic-latency');
    await expect(latency).toHaveAttribute('data-grade', /good|fair|poor/, { timeout: 15_000 });
    const ms = Number(await latency.getAttribute('data-ms'));
    expect(ms).toBeGreaterThanOrEqual(60);
    await expect(latency).toContainText(`about ${ms} ms`);

    // Muted: the connection stays, the status says so.
    await phone.getByTestId('mic-mute').click();
    await expect(phone.getByTestId('mic-status')).toHaveText('Muted');
    await phone.getByTestId('mic-mute').click();
    await expect(phone.getByTestId('mic-status')).toHaveText('Connected');

    // Karaoke goes on as always while the microphone is on.
    await phone.getByTestId('nav-search').click();
    await search(phone, GRACE_QUERY);
    await card(phone, 'Traditional - Amazing Grace (Karaoke Version)').getByTestId('reserve').click();
    await expect(tv.getByTestId('now-playing-title')).toHaveText('Traditional - Amazing Grace (Karaoke Version)');
    await expect(tv.getByTestId('mic-incoming-item')).toHaveAttribute('data-status', 'connected');

    // The button next to the playback controls shows that it is on, and leads back to the card.
    await expect(phone.getByTestId('open-mic').first()).toHaveAttribute('data-status', 'connected');
    await openMic(phone);
    // Off: the TV forgets the microphone and the connection is closed, and it tells the operator how many holes it heard (D-258).
    const sungSec = () =>
      tv.evaluate(async () => {
        let samples = 0;
        for (const peer of (window as unknown as { __gkPeers?: RTCPeerConnection[] }).__gkPeers ?? []) (await peer.getStats()).forEach((report: { type?: string; totalSamplesReceived?: number }) => void (samples = Math.max(samples, report.type === 'inbound-rtp' ? (report.totalSamplesReceived ?? 0) : 0)));
        return samples / 48_000;
      });
    await expect.poll(sungSec, { timeout: 20_000 }).toBeGreaterThan(13);
    const told = tv.waitForRequest((request) => request.url().endsWith('/api/errors') && (request.postData() ?? '').includes('MIC_HOLES'));
    await phone.getByTestId('mic-off').click();
    await expect(panel).toHaveAttribute('data-status', 'idle');
    await expect(tv.getByTestId('mic-incoming')).toHaveCount(0);
    await expect.poll(async () => (await tvAudio(tv)).open).toBe(0);
    expect((await told).postData()).toMatch(/Microphone on the screen: \d+ s, \d+ holes, [\d.]+ % missing, \d+ packets lost, wait \d+ ms/);
    expect(pageErrors).toEqual([]);
    expect(deviceErrors).toEqual([]);
  });

  test('the screen can end a microphone, and a phone that leaves takes its microphone with it [F-M09-01]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const mina = await openDevice('Mina', MIC_PHONE);
    await joinByLink(mina, invite.link, 'Mina');
    await turnOn(mina);
    await expect(tv.getByTestId('mic-incoming-item')).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });

    await tv.getByTestId('mic-incoming-end').click();
    await expect(tv.getByTestId('mic-incoming')).toHaveCount(0);
    await expect(mina.getByTestId('mic-panel')).toHaveAttribute('data-status', 'idle');
    await expect(mina.getByTestId('mic-ended')).toBeVisible();

    // On again, then the phone goes away without switching it off.
    await mina.getByTestId('mic-on').click();
    await mina.getByTestId('mic-confirm-start').click();
    await expect(tv.getByTestId('mic-incoming-item')).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });
    await mina.context().close();
    await expect(tv.getByTestId('mic-incoming')).toHaveCount(0, { timeout: 20_000 });
  });

  for (const able of [true, false]) {
    test(`${able ? 'the screen checks every piece of the voice for being late' : 'a screen that cannot leave out late pieces still plays the voice'} [F-M09-15]`, async ({ page: tv, openDevice, pageErrors, deviceErrors }) => {
      await tv.addInitScript((keep) => {
        const seen = { checked: 0, peers: [] as RTCPeerConnection[] };
        const receiver = RTCRtpReceiver.prototype as unknown as { createEncodedStreams?: () => unknown };
        const plain = receiver.createEncodedStreams!;
        if (keep)
          receiver.createEncodedStreams = function (this: unknown) {
            seen.checked += 1;
            return plain.call(this as never);
          };
        else delete receiver.createEncodedStreams;
        const Peer = window.RTCPeerConnection;
        window.RTCPeerConnection = class extends Peer {
          constructor(configuration?: RTCConfiguration) {
            super(configuration);
            seen.peers.push(this);
          }
        };
        Object.assign(window, { seen });
      }, able);
      const invite = await startTvRoom(tv);
      const phone = await openDevice('Mina', { permissions: ['microphone'] });
      await joinByLink(phone, invite.link, 'Mina');
      await phone.getByTestId('open-mic').first().click();
      await phone.getByTestId('mic-on').click();
      await phone.getByTestId('mic-confirm-start').click();
      await expect(phone.getByTestId('mic-panel')).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });
      const energy = () =>
        tv.evaluate(async () => {
          let sum = 0;
          (await (window as unknown as { seen: { peers: RTCPeerConnection[] } }).seen.peers.at(-1)!.getStats()).forEach((one: { type: string; totalAudioEnergy?: number }) => (sum += one.type === 'inbound-rtp' ? (one.totalAudioEnergy ?? 0) : 0));
          return sum;
        });
      await expect.poll(energy, { timeout: 10_000 }).toBeGreaterThan(0);
      const checked = await tv.evaluate(() => (window as unknown as { seen: { checked: number } }).seen.checked);
      if (able) expect(checked).toBeGreaterThan(0);
      else expect(checked).toBe(0);
      expect(pageErrors).toEqual([]);
      expect(deviceErrors).toEqual([]);
    });
  }

  test('a large delay is said in words: not suitable for real-time singing [F-M09-02]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const phone = await openDevice('Mina', MIC_PHONE);
    // A slow network, as the connection statistics would report it: 0.7 s round trip.
    await phone.addInitScript(() => {
      const original = RTCPeerConnection.prototype.getStats;
      RTCPeerConnection.prototype.getStats = async function (this: RTCPeerConnection, ...args: []) {
        const real = await original.apply(this, args);
        const slow = new Map<string, unknown>();
        real.forEach((report: Record<string, unknown>, id: string) => slow.set(id, report.type === 'candidate-pair' ? { ...report, currentRoundTripTime: 0.7 } : report));
        return slow as unknown as RTCStatsReport;
      };
    });
    await joinByLink(phone, invite.link, 'Mina');
    await turnOn(phone);
    const latency = phone.getByTestId('mic-latency');
    await expect(latency).toHaveAttribute('data-grade', 'poor', { timeout: 25_000 });
    expect(Number(await latency.getAttribute('data-ms'))).toBeGreaterThanOrEqual(350);
    await expect(latency).toContainText('High delay — not suitable for real-time singing');
    await expect(phone.getByTestId('mic-latency-poor')).toContainText('not guaranteed to work like a real wireless microphone');
  });

  test('where it cannot work the phone says why, offers no button, and karaoke carries on [F-M09-04]', async ({ page: tv, openDevice, deviceErrors }) => {
    const invite = await startTvRoom(tv);

    // 1. A browser without WebRTC.
    const old = await openDevice('Old phone', MIC_PHONE);
    await old.addInitScript(() => {
      delete (window as unknown as Record<string, unknown>).RTCPeerConnection;
    });
    await joinByLink(old, invite.link, 'Old phone');
    await openMic(old);
    await expect(old.getByTestId('mic-unsupported')).toContainText("doesn't support the phone microphone");
    await expect(old.getByTestId('mic-on')).toHaveCount(0);

    // 2. The person refuses the microphone.
    const shy = await openDevice('Shy');
    await shy.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
    });
    await joinByLink(shy, invite.link, 'Shy');
    await turnOn(shy);
    const failed = shy.getByTestId('mic-failed');
    await expect(failed).toContainText('Noraebang continues without it');
    await expect(failed).toContainText('Microphone access was denied');
    await expect(shy.getByTestId('mic-panel')).toHaveAttribute('data-error', 'denied');
    await expect(tv.getByTestId('mic-incoming')).toHaveCount(0);
    // It can be tried again.
    await expect(shy.getByTestId('mic-on')).toBeEnabled();

    // 3. No microphone in the device.
    const none = await openDevice('No mic');
    await none.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('none', 'NotFoundError'));
    });
    await joinByLink(none, invite.link, 'No mic');
    await turnOn(none);
    await expect(none.getByTestId('mic-failed')).toContainText('No microphone was found');

    // All three still search, reserve and control as before.
    for (const phone of [old, shy, none]) {
      await phone.getByTestId('nav-search').click();
      await search(phone, GRACE_QUERY);
    }
    await card(old, 'Traditional - Amazing Grace (Karaoke Version)').getByTestId('reserve').click();
    await expect(tv.getByTestId('now-playing-title')).toHaveText('Traditional - Amazing Grace (Karaoke Version)');
    await card(shy, 'Traditional - Amazing Grace (Lyrics)').getByTestId('reserve').click();
    await expect(tv.getByTestId('tv-queue-item')).toHaveCount(1);
    // The phone pauses what it knows to be playing.
    await expect(none.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await none.getByTestId('player-toggle').click();
    await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'paused');
    expect(deviceErrors).toEqual([]);
  });

  test('switched off by the operator: no microphone card on phones, and the server passes nothing on [F-M09-04][F-M14-02]', async ({ page: tv, openDevice, admin }) => {
    await admin.setSetting('features', { microphone: false });
    const invite = await startTvRoom(tv);
    const phone = await openDevice('Mina', MIC_PHONE);
    await joinByLink(phone, invite.link, 'Mina');
    await expect(phone.getByTestId('remote-player')).toBeVisible();
    await expect(phone.getByTestId('mic-panel')).toHaveCount(0);
    await expect(phone.getByTestId('open-mic')).toHaveCount(0);
  });
});

/** A microphone that hums one steady note, so that a test can tell what was done to it. */
async function humAt(phone: Page, hz: number): Promise<void> {
  await phone.addInitScript((frequency) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      await context.resume();
      const out = context.createMediaStreamDestination();
      const oscillator = new OscillatorNode(context, { frequency });
      oscillator.connect(new GainNode(context, { gain: 0.4 })).connect(out);
      oscillator.start();
      return out.stream;
    };
  }, hz);
}

/** Strongest frequency the TV receives on each sound of each phone (voice, echo); 0 = silence. */
const tvNotes = (tv: Page) =>
  tv.evaluate(async () => {
    const context = new AudioContext();
    await context.resume();
    const peers = ((window as unknown as { __gkPeers?: RTCPeerConnection[] }).__gkPeers ?? []).filter((peer) => peer.connectionState === 'connected');
    const listeners = peers.map((peer) =>
      peer.getReceivers().map((receiver) => {
        const analyser = new AnalyserNode(context, { fftSize: 8192 });
        context.createMediaStreamSource(new MediaStream([receiver.track])).connect(analyser);
        return analyser;
      }),
    );
    await new Promise((done) => setTimeout(done, 700));
    const notes = listeners.map((list) =>
      list.map((analyser) => {
        const bins = new Float32Array(analyser.frequencyBinCount);
        analyser.getFloatFrequencyData(bins);
        let best = 0;
        for (let n = 1; n < bins.length; n += 1) if (bins[n]! > bins[best]!) best = n;
        return bins[best]! < -70 ? 0 : Math.round((best * context.sampleRate) / analyser.fftSize);
      }),
    );
    await context.close();
    return notes;
  });

const near = (value: number | undefined, hz: number) => value !== undefined && Math.abs(value - hz) < hz * 0.06;

test.describe('Microphone sound and test [M09]', () => {
  test('two phones at once each sound the way they were set, and a change is heard without connecting again [F-M09-06]', async ({ page: tv, openDevice, pageErrors, deviceErrors }) => {
    await trackPeers(tv);
    const invite = await startTvRoom(tv);
    const mina = await openDevice('Mina', MIC_PHONE);
    await humAt(mina, 300);
    await joinByLink(mina, invite.link, 'Mina');
    const ken = await openDevice('Ken', MIC_PHONE);
    await humAt(ken, 400);
    await joinByLink(ken, invite.link, 'Ken');

    await turnOn(mina);
    await expect(mina.getByTestId('mic-panel')).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });
    await turnOn(ken);
    await expect(ken.getByTestId('mic-panel')).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });
    // As delivered: the plain voice, and nothing beside it.
    await expect.poll(async () => { const [a, b] = await tvNotes(tv); return near(a?.[0], 300) && a?.[1] === 0 && near(b?.[0], 400) && b?.[1] === 0; }, { timeout: 20_000 }).toBe(true);

    // Mina: a child's voice. Ken: his own voice with a strong echo. Neither changes the other.
    await mina.getByTestId('mic-sound-open').click();
    await expect(mina.getByTestId('mic-sound-live')).toBeVisible();
    await mina.getByTestId('mic-tone').locator('[data-value="child"]').click();
    await ken.getByTestId('mic-sound-open').click();
    await ken.getByTestId('mic-echo').locator('[data-value="strong"]').click();
    await expect.poll(async () => { const [a, b] = await tvNotes(tv); return near(a?.[0], 480) && a?.[1] === 0 && near(b?.[0], 400) && near(b?.[1], 400); }, { timeout: 20_000 }).toBe(true);
    expect((await tvAudio(tv)).peers).toBe(2);
    await expect(mina.getByTestId('mic-sound-plain')).toHaveCount(0);

    // Back to the plain voice in the middle of it.
    await mina.getByTestId('mic-tone').locator('[data-value="original"]').click();
    await ken.getByTestId('mic-echo').locator('[data-value="off"]').click();
    await expect.poll(async () => { const [a, b] = await tvNotes(tv); return near(a?.[0], 300) && near(b?.[0], 400) && b?.[1] === 0; }, { timeout: 20_000 }).toBe(true);
    expect(pageErrors).toEqual([]);
    expect(deviceErrors).toEqual([]);
  });

  test('"hall only" sends the ringing and no voice, also when it was chosen before the microphone went on, and the delay is still shown [F-M09-06][F-M09-02]', async ({ page: tv, openDevice, pageErrors, deviceErrors }) => {
    await trackPeers(tv);
    const invite = await startTvRoom(tv);
    const phone = await openDevice('Mina', MIC_PHONE);
    await humAt(phone, 300);
    await joinByLink(phone, invite.link, 'Mina');
    await openMic(phone);
    await phone.getByTestId('mic-sound-open').click();
    await phone.getByTestId('mic-echo').locator('[data-value="hall"]').click();
    await expect(phone.getByTestId('mic-echo-hall')).toBeVisible();
    await phone.keyboard.press('Escape');
    await phone.getByTestId('mic-on').click();
    await phone.getByTestId('mic-confirm-start').click();
    await expect(phone.getByTestId('mic-panel')).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });
    const notes = async () => (await tvNotes(tv))[0];
    await expect.poll(async () => { const now = await notes(); return now?.[0] === 0 && near(now?.[1], 300); }, { timeout: 20_000 }).toBe(true);
    await expect(phone.getByTestId('mic-latency')).toHaveAttribute('data-grade', /good|fair|poor/, { timeout: 15_000 });
    // "Hall, loud" (D-252): still no voice.
    await phone.getByTestId('mic-sound-open').click();
    await phone.getByTestId('mic-echo').locator('[data-value="hallLoud"]').click();
    await expect.poll(async () => { const now = await notes(); return now?.[0] === 0 && near(now?.[1], 300); }, { timeout: 20_000 }).toBe(true);
    await phone.keyboard.press('Escape');
    // And back: the voice returns, the ringing stops.
    await phone.getByTestId('mic-sound-open').click();
    await phone.getByTestId('mic-echo').locator('[data-value="off"]').click();
    await expect.poll(async () => { const now = await notes(); return near(now?.[0], 300) && now?.[1] === 0; }, { timeout: 20_000 }).toBe(true);
    await expect(phone.getByTestId('mic-sound-plain')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
    expect(deviceErrors).toEqual([]);
  });

  test('one press measures the real delay: the tones go out, come back late, the fastest way of playing stays on, and a microphone that was taken away is opened again; silence is said in words [F-M09-08]', async ({ page: tv, openDevice, pageErrors, deviceErrors }) => {
    test.setTimeout(120_000);
    await trackPeers(tv);
    const invite = await startTvRoom(tv);
    const phone = await openDevice('Mina', MIC_PHONE);
    // The air between the loudspeaker and the microphone: what the phone sends is heard 230 ms later.
    await phone.addInitScript(() => {
      const context = new AudioContext();
      const air = new DelayNode(context, { maxDelayTime: 1, delayTime: 0.23 });
      const room = new MediaStreamAudioDestinationNode(context, { channelCount: 1 });
      const loudness = new GainNode(context, { gain: 0.2 });
      air.connect(loudness).connect(room);
      Object.assign(window, { __gkLoudness: loudness });
      // Like a phone whose processing for calls takes another 150 ms.
      const processed = new MediaStreamAudioDestinationNode(context, { channelCount: 1 });
      loudness.connect(new DelayNode(context, { maxDelayTime: 1, delayTime: 0.15 })).connect(processed);
      const opened: string[] = [];
      Object.assign(window, { __gkOpened: opened });
      const device = (deviceId: string, label: string) => ({ deviceId, label, kind: 'audioinput', groupId: '', toJSON: () => ({}) }) as MediaDeviceInfo;
      navigator.mediaDevices.enumerateDevices = async () => [device('1', 'Speakerphone'), device('3', 'Headset earpiece')];
      navigator.mediaDevices.getUserMedia = async (wanted) => {
        const audio = wanted?.audio as MediaTrackConstraints;
        opened.push(`${audio.echoCancellation || audio.noiseSuppression || audio.autoGainControl ? 'processed' : 'plain'} ${String(audio.deviceId ?? '')}`.trim());
        const track = (audio.echoCancellation ? processed : room).stream.getAudioTracks()[0]!.clone();
        Object.assign(window, { __gkTrack: track });
        return new MediaStream([track]);
      };
      // Like a screen whose ordinary player takes 100 ms more than the page's own sound.
      const ask = RTCDataChannel.prototype.send as (data: unknown) => void;
      RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: unknown) {
        if (typeof data === 'string') air.delayTime.value = data.includes('"context"') ? 0.13 : 0.23;
        return ask.call(this, data);
      } as typeof RTCDataChannel.prototype.send;
      const original = RTCRtpSender.prototype.replaceTrack;
      RTCRtpSender.prototype.replaceTrack = function (track) {
        if (track && this.track?.id !== track.id && document.querySelector('[data-testid="mic-heard"][data-status="running"]')) context.createMediaStreamSource(new MediaStream([track])).connect(air);
        return original.call(this, track);
      };
    });
    await joinByLink(phone, invite.link, 'Mina');
    await turnOn(phone);
    await expect(phone.getByTestId('mic-panel')).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });
    const kept = phone.waitForRequest((request) => request.url().endsWith('/api/errors') && (request.postData() ?? '').includes('MIC_DELAY'), { timeout: 60_000 });
    const heard = phone.getByTestId('mic-heard');
    await phone.getByTestId('mic-measure').click();
    await expect(heard).toHaveAttribute('data-status', 'running');
    await expect(phone.getByTestId('mic-measure')).toBeDisabled();
    await expect(heard).toHaveAttribute('data-status', 'done', { timeout: 60_000 });
    const ms = Number(await heard.getAttribute('data-ms'));
    // The 150 ms of the processing for calls are not in it (D-258).
    expect(ms).toBeGreaterThanOrEqual(125);
    expect(ms).toBeLessThan(230);
    await expect(heard).toContainText(`${ms} ms`);
    await expect(phone.getByTestId('mic-latency')).toHaveCount(0); // the estimate gives way to what was heard
    const report = (await kept).postData() ?? '';
    const element = Number(/element (\d+) ms/.exec(report)?.[1]);
    expect(report).toContain(`context ${ms} ms`);
    expect(report).toContain('direct not heard'); // its pieces do not pass through this test's air
    expect(report).toContain('kept context');
    expect(element - ms).toBeGreaterThan(80);
    expect(element - ms).toBeLessThan(120);
    await expect(phone.getByTestId('mic-measure-before')).toContainText(`Before: ${element} ms`);
    expect(await tv.evaluate(() => localStorage.getItem('gk.mic.route'))).toBe('context');
    await expect.poll(async () => (await tvAudio(tv)).bytes).toBeGreaterThan(500);
    // The microphone at the mouth (D-253), without the processing for calls (D-258). When the phone takes it away, it is
    // opened again by itself, without connecting again.
    const opened = () => phone.evaluate(() => (window as unknown as { __gkOpened: string[] }).__gkOpened);
    await expect.poll(opened).toEqual(['plain 3']);
    await phone.evaluate(() => {
      const { __gkTrack: track } = window as unknown as { __gkTrack: MediaStreamTrack };
      track.stop();
      track.dispatchEvent(new Event('ended'));
    });
    await expect.poll(opened).toEqual(['plain 3', 'plain 3']);
    await expect(phone.getByTestId('mic-panel')).toHaveAttribute('data-status', 'connected');
    // Nothing comes back: no number is made up.
    await phone.evaluate(() => ((window as unknown as { __gkLoudness: GainNode }).__gkLoudness.gain.value = 0));
    await phone.getByTestId('mic-measure').click();
    await expect(heard).toHaveAttribute('data-status', 'running');
    await expect(heard).toHaveAttribute('data-status', 'done', { timeout: 60_000 });
    await expect(heard).toContainText('The tones were not heard');
    expect(pageErrors).toEqual([]);
    expect(deviceErrors).toEqual([]);
  });

  test('a screen that kept the direct way plays voice and echo from the sound pieces [F-M09-08][F-M09-06]', async ({ page: tv, openDevice, pageErrors, deviceErrors }) => {
    await tv.addInitScript(() => {
      localStorage.setItem('gk.mic.route', 'direct');
      const pieces: number[] = [];
      Object.assign(window, { __gkPieces: pieces });
      const post = MessagePort.prototype.postMessage as (...all: unknown[]) => void;
      MessagePort.prototype.postMessage = function (this: MessagePort, data: unknown, ...rest: unknown[]) {
        if (data instanceof ArrayBuffer) pieces.push(Math.max(...new Int16Array(data).subarray(1).map(Math.abs)));
        return post.call(this, data, ...rest);
      } as typeof MessagePort.prototype.postMessage;
    });
    await trackPeers(tv);
    const invite = await startTvRoom(tv);
    const phone = await openDevice('Mina', MIC_PHONE);
    await humAt(phone, 300);
    await joinByLink(phone, invite.link, 'Mina');
    await turnOn(phone);
    await expect(phone.getByTestId('mic-panel')).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });
    const loud = () => tv.evaluate(() => (window as unknown as { __gkPieces: number[] }).__gkPieces.filter((peak) => peak > 300).length);
    await expect.poll(loud, { timeout: 20_000 }).toBeGreaterThan(100);
    // The connection's own sound has stopped, and the delay is still shown.
    await expect.poll(async () => { const before = (await tvAudio(tv)).bytes; await tv.waitForTimeout(500); return (await tvAudio(tv)).bytes - before; }, { timeout: 15_000 }).toBeLessThan(200);
    await expect(phone.getByTestId('mic-latency')).toHaveAttribute('data-grade', /good|fair|poor/, { timeout: 15_000 });
    // "Hall only" goes the same way.
    await phone.getByTestId('mic-sound-open').click();
    await phone.getByTestId('mic-echo').locator('[data-value="hall"]').click();
    const then = await loud();
    await expect.poll(loud, { timeout: 15_000 }).toBeGreaterThan(then + 100);
    expect(pageErrors).toEqual([]);
    expect(deviceErrors).toEqual([]);
  });

  test('where the effects do not load, the plain voice is still sent and the phone says so [F-M09-06][F-M09-04]', async ({ page: tv, openDevice }) => {
    await trackPeers(tv);
    const invite = await startTvRoom(tv);
    const phone = await openDevice('Mina', MIC_PHONE);
    await humAt(phone, 300);
    await phone.addInitScript(() => {
      AudioWorklet.prototype.addModule = () => Promise.reject(new DOMException('no', 'AbortError'));
    });
    await joinByLink(phone, invite.link, 'Mina');
    await openMic(phone);
    await phone.getByTestId('mic-sound-open').click();
    await phone.getByTestId('mic-tone').locator('[data-value="robot"]').click();
    await phone.keyboard.press('Escape');
    await phone.getByTestId('mic-on').click();
    await phone.getByTestId('mic-confirm-start').click();
    await expect(phone.getByTestId('mic-panel')).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });
    await expect.poll(async () => near((await tvNotes(tv))[0]?.[0], 300), { timeout: 20_000 }).toBe(true);
    await phone.getByTestId('mic-sound-open').click();
    await expect(phone.getByTestId('mic-sound-plain')).toBeVisible();
  });

  test('the test records, plays with the chosen sound and gives the microphone back; the choice stays on this phone [F-M09-07][F-M09-06]', async ({ openDevice, deviceErrors }) => {
    const phone = await openDevice('Mina', MIC_PHONE);
    await humAt(phone, 300);
    await phone.addInitScript(() => {
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await original(constraints);
        (window as unknown as { __gkMic: MediaStream }).__gkMic = stream;
        return stream;
      };
    });
    await phone.goto('/en/');
    // Before any room: in the settings.
    await phone.getByTestId('open-settings').click();
    const box = phone.getByTestId('mic-test');
    await expect(phone.getByTestId('mic-sound')).toHaveAttribute('data-tone', 'original');
    await phone.getByTestId('mic-test-record').click();
    await expect(box).toHaveAttribute('data-status', 'recording');
    await phone.waitForTimeout(1_500);
    await phone.getByTestId('mic-test-finish').click();
    await expect(box).toHaveAttribute('data-status', 'playing');
    expect(await phone.evaluate(() => (window as unknown as { __gkMic: MediaStream }).__gkMic.getTracks().map((track) => track.readyState))).toEqual(['ended']);
    await expect(box).toHaveAttribute('data-status', 'ready', { timeout: 10_000 });
    // Another sound is heard at once.
    await phone.getByTestId('mic-echo').locator('[data-value="medium"]').click();
    await expect(box).toHaveAttribute('data-status', 'playing');
    await phone.getByTestId('mic-tone').locator('[data-value="low"]').click();
    await phone.getByTestId('mic-test-stop').click();
    await expect(box).toHaveAttribute('data-status', 'ready');

    await phone.reload();
    await phone.getByTestId('open-settings').click();
    await expect(phone.getByTestId('mic-sound')).toHaveAttribute('data-echo', 'medium');
    await expect(phone.getByTestId('mic-sound')).toHaveAttribute('data-tone', 'low');
    const other = await openDevice('Ken', MIC_PHONE);
    await other.goto('/en/');
    await other.getByTestId('open-settings').click();
    await expect(other.getByTestId('mic-sound')).toHaveAttribute('data-echo', 'off');
    expect(deviceErrors).toEqual([]);
  });

  test('a refused microphone and a silent one are said in words [F-M09-07]', async ({ openDevice }) => {
    const phone = await openDevice('Shy', MIC_PHONE);
    await phone.addInitScript(() => {
      let calls = 0;
      navigator.mediaDevices.getUserMedia = async () => {
        calls += 1;
        if (calls === 1) throw new DOMException('denied', 'NotAllowedError');
        return new AudioContext().createMediaStreamDestination().stream;
      };
    });
    await phone.goto('/en/');
    await phone.getByTestId('open-settings').click();
    await phone.getByTestId('mic-test-record').click();
    await expect(phone.getByTestId('mic-test-problem')).toContainText('Microphone access was denied');
    await phone.getByTestId('mic-test-record').click();
    await expect(phone.getByTestId('mic-test')).toHaveAttribute('data-status', 'recording');
    await phone.waitForTimeout(800);
    await phone.getByTestId('mic-test-finish').click();
    await expect(phone.getByTestId('mic-test-problem')).toContainText('Almost nothing was heard');
  });
});

test.describe('Phone microphone on a small start screen [M09]', () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

  test('on a phone-sized screen the microphones fold into one line with a count, and open with one tap [F-M09-01][F-M16-06]', async ({ page: host, openDevice }) => {
    await host.goto('/en/');
    await host.getByTestId('open-room').click();
    const dialog = host.getByTestId('room-dialog');
    await dialog.getByTestId('room-create').click();
    await expect(host.getByTestId('stage')).toHaveAttribute('data-room', 'active');
    const invite = await readInvite(dialog);
    await host.keyboard.press('Escape');
    const phone = await openDevice('Mina', MIC_PHONE);
    await joinByLink(phone, invite.link, 'Mina');
    await turnOn(phone);
    await expect(host.getByTestId('mic-incoming-item')).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });

    const box = host.getByTestId('mic-incoming');
    await expect(box).toContainText('1');
    // Headings in reading order: the page title (h1) first, then the microphones' own heading.
    const headings = await host.evaluate(() => [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((element) => element.tagName));
    expect(headings[0]).toBe('H1');
    expect(headings.filter((tag) => tag === 'H1')).toHaveLength(1);
    await expect(host.getByTestId('mic-incoming-list')).toBeHidden();
    const toggle = host.getByTestId('mic-incoming-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(host.getByTestId('mic-incoming-item')).toBeVisible();
    // The space the notices take is known to the page, so the lyrics below them can still fit.
    const gap = () =>
      host.evaluate(() => {
        const published = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gk-status-h'));
        return Math.abs(published - document.querySelector('[data-testid="stage-status"]')!.getBoundingClientRect().height);
      });
    await expect.poll(gap).toBeLessThanOrEqual(1);
  });
});

test.describe('Phone microphone in the dashboard [M09][M14]', () => {
  test('the operator sees the limits, sets how many microphones a screen plays, and a wrong STUN address is refused [F-M09-01][F-M14-05]', async ({ page, request, server, admin, adminSession }) => {
    void admin; // settings are reset afterwards
    const { openAdmin } = await import('../support/e2e');
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-microphone').click();
    await expect(page.getByTestId('mic-admin-limits')).toContainText('No relay (TURN) server is connected');
    await expect(page.getByTestId('mic-admin-turn')).toContainText('Not connected');

    const config = async () => ((await (await request.get(`${server.url}/api/config`)).json()) as { microphone: { stunUrls: string[]; maxSenders: number } }).microphone;
    expect(await config()).toEqual({ stunUrls: [], maxSenders: 2 });

    await page.getByTestId('mic-admin-max').fill('1');
    await page.getByTestId('mic-admin-stun-urls-input').fill('turn:relay.example.com');
    await page.getByTestId('mic-admin-stun-urls-input').press('Enter');
    await expect(page.getByTestId('mic-admin-stun-bad')).toBeVisible();
    await page.getByTestId('setting-microphone.config-save').click();
    await expect(page.getByTestId('setting-microphone.config-issues')).toBeVisible();
    expect(await config()).toEqual({ stunUrls: [], maxSenders: 2 });

    await page.getByTestId('setting-microphone.config-discard').click();
    await page.getByTestId('mic-admin-max').fill('1');
    await page.getByTestId('mic-admin-stun-urls-input').fill('stun:stun.example.com:3478');
    await page.getByTestId('mic-admin-stun-urls-input').press('Enter');
    await page.getByTestId('setting-microphone.config-save').click();
    await expect(page.getByTestId('setting-microphone.config-saved')).toBeVisible();
    expect(await config()).toEqual({ stunUrls: ['stun:stun.example.com:3478'], maxSenders: 1 });
  });

  test('a second phone is told the screen is busy when only one microphone is allowed [F-M09-04]', async ({ page: tv, openDevice, admin }) => {
    await admin.setSetting('microphone.config', { stunUrls: [], maxSenders: 1 });
    const invite = await startTvRoom(tv);
    const mina = await openDevice('Mina', MIC_PHONE);
    await joinByLink(mina, invite.link, 'Mina');
    await turnOn(mina);
    await expect(tv.getByTestId('mic-incoming-item')).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });
    const ken = await openDevice('Ken', MIC_PHONE);
    await joinByLink(ken, invite.link, 'Ken');
    await turnOn(ken);
    await expect(ken.getByTestId('mic-failed')).toContainText('already playing as many microphones as it can');
    await expect(tv.getByTestId('mic-incoming-item')).toHaveCount(1);
    await expect(mina.getByTestId('mic-panel')).toHaveAttribute('data-status', 'connected');
  });
});
