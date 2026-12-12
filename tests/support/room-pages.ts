import type { BrowserContext, BrowserContextOptions, Locator, Page } from '@playwright/test';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { test as base, expect, trackPageErrors } from './e2e';
import { installFakeYouTube, presetFakeYouTube } from './fake-youtube';

/**
 * Browser tests of rooms need several devices at once: a TV (or the browser that opened the
 * room) and phones. Every device is a browser context of its own — its own storage, like a real
 * phone — talking to the same test server. The phones get in the way people do: they read the QR
 * code that is on the screen, or type the code.
 */

export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true } satisfies BrowserContextOptions;
export const TV_VIEWPORT = { width: 1920, height: 1080 };

/** Songs of the fake player are long enough not to end in the middle of a test. */
export const LONG_SONG_SEC = 600;

/** What a phone camera does with a QR code: take the picture that is on screen and decode it. */
export async function scanQr(code: Locator): Promise<string> {
  await expect(code).toHaveAttribute('data-ready', 'true');
  const image = PNG.sync.read(await code.screenshot());
  const found = jsQR(new Uint8ClampedArray(image.data.buffer, image.data.byteOffset, image.data.length), image.width, image.height);
  if (!found) throw new Error('The QR code on screen could not be read');
  return found.data;
}

export type OpenDevice = (name: string, options?: BrowserContextOptions) => Promise<Page>;

interface RoomFixtures {
  /** Open another device (a phone unless told otherwise). Closed again after the test. */
  openDevice: OpenDevice;
  /** Console errors and uncaught exceptions of the devices opened with `openDevice`, labelled by device. */
  deviceErrors: string[];
}

export const test = base.extend<RoomFixtures>({
  deviceErrors: async ({}, use) => {
    await use([]);
  },
  openDevice: async ({ browser, baseURL, deviceErrors }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (name, options = {}) => {
      const context = await browser.newContext({ baseURL, locale: 'en-US', timezoneId: 'America/New_York', ...PHONE, ...options });
      contexts.push(context);
      await installFakeYouTube(context);
      const page = await context.newPage();
      await presetFakeYouTube(page, { defaultDuration: LONG_SONG_SEC });
      trackPageErrors(page, deviceErrors, name);
      return page;
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

export { expect };

export interface Invite {
  /** The eight digits to type. */
  code: string;
  /** What the QR code says. */
  link: string;
}

/** Read the invitation a page shows: scan its QR code and note its code. */
export async function readInvite(scope: Page | Locator): Promise<Invite> {
  const link = await scanQr(scope.getByTestId('room-qr').first());
  const code = await scope.getByTestId('room-code').first().getAttribute('data-code');
  if (!code) throw new Error('No room code on screen');
  return { code, link };
}

/** Open TV mode on this page and start a room; the invitation is on screen when this returns. */
export async function startTvRoom(tv: Page, locale = 'en'): Promise<Invite> {
  await presetFakeYouTube(tv, { defaultDuration: LONG_SONG_SEC });
  await tv.goto(`/${locale}/tv/`);
  await tv.getByTestId('tv-start-button').click();
  await expect(tv.getByTestId('tv')).toHaveAttribute('data-room', 'active');
  return readInvite(tv);
}

/** The id of the room a TV-mode page is in (what the dashboard lists; it does not let anybody in). */
export async function tvRoomId(tv: Page): Promise<string> {
  const id = await tv.evaluate(() => (JSON.parse(localStorage.getItem('gk.room.tv.v1') ?? '{}') as { roomId?: string }).roomId ?? '');
  if (!/^r_[0-9a-f]{16}$/.test(id)) throw new Error('This page is not in a room');
  return id;
}

/** The page is a remote of a room and connected to it. */
export async function expectInRoom(phone: Page): Promise<void> {
  await expect(phone.getByTestId('stage')).toHaveAttribute('data-variant', 'remote');
  await expect(phone.getByTestId('stage')).toHaveAttribute('data-room', 'active');
  await expect(phone.getByTestId('room-status-bar')).toHaveCount(0);
}

/** Open what the QR code says (as the phone's camera app does), give a name and join. */
export async function joinByLink(phone: Page, link: string, name: string): Promise<void> {
  await phone.goto(link);
  await expect(phone.getByTestId('join-invited')).toBeVisible();
  await phone.getByTestId('join-name').fill(name);
  await phone.getByTestId('join-submit').click();
  await expectInRoom(phone);
}

/** Open the address next to the QR code, type the code and a name, and join. */
export async function joinByCode(phone: Page, code: string, name: string, locale = 'en'): Promise<void> {
  await phone.goto(`/${locale}/remote/`);
  await phone.getByTestId('join-code').fill(code);
  await phone.getByTestId('join-name').fill(name);
  await phone.getByTestId('join-submit').click();
  await expectInRoom(phone);
}

/** Ids of the song on screen and of the waiting songs, in order — as this page shows them. */
export async function queueOrder(page: Page): Promise<string[]> {
  const current = await page.getByTestId('now-playing-title').getAttribute('data-entry-id');
  // The TV lists the waiting songs in its own column; every other page in the queue panel.
  const rows = page.locator('[data-testid="tv-queue-item"], [data-testid="queue-item"]');
  const waiting = await rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-entry-id') ?? ''));
  return [current ?? '', ...waiting];
}

/** The room dialog of a page (opened through the room button of its header). */
export async function openRoomDialog(page: Page): Promise<Locator> {
  await page.getByTestId('open-room').click();
  const dialog = page.getByTestId('room-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The row of a member in the room dialog, by the name shown ("Ann" does not match "Ann 2"). */
export function memberRow(dialog: Locator, name: string): Locator {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // The browser's own member has " · You" after the name.
  const shown = new RegExp(`^${escaped}(\\s·.*)?$`);
  return dialog.getByTestId('room-member').filter({ has: dialog.page().getByTestId('room-member-name').filter({ hasText: shown }) });
}
