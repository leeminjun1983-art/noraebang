import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, joinByLink, startTvRoom, test } from '../support/room-pages';
import { card, search } from '../support/stage';

/**
 * D-254 — the singing score across a room. The phone's microphone is Chromium's fake device playing a
 * made voice (a simple tune with a little vibrato), so the whole way runs: microphone, listening,
 * messages, the show on the TV, the light on the phones. How a real voice in a real room scores
 * needs real devices.
 */
const RATE = 48_000;

/** 32 seconds of a made voice as a WAV file. */
function madeVoice(): string {
  const scale = [60, 62, 64, 65, 67, 69, 71, 72];
  const samples = new Int16Array(RATE * 32);
  let at = 0;
  let phase = 0;
  for (let n = 0; at < samples.length; n += 1) {
    const note = scale[(n * 5 + (n >> 2) * 3) % 8]!;
    const length = RATE / 2;
    for (let k = 0; k < length && at + k < samples.length; k += 1) {
      phase += (2 * Math.PI * 440 * 2 ** ((note + 0.25 * Math.sin((2 * Math.PI * 5.5 * k) / RATE) - 69) / 12)) / RATE;
      samples[at + k] = 6_000 * Math.min(1, k / 960, (length - k) / 960) * (Math.sin(phase) + 0.6 * Math.sin(2 * phase) + 0.3 * Math.sin(3 * phase));
    }
    at += length + (n % 4 === 3 ? RATE * 0.4 : 0);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.byteLength, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.byteLength, 40);
  const file = join(mkdtempSync(join(tmpdir(), 'gk-voice-')), 'voice.wav');
  writeFileSync(file, Buffer.concat([header, Buffer.from(samples.buffer)]));
  return file;
}

const MIC_PHONE = { permissions: ['microphone'] };
const FIRST = 'Traditional - Amazing Grace (Karaoke Version)';

const finishSong = (tv: Page) => tv.evaluate(() => (window as unknown as { __gkFakeYT: { finish(): boolean } }).__gkFakeYT.finish());

async function reserveTwo(phone: Page): Promise<void> {
  await phone.getByTestId('nav-search').click();
  await search(phone, 'amazing grace');
  await card(phone, FIRST).getByTestId('reserve').click();
  await expect(phone.getByTestId('now-playing-title').first()).toHaveText(FIRST);
  await phone.getByTestId('reserve').last().click();
}

