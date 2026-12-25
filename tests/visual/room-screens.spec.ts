import type { Page, TestInfo } from '@playwright/test';
import { searchBox } from '../support/e2e';
import { presetFakeYouTube } from '../support/fake-youtube';
import { auditLayout, captureScreen, PLAYER_EMBED, SCREEN_COMBINATIONS, useSkin, VIEWPORT_NAMES, VIEWPORTS, type ViewportName } from '../support/layout';
import { expect, joinByCode, openRoomDialog, startTvRoom, test } from '../support/room-pages';

/**
 * Screen checks of TV mode, the phone remote and rooms (work order §19.4): like every other
 * screen they are opened at phone, tablet, PC and TV size, in every language and every skin, and
 * audited. A room needs two devices, so each check has a helper device next to the audited page.
 */

/** Songs keep playing while a screen is checked. */
const SONG_SEC = 3600;

const toastsGone = (page: Page) => expect(page.getByTestId('toast')).toHaveCount(0);

async function searchFor(page: Page, query: string): Promise<void> {
  await (await searchBox(page)).fill(query);
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', query);
}

/** Reserve the first four songs of a search (the first one starts on the screen of the room). */
async function reserveFour(remote: Page): Promise<void> {
  await searchFor(remote, 'arirang');
  const results = remote.getByTestId('search-result');
  for (const index of [0, 1, 2, 3]) await results.nth(index).getByTestId('reserve').click();
  await expect(remote.getByTestId('queue-count')).toHaveAttribute('data-count', '3');
}

async function endRoom(host: Page): Promise<void> {
  if (!(await host.getByTestId('room-dialog').isVisible())) await openRoomDialog(host);
  await host.getByTestId('room-end').click();
  await host.getByTestId('room-confirm-yes').click();
}

interface Check {
  page: Page;
  testInfo: TestInfo;
  viewport: ViewportName;
  problems: string[];
}

/** Screenshot + audit of the page as it is now. */
async function check({ page, testInfo, viewport, problems }: Check, id: string, combination: { locale: string; skin: string }, root?: string): Promise<void> {
  const { locale, skin } = combination;
  await captureScreen(page, testInfo, viewport, `${id}.${locale}.${skin}`);
  const touch = viewport === 'phone' || viewport === 'tablet';
  for (const problem of await auditLayout(page, { root, touch, ignore: [PLAYER_EMBED] })) problems.push(`[${id} · ${locale} · ${skin}] ${problem.kind}: ${problem.detail}`);
}

const ROOM_DIALOG = '[data-testid="room-dialog"]';

