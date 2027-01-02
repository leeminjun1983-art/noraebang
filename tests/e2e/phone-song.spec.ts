import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { horizontalOverflow } from '../support/e2e';
import { TV_VIEWPORT, expect, joinByLink, startTvRoom, test } from '../support/room-pages';
import { card, search } from '../support/stage';

/**
 * D-262 — singing over Bluetooth at home: inside the Android app the phone plays the song, the TV
 * shows its picture without a sound. The app's part (its microphone) is played by a stand-in here.
 */

const SHIM = readFileSync('apps/android/app/src/main/assets/mic-shim.js', 'utf8');
const GRACE = 'Traditional - Amazing Grace (Karaoke Version)';
const AULD = 'Traditional - Auld Lang Syne (Karaoke Version)';

function standInForTheApp(): void {
  const log: string[] = [];
  const native = {
    onmessage: null as ((event: { data: string }) => void) | null,
    /** What the app answers; null: the microphone is on. */
    refuse: null as string | null,
    postMessage(text: string) {
      const { op, id } = JSON.parse(text) as { op: string; id?: number };
      log.push(op);
      if (op === 'bluetooth') setTimeout(() => native.onmessage?.({ data: JSON.stringify({ id, value: true, error: native.refuse }) }), 300);
    },
  };
  Object.assign(window, { NoraebangNative: native, appLog: log });
}

const player = (page: Page) =>
  page.evaluate(() => {
    const one = (window as unknown as { __gkFakeYT?: { current: { muted: boolean; time: number; state: number; videoId: string } | null } }).__gkFakeYT?.current;
    return one ? { muted: one.muted, time: one.time, playing: one.state === 1, videoId: one.videoId } : null;
  });
/** Seconds the phone is ahead of the TV, read at the same moment. */
async function apart(tv: Page, phone: Page): Promise<number> {
  const before = (await player(tv))!.time;
  const here = (await player(phone))!.time;
  const after = (await player(tv))!.time;
  return here - (before + after) / 2;
}

test.use({ viewport: TV_VIEWPORT });

test('in the app the phone plays the song and the TV shows it silently, in step [F-M09-14]', async ({ page: tv, openDevice, pageErrors, deviceErrors }) => {
  test.setTimeout(90_000);
  const invite = await startTvRoom(tv);
  const phone = await openDevice('Mina');
  await phone.addInitScript(standInForTheApp);
  await phone.addInitScript(SHIM);
  await joinByLink(phone, invite.link, 'Mina');
  await search(phone, 'amazing grace');
  await card(phone, GRACE).getByTestId('reserve').click();
  await expect.poll(async () => (await player(tv))?.playing).toBe(true);
  expect((await player(tv))!.muted).toBe(false);

  const box = phone.getByTestId('phone-song');
  await box.getByTestId('phone-song-start').click();
  await expect(box).toHaveAttribute('data-status', 'on');
  await expect.poll(async () => (await player(tv))!.muted).toBe(true);
  await expect.poll(async () => (await player(phone))?.playing).toBe(true);
  expect((await player(phone))!.videoId).toBe((await player(tv))!.videoId);
  await expect.poll(async () => (await player(phone))!.muted).toBe(false);
  // The voice goes another way now: the page's own microphone is not offered.
  await expect(phone.getByTestId('open-mic')).toHaveCount(0);
  await expect.poll(async () => Math.abs(await apart(tv, phone)), { timeout: 20_000 }).toBeLessThan(0.2);
  expect(await horizontalOverflow(phone)).toBeLessThanOrEqual(0);
  await phone.screenshot({ path: 'test-results/phone-song-phone.png' });
  await phone.setViewportSize({ width: 1366, height: 800 });
  await phone.screenshot({ path: 'test-results/phone-song-pc.png' });
  await phone.setViewportSize({ width: 390, height: 844 });

  // Chosen by ear: the song half a second earlier than the picture.
  for (let i = 0; i < 10; i += 1) await box.getByTestId('phone-song-earlier').click();
  await expect(box.getByTestId('phone-song-shift')).toHaveText('+0.50');
  await expect.poll(async () => Math.abs((await apart(tv, phone)) - 0.5), { timeout: 20_000 }).toBeLessThan(0.2);

  await phone.getByTestId('player-toggle').click();
  await expect.poll(async () => (await player(tv))!.playing).toBe(false);
  await expect.poll(async () => (await player(phone))!.playing).toBe(false);
  await phone.getByTestId('player-toggle').click();
  await expect.poll(async () => (await player(phone))!.playing).toBe(true);

  await search(phone, 'auld lang syne');
  await card(phone, AULD).getByTestId('reserve').click();
  await phone.getByTestId('player-next').click();
  await expect.poll(async () => (await player(phone))!.videoId !== '' && (await player(phone))!.videoId === (await player(tv))!.videoId).toBe(true);
  await expect.poll(async () => (await player(phone))!.playing && (await player(tv))!.playing).toBe(true);
  expect((await player(tv))!.muted, 'also the next song').toBe(true);

  await box.getByTestId('phone-song-stop').click();
  await expect.poll(async () => (await player(tv))!.muted).toBe(false);
  await expect.poll(() => player(phone)).toBeNull();
  expect(await phone.evaluate(() => (window as unknown as { appLog: string[] }).appLog)).toContain('bluetooth-off');
  expect(pageErrors).toEqual([]);
  expect(deviceErrors).toEqual([]);
});