test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${madeVoice()}`, '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] } });

test.describe('Singing score [M09]', () => {
  test.setTimeout(120_000);

  test('the phone listens alone, the TV shows its score between two songs, every phone lights up [F-M09-12][F-M09-13]', async ({ page: tv, openDevice, pageErrors, deviceErrors }) => {
    const invite = await startTvRoom(tv);
    const phone = await openDevice('Mina', MIC_PHONE);
    const friend = await openDevice('Joon');
    await joinByLink(phone, invite.link, 'Mina');
    await joinByLink(friend, invite.link, 'Joon');

    await phone.getByTestId('open-mic').first().click();
    await phone.getByTestId('score-only').click();
    await expect(phone.getByTestId('score-card')).toHaveAttribute('data-ear', 'on');
    // Listening alone sends no sound to the TV.
    await expect(tv.getByTestId('mic-incoming')).toHaveCount(0);

    await reserveTwo(phone);
    await expect(tv.getByTestId('tv-queue-count')).toHaveAttribute('data-count', '1');
    const first = await tv.getByTestId('now-playing-title').getAttribute('data-entry-id');
    await expect(tv.getByTestId('live-voice')).toContainText('Mina');
    await phone.waitForTimeout(20_000);
    await finishSong(tv);

    const show = tv.getByTestId('score-show');
    await expect(show).toBeVisible();
    const total = Number(await show.getAttribute('data-total'));
    expect(total).toBeGreaterThan(70);
    // Nothing lies over a player: it is hidden, and still there for the next song.
    await expect(tv.getByTestId('player-frame')).toBeHidden();
    await expect(tv.getByTestId('player-host')).toHaveCount(1);
    await expect(tv.getByTestId('now-playing-title')).toHaveAttribute('data-entry-id', first!);

    await expect(phone.getByTestId('score-cheer')).toContainText(String(total), { timeout: 12_000 });
    await expect(phone.getByTestId('score-cheer')).toHaveAttribute('data-mine', 'true');
    await expect(friend.getByTestId('score-cheer')).toContainText("Mina's score");
    await friend.getByTestId('score-cheer').click();
    await expect(friend.getByTestId('score-cheer')).toHaveCount(0);

    await tv.getByTestId('score-next').click();
    await expect(show).toHaveCount(0);
    await expect(tv.getByTestId('player-frame')).toBeVisible();
    await expect(tv.getByTestId('now-playing-title')).not.toHaveAttribute('data-entry-id', first!);
    await expect(phone.getByTestId('score-cheer')).toHaveCount(0, { timeout: 10_000 });
    await openCard(phone);
    await expect(phone.getByTestId('score-last')).toHaveAttribute('data-total', String(total));

    await phone.getByTestId('score-only-stop').click();
    await expect(phone.getByTestId('score-card')).toHaveAttribute('data-ear', 'off');
    await expect(tv.getByTestId('live-voice')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
    expect(deviceErrors).toEqual([]);
  });

  test('the microphone on the TV is scored too, also when it is opened anew in the middle of the song [F-M09-12]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const phone = await openDevice('Mina', MIC_PHONE);
    await phone.addInitScript(() => {
      const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      const tracks: MediaStreamTrack[] = [];
      Object.assign(window, { __gkTracks: tracks });
      navigator.mediaDevices.getUserMedia = async (wanted) => {
        const stream = await open(wanted);
        tracks.push(...stream.getAudioTracks());
        return stream;
      };
    });
    await joinByLink(phone, invite.link, 'Mina');
    await reserveTwo(phone);
    await phone.getByTestId('open-mic').first().click();
    await phone.getByTestId('mic-on').click();
    await phone.getByTestId('mic-confirm-start').click();
    await expect(phone.getByTestId('mic-panel')).toHaveAttribute('data-status', 'connected', { timeout: 20_000 });
    await expect(tv.getByTestId('live-voice')).toContainText('Mina');
    // The phone takes the microphone away and it is opened again: nearly all of the singing comes from the new one.
    await phone.evaluate(() => {
      const { __gkTracks: tracks } = window as unknown as { __gkTracks: MediaStreamTrack[] };
      const last = tracks.at(-1)!;
      last.stop();
      last.dispatchEvent(new Event('ended'));
    });
    await expect.poll(() => phone.evaluate(() => (window as unknown as { __gkTracks: MediaStreamTrack[] }).__gkTracks.at(-1)!.readyState)).toBe('live');
    await phone.waitForTimeout(20_000);
    await finishSong(tv);
    await expect(tv.getByTestId('score-show')).toBeVisible();
    expect(Number(await tv.getByTestId('score-show').getAttribute('data-total'))).toBeGreaterThan(70);
  });

  test('too little was sung: the TV says so and goes on by itself; without a phone listening there is no pause [F-M09-13]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const phone = await openDevice('Mina', MIC_PHONE);
    await joinByLink(phone, invite.link, 'Mina');
    await phone.getByTestId('open-mic').first().click();
    await phone.getByTestId('score-only').click();
    await expect(phone.getByTestId('score-card')).toHaveAttribute('data-ear', 'on');
    await reserveTwo(phone);
    await expect(tv.getByTestId('tv-queue-count')).toHaveAttribute('data-count', '1');
    await expect(tv.getByTestId('fake-youtube-player')).toHaveAttribute('data-state', '1');
    await phone.waitForTimeout(3_000);
    const first = await tv.getByTestId('now-playing-title').getAttribute('data-entry-id');
    await finishSong(tv);
    await expect(tv.getByTestId('score-show')).toHaveAttribute('data-total', '');
    await expect(tv.getByTestId('score-show')).toHaveCount(0, { timeout: 12_000 });
    await expect(tv.getByTestId('now-playing-title')).not.toHaveAttribute('data-entry-id', first!);

    await openCard(phone);
    await phone.getByTestId('score-only-stop').click();
    await expect(tv.getByTestId('live-voice')).toHaveCount(0);
    await expect(tv.getByTestId('fake-youtube-player')).toHaveAttribute('data-state', '1');
    await finishSong(tv);
    await expect(tv.getByTestId('tv-waiting')).toBeVisible({ timeout: 2_000 });
  });
});

async function openCard(phone: Page): Promise<void> {
  await phone.getByTestId('open-mic').first().click();
  await expect(phone.getByTestId('score-card')).toBeVisible();
}