for (const viewport of VIEWPORT_NAMES) {
  test.describe(`room screens at ${viewport} size`, () => {
    test.use({ viewport: VIEWPORTS[viewport], hasTouch: viewport === 'phone' || viewport === 'tablet' });

    test(`TV mode has no layout problems in any language or skin (${viewport}) [F-M16-06][F-M11-05][F-M11-06][F-M07-08]`, async ({ page: tv, openDevice }, testInfo) => {
      test.setTimeout(240_000);
      await presetFakeYouTube(tv, { defaultDuration: SONG_SEC });
      const phone = await openDevice('helper phone');
      const state: Check = { page: tv, testInfo, viewport, problems: [] };

      for (const combination of SCREEN_COMBINATIONS) {
        const { locale, skin } = combination;
        await tv.goto(`/${locale}/`);
        await useSkin(tv, skin);
        await tv.goto(`/${locale}/tv/`);
        await expect(tv.locator('html')).toHaveAttribute('data-skin', skin);
        if (viewport === 'phone') {
          // A phone is told where this page belongs first; using it as the screen is a choice (F-M07-09).
          await expect(tv.getByTestId('tv-on-phone')).toBeVisible();
          await check(state, 'tv-on-phone', combination);
          await tv.getByTestId('tv-use-phone').click();
        }
        await expect(tv.getByTestId('tv-start-button')).toBeVisible();
        await check(state, 'tv-start', combination);

        // The room is opened: the invitation fills the screen.
        await tv.getByTestId('tv-start-button').click();
        await expect(tv.getByTestId('tv')).toHaveAttribute('data-room', 'active');
        await expect(tv.getByTestId('room-qr')).toHaveAttribute('data-ready', 'true');
        await check(state, 'tv-waiting', combination);

        // A phone joins and reserves: video, lyrics, the invitation (smaller) and the next songs.
        const code = (await tv.getByTestId('room-code').getAttribute('data-code'))!;
        await phone.goto(`/${locale}/remote/`);
        await phone.evaluate(() => localStorage.clear());
        await joinByCode(phone, code, locale === 'ko' ? '민준' : 'Mina', locale);
        await reserveFour(phone);
        await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
        await expect(tv.getByTestId('lyrics-panel')).toHaveAttribute('data-status', 'ready');
        await expect(tv.getByTestId('tv-queue-item')).toHaveCount(3);
        await check(state, 'tv-playing', combination);

        // The room dialog of the host: invitation, members, rules of the room.
        await openRoomDialog(tv);
        await expect(tv.getByTestId('room-dialog').getByTestId('room-qr')).toHaveAttribute('data-ready', 'true');
        await check(state, 'tv-room', combination, ROOM_DIALOG);
        await tv.getByTestId('room-host-remote').click();
        await expect(tv.getByTestId('room-host-qr')).toHaveAttribute('data-ready', 'true');
        await tv.getByTestId('room-host-qr').scrollIntoViewIfNeeded();
        await check(state, 'tv-room-host', combination, ROOM_DIALOG);

        await endRoom(tv);
        await expect(tv.getByTestId('room-closed')).toBeVisible();
        await check(state, 'tv-ended', combination);
      }
      expect(state.problems, state.problems.join('\n')).toEqual([]);
    });

    test(`the phone remote has no layout problems in any language or skin (${viewport}) [F-M16-06][F-M11-05]`, async ({ page: remote, openDevice }, testInfo) => {
      test.setTimeout(240_000);
      const tv = await openDevice('helper tv', { viewport: { width: 1280, height: 720 }, hasTouch: false });
      let code = (await startTvRoom(tv)).code;
      const state: Check = { page: remote, testInfo, viewport, problems: [] };
      const phoneLayout = () => remote.getByTestId('bottom-nav').isVisible();

      for (const combination of SCREEN_COMBINATIONS) {
        const { locale, skin } = combination;
        await remote.goto(`/${locale}/`);
        await useSkin(remote, skin);
        await remote.goto(`/${locale}/remote/`);
        await expect(remote.getByTestId('join-form')).toBeVisible();
        await expect(remote.locator('html')).toHaveAttribute('data-skin', skin);

        // The form: a code that is not a code shows the hint.
        await remote.getByTestId('join-code').fill('1234');
        await remote.getByTestId('join-submit').click();
        await check(state, 'remote-join', combination);

        await remote.getByTestId('join-code').fill(code);
        await remote.getByTestId('join-name').fill(locale === 'ko' ? '민준' : 'Mina');
        await remote.getByTestId('join-submit').click();
        await expect(remote.getByTestId('stage')).toHaveAttribute('data-room', 'active');
        await expect(remote.getByTestId('remote-idle')).toBeVisible();
        await check(state, 'remote-idle', combination);

        // Songs reserved: the song on the screen with its controls, above the search results.
        await reserveFour(remote);
        await expect(remote.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
        await toastsGone(remote);
        await check(state, 'remote-playing', combination);
        if (await phoneLayout()) {
          await remote.getByTestId('nav-queue').click();
          await expect(remote.getByTestId('queue-item').first()).toBeVisible();
          await check(state, 'remote-queue', combination);
          await remote.getByTestId('nav-lyrics').click();
          await expect(remote.getByTestId('lyrics-panel')).toHaveAttribute('data-status', 'ready');
          await check(state, 'remote-lyrics', combination);
        }

        // How the screen shows the song — and the same dialog when the host does not allow changes.
        await remote.getByTestId('open-screen-settings').click();
        await expect(remote.getByTestId('screen-settings')).toBeVisible();
        await check(state, 'remote-screen-settings', combination, '[data-testid="screen-settings"]');
        await remote.keyboard.press('Escape');

        // (On phones the lyrics tab is a singing view without the header: the room button is on the other tabs.)
        if (await phoneLayout()) await remote.getByTestId('nav-search').click();
        await openRoomDialog(remote);
        await expect(remote.getByTestId('room-dialog').getByTestId('room-qr')).toHaveAttribute('data-ready', 'true');
        await check(state, 'remote-room', combination, ROOM_DIALOG);
        await remote.keyboard.press('Escape');

        // The screen goes away: the remote says that nothing can play.
        await tv.context().setOffline(true);
        await expect(remote.getByTestId('remote-no-screen')).toBeVisible();
        await check(state, 'remote-no-screen', combination);
        await tv.context().setOffline(false);
        await expect(remote.getByTestId('remote-no-screen')).toHaveCount(0);

        // The host ends the room: the remote says so and offers the form again.
        await endRoom(tv);
        await expect(remote.getByTestId('room-closed')).toBeVisible();
        await check(state, 'remote-ended', combination);
        await tv.getByTestId('tv-start-button').click();
        await expect(tv.getByTestId('tv')).toHaveAttribute('data-room', 'active');
        code = (await tv.getByTestId('room-code').getAttribute('data-code'))!;
      }
      expect(state.problems, state.problems.join('\n')).toEqual([]);
    });

    test(`rooms on the start screen have no layout problems in any language or skin (${viewport}) [F-M16-06][F-M11-05]`, async ({ page, openDevice }, testInfo) => {
      test.setTimeout(240_000);
      await presetFakeYouTube(page, { defaultDuration: SONG_SEC });
      const phone = await openDevice('helper phone');
      const state: Check = { page, testInfo, viewport, problems: [] };

      for (const combination of SCREEN_COMBINATIONS) {
        const { locale, skin } = combination;
        await page.goto(`/${locale}/`);
        await useSkin(page, skin);
        await page.goto(`/${locale}/`);
        await expect(page.locator('html')).toHaveAttribute('data-skin', skin);

        // "Connect phones" while singing alone.
        await page.getByTestId('open-room').click();
        await expect(page.getByTestId('room-intro')).toBeVisible();
        await check(state, 'stage-room-intro', combination, ROOM_DIALOG);

        // The room is open, a phone has joined and reserved.
        await page.getByTestId('room-create').click();
        await expect(page.getByTestId('stage')).toHaveAttribute('data-room', 'active');
        const code = (await page.getByTestId('room-dialog').getByTestId('room-code').getAttribute('data-code'))!;
        await phone.goto(`/${locale}/remote/`);
        await phone.evaluate(() => localStorage.clear());
        await joinByCode(phone, code, locale === 'ko' ? '민준' : 'Mina', locale);
        await reserveFour(phone);
        await expect(page.getByTestId('room-member-count')).toHaveAttribute('data-count', '2');
        await expect(page.getByTestId('room-dialog').getByTestId('room-qr')).toHaveAttribute('data-ready', 'true');
        await check(state, 'stage-room', combination, ROOM_DIALOG);

        // Asking before a guest is removed.
        await page.getByTestId('room-kick').click();
        await expect(page.getByTestId('room-kick-yes')).toBeVisible();
        await page.getByTestId('room-kick-yes').scrollIntoViewIfNeeded();
        await check(state, 'stage-room-kick', combination, ROOM_DIALOG);

        // The start screen as the screen of a room: the room button counts the people.
        await page.keyboard.press('Escape');
        await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
        await toastsGone(page);
        await check(state, 'stage-in-room', combination);

        await endRoom(page);
        await expect(page.getByTestId('stage')).toHaveAttribute('data-room', 'idle');
      }
      expect(state.problems, state.problems.join('\n')).toEqual([]);
    });
  });
}