test('the TV sounds again when the phone is gone, Bluetooth ends or was never there [F-M09-14]', async ({ page: tv, openDevice }) => {
  test.setTimeout(90_000);
  const invite = await startTvRoom(tv);
  const phone = await openDevice('Mina');
  await phone.addInitScript(standInForTheApp);
  await phone.addInitScript(SHIM);
  await joinByLink(phone, invite.link, 'Mina');
  await search(phone, 'amazing grace');
  await card(phone, GRACE).getByTestId('reserve').click();
  await expect.poll(async () => (await player(tv))?.playing).toBe(true);
  const box = phone.getByTestId('phone-song');
  const refuse = (why: string | null) => phone.evaluate((value) => void ((window as unknown as { NoraebangNative: { refuse: string | null } }).NoraebangNative.refuse = value), why);

  await refuse('not-connected');
  await box.getByTestId('phone-song-start').click();
  await expect(box).toHaveAttribute('data-error', 'not-connected');
  await expect.poll(async () => (await player(tv))!.muted).toBe(false);
  await expect.poll(async () => (await player(tv))!.playing).toBe(true);
  await phone.screenshot({ path: 'test-results/phone-song-error.png' });

  await refuse(null);
  await box.getByTestId('phone-song-start').click();
  await expect(box).toHaveAttribute('data-status', 'on');
  await phone.evaluate(() => (window as unknown as { NoraebangNative: { onmessage: (event: { data: string }) => void } }).NoraebangNative.onmessage({ data: JSON.stringify({ event: 'bluetooth', value: false }) }));
  await expect(box).toHaveAttribute('data-error', 'ended');
  await expect.poll(async () => (await player(tv))!.muted).toBe(false);

  await box.getByTestId('phone-song-start').click();
  await expect(box).toHaveAttribute('data-status', 'on');
  await expect.poll(async () => (await player(tv))!.muted).toBe(true);
  await phone.close();
  await expect.poll(async () => (await player(tv))!.muted, { timeout: 12_000 }).toBe(false);
});

test('a phone outside the app is not offered it [F-M09-14]', async ({ page: tv, openDevice }) => {
  const invite = await startTvRoom(tv);
  const phone = await openDevice('Mina');
  await joinByLink(phone, invite.link, 'Mina');
  await expect(phone.getByTestId('remote-player')).toBeVisible();
  await expect(phone.getByTestId('phone-song')).toHaveCount(0);
});
