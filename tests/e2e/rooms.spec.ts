import type { Page } from '@playwright/test';
import { horizontalOverflow } from '../support/e2e';
import { fakePlayerState, finishFakeVideo, installFakeYouTube, presetFakeYouTube } from '../support/fake-youtube';
import { LONG_SONG_SEC, TV_VIEWPORT, expect, expectInRoom, joinByCode, joinByLink, memberRow, openRoomDialog, queueOrder, readInvite, scanQr, startTvRoom, test } from '../support/room-pages';
import { card, expectPlaying, playSong, search, seekTo } from '../support/stage';

/**
 * TV mode, the phone remote and rooms (work order §9, §10): a screen opens a room, phones get in
 * with the QR code or the code, and everything they do shows on every device.
 *
 * Each device is a browser context of its own against the production build; the room server is
 * the real one (HTTP + WebSocket). Only YouTube is replaced by a test double.
 */

const GRACE = {
  karaoke: 'Traditional - Amazing Grace (Karaoke Version)',
  instrumental: 'Amazing Grace - Traditional | Instrumental with Lyrics',
  lyrics: 'Traditional - Amazing Grace (Lyrics)',
  other: 'Amazing Grace - acoustic cover',
};
const AULD = {
  karaoke: 'Traditional - Auld Lang Syne (Karaoke Version)',
  instrumental: 'Auld Lang Syne - Traditional | Instrumental with Lyrics',
  lyrics: 'Traditional - Auld Lang Syne (Lyrics)',
};
const GREEN = {
  karaoke: 'Traditional - Greensleeves (Karaoke Version)',
  instrumental: 'Greensleeves - Traditional | Instrumental with Lyrics',
  lyrics: 'Traditional - Greensleeves (Lyrics)',
};
const TWINKLE = 'Traditional - Twinkle Twinkle Little Star (Karaoke Version)';
const REMOVED_VIDEO = 'Player Test - removed video (Karaoke)';

const reserve = (page: Page, title: string) => card(page, title).getByTestId('reserve').click();
const toast = (page: Page, text: string | RegExp) => page.getByTestId('toast').filter({ hasText: text });
const memberCount = (tv: Page) => tv.getByTestId('tv-members');
/** A code that is certainly not the room's. */
const otherCode = (code: string) => (code === '11111111' ? '22222222' : '11111111');

test.describe('TV mode [M07]', () => {
  test.use({ viewport: TV_VIEWPORT });

  test('TV mode opens a room and shows a QR code and a code to join [S11][F-M07-01][F-M08-01]', async ({ page: tv, baseURL, pageErrors }) => {
    await tv.goto('/en/tv/');
    // The button has the focus: OK on the TV remote starts (and is the press browsers want before a video may play with sound).
    await expect(tv.getByTestId('tv-start-button')).toBeFocused();
    // The button is focused as soon as the page is drawn; a key press counts once its script runs.
    await expect(tv.getByTestId('tv-start')).toHaveAttribute('data-ready', 'true');
    await tv.keyboard.press('Enter');
    await expect(tv.getByTestId('tv')).toHaveAttribute('data-room', 'active');
    await expect(tv.getByTestId('room-connection')).toHaveAttribute('data-status', 'online');
    await expect(memberCount(tv)).toHaveAttribute('data-count', '1');

    // The QR code is read like a camera reads it: it leads to this site, with a token nobody can guess.
    const invite = await readInvite(tv);
    const link = new URL(invite.link);
    expect(`${link.origin}${link.pathname}`).toBe(`${baseURL}/j/`);
    expect(link.search).toBe('');
    expect(link.hash).toMatch(/^#t=[A-Za-z0-9_-]{22,}$/);
    // The code for people whose camera does not read it: eight digits, in two groups.
    expect(invite.code).toMatch(/^\d{8}$/);
    await expect(tv.getByTestId('room-code')).toHaveText(`${invite.code.slice(0, 4)} ${invite.code.slice(4)}`);
    await expect(tv.getByTestId('room-address')).toContainText(`${new URL(baseURL!).host}/j`);

    await expect(tv.getByTestId('tv-waiting')).toContainText('Scan the QR code and reserve a song');
    await expect(tv.getByTestId('tv-queue-empty')).toBeVisible();
    await expect(tv.getByTestId('tv-queue-count')).toHaveAttribute('data-count', '0');

    // One screen, nothing to scroll.
    expect(await horizontalOverflow(tv)).toBeLessThanOrEqual(0);
    expect(await tv.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);
    expect(pageErrors).toEqual([]);
  });

  test('a phone that scans the QR code searches, reserves and controls the TV [S12][F-M07-02][F-M07-03][F-M08-01][F-M08-02]', async ({ page: tv, openDevice, baseURL, pageErrors, deviceErrors }) => {
    const invite = await startTvRoom(tv);
    const phone = await openDevice('phone');
    await joinByLink(phone, invite.link, 'Mina');
    // The invitation is not left in the address bar or the history of the phone.
    expect(phone.url()).toBe(`${baseURL}/en/remote/`);
    await expect(memberCount(tv)).toHaveAttribute('data-count', '2');
    await expect(phone.getByTestId('remote-idle')).toBeVisible();
    // A remote has no video of its own.
    await expect(phone.getByTestId('player-frame')).toHaveCount(0);

    // Search and reserve on the phone: the TV starts the song and says who reserved it.
    await search(phone, 'amazing grace');
    await reserve(phone, GRACE.karaoke);
    await expectPlaying(tv, GRACE.karaoke);
    await expect(tv.getByTestId('now-playing')).toContainText('by Mina');
    await expect(phone.getByTestId('now-playing-title')).toHaveText(GRACE.karaoke);
    await expect(phone.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');

    // The queue: the same on both, with the reserver.
    await reserve(phone, GRACE.lyrics);
    await expect(toast(phone, `Reserved: ${GRACE.lyrics}`)).toBeVisible();
    await expect(tv.getByTestId('tv-queue-item')).toHaveCount(1);
    await expect(tv.getByTestId('tv-queue-item')).toContainText(GRACE.lyrics);
    await expect(tv.getByTestId('tv-queue-item')).toContainText('by Mina');
    await phone.getByTestId('nav-queue').click();
    await expect(phone.getByTestId('queue-item')).toHaveCount(1);
    await expect(phone.getByTestId('queue-item').getByTestId('queue-byline')).toContainText('by Mina');
    expect(await queueOrder(phone)).toEqual(await queueOrder(tv));

    // Where the song is, estimated on the phone from what the TV reports.
    await expect.poll(async () => Number(await phone.getByTestId('remote-progress').getAttribute('data-position')), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);

    // Pause and play from the phone.
    await phone.getByTestId('player-toggle').click();
    await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'paused');
    expect((await fakePlayerState(tv))?.state).toBe(2);
    await expect(phone.getByTestId('player-status')).toHaveAttribute('data-status', 'paused');
    await phone.getByTestId('player-toggle').click();
    await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await expect(phone.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');

    // Next song from the phone.
    await phone.getByTestId('player-next').click();
    await expectPlaying(tv, GRACE.lyrics);
    await expect(phone.getByTestId('now-playing-title')).toHaveText(GRACE.lyrics);
    await expect(tv.getByTestId('tv-queue-empty')).toBeVisible();
    await expect(phone.getByTestId('queue-item')).toHaveCount(0);

    // Cancel a reservation from the phone.
    await phone.getByTestId('nav-search').click();
    await reserve(phone, GRACE.other);
    await expect(tv.getByTestId('tv-queue-item')).toHaveCount(1);
    await phone.getByTestId('nav-queue').click();
    await phone.getByTestId('queue-item').getByTestId('queue-remove').click();
    await expect(tv.getByTestId('tv-queue-empty')).toBeVisible();

    expect(await horizontalOverflow(phone)).toBeLessThanOrEqual(0);
    expect([...pageErrors, ...deviceErrors]).toEqual([]);
  });

  test('a wider remote restarts the song, and the TV moves on by itself when a song ends [F-M07-02][F-M07-03]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const tablet = await openDevice('tablet', { viewport: { width: 820, height: 1180 } });
    await joinByCode(tablet, invite.code, 'Tab');
    await search(tablet, 'amazing grace');
    await reserve(tablet, GRACE.karaoke);
    await reserve(tablet, GRACE.lyrics);
    await expectPlaying(tv, GRACE.karaoke);

    // Restart: the TV's player goes back to the beginning.
    await seekTo(tv, 120);
    expect((await fakePlayerState(tv))?.time).toBeGreaterThanOrEqual(120);
    await tablet.getByTestId('player-restart').click();
    await expect.poll(async () => (await fakePlayerState(tv))?.time ?? 999).toBeLessThan(10);
    await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');

    // The song ends on the TV: the next one starts, on every device.
    await finishFakeVideo(tv);
    await expectPlaying(tv, GRACE.lyrics);
    await expect(tablet.getByTestId('now-playing-title')).toHaveText(GRACE.lyrics);
    await expect(tablet.getByTestId('queue-item')).toHaveCount(0);

    // The last song ends: the TV shows how to join again, the remote says there is nothing on.
    await finishFakeVideo(tv);
    await expect(tv.getByTestId('tv-waiting')).toContainText('All songs finished');
    await expect(tv.getByTestId('tv-waiting').getByTestId('room-qr')).toHaveAttribute('data-ready', 'true');
    await expect(tablet.getByTestId('remote-idle')).toContainText('All songs finished');

    // A video that cannot be played: the TV says why, and the remote can move on.
    await search(tablet, 'player test');
    await reserve(tablet, REMOVED_VIDEO);
    await expect(tv.getByTestId('player-error')).toBeVisible();
    await expect(tablet.getByTestId('now-playing-title')).toHaveText(REMOVED_VIDEO);
    await tablet.getByTestId('player-next').click();
    await expect(tv.getByTestId('tv-waiting')).toBeVisible();
  });

  test('the phone changes the lyrics and the skin of the TV, when the host allows it [F-M07-02][F-M08-03]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const phone = await openDevice('phone');
    await joinByLink(phone, invite.link, 'Mina');
    await search(phone, 'amazing grace');
    await reserve(phone, GRACE.karaoke);
    await expectPlaying(tv, GRACE.karaoke);
    const tvLyrics = tv.getByTestId('lyrics-panel');
    await expect(tvLyrics).toHaveAttribute('data-status', 'ready');
    await expect(tvLyrics).toHaveAttribute('data-mode', 'both');

    // Lyrics mode of the screen, from the phone.
    await phone.getByTestId('open-screen-settings').click();
    const settings = phone.getByTestId('screen-settings');
    await expect(settings.getByTestId('screen-lyrics-mode').locator('[data-value="both"]')).toHaveAttribute('aria-checked', 'true');
    await settings.getByTestId('screen-lyrics-mode').locator('[data-value="hidden"]').click();
    await expect(tvLyrics).toHaveAttribute('data-mode', 'hidden');
    await expect(tv.getByTestId('lyrics-hidden')).toBeVisible();
    await settings.getByTestId('screen-lyrics-mode').locator('[data-value="original"]').click();
    await expect(tvLyrics).toHaveAttribute('data-mode', 'original');
    await expect(tv.getByTestId('lyrics-lines')).toContainText('Amazing grace! How sweet the sound');

    // The script of the pronunciation lyrics on the screen.
    await settings.getByTestId('screen-lyrics-mode').locator('[data-value="both"]').click();
    await settings.getByTestId('screen-lyrics-target').selectOption('hangul');
    await expect(tvLyrics).toHaveAttribute('data-target', 'hangul');

    // The skin of the screen; the phone keeps its own.
    await settings.getByTestId('screen-skin').selectOption('neon-club');
    await expect(tv.locator('html')).toHaveAttribute('data-skin', 'neon-club');
    await expect(phone.locator('html')).toHaveAttribute('data-skin', 'premium-dark');

    // Changed on the TV itself: the phone's dialog shows it.
    await tv.getByTestId('lyrics-mode').locator('[data-value="pronunciation"]').click();
    await expect(settings.getByTestId('screen-lyrics-mode').locator('[data-value="pronunciation"]')).toHaveAttribute('aria-checked', 'true');

    // The host takes this away from guests: the phone can look but not change.
    const dialog = await openRoomDialog(tv);
    await expect(dialog.getByTestId('room-perm-display')).toHaveAttribute('aria-checked', 'true');
    await dialog.getByTestId('room-perm-display').click();
    await expect(settings.getByTestId('screen-settings-locked')).toBeVisible();
    await expect(settings.getByTestId('screen-skin')).toBeDisabled();
    await expect(settings.getByTestId('screen-lyrics-mode').locator('[data-value="hidden"]')).toBeDisabled();
    await expect(tv.locator('html')).toHaveAttribute('data-skin', 'neon-club');
  });

  test('every control of the TV screen is reached with the arrow keys, and media keys work [F-M07-05][F-M07-08]', async ({ page: tv, openDevice, pageErrors }) => {
    const invite = await startTvRoom(tv);
    const phone = await openDevice('phone');
    await joinByLink(phone, invite.link, 'Mina');
    await search(phone, 'amazing grace');
    for (const title of [GRACE.karaoke, GRACE.instrumental, GRACE.lyrics]) await reserve(phone, title);
    await expectPlaying(tv, GRACE.karaoke);
    await expect(tv.getByTestId('lyrics-panel')).toHaveAttribute('data-status', 'ready');
    await expect(tv.getByTestId('tv-queue-item')).toHaveCount(2);

    // Number every control on screen, then follow the arrow keys from each of them.
    const selector = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
    const controls = await tv.evaluate((focusable) => {
      const visible = Array.from(document.querySelectorAll<HTMLElement>(focusable)).filter((element) => {
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && element.offsetParent !== null;
      });
      return visible.map((element, index) => {
        element.setAttribute('data-nav', String(index));
        return element.getAttribute('data-testid') ?? element.getAttribute('data-value') ?? element.getAttribute('aria-label') ?? element.tagName.toLowerCase();
      });
    }, selector);
    expect(controls).toEqual(expect.arrayContaining(['player-toggle', 'player-next', 'player-restart', 'open-room', 'tv-fullscreen']));

    const focused = () => tv.evaluate(() => document.activeElement?.getAttribute('data-nav') ?? null);
    // Nothing has the focus after the start: the first arrow press picks a control.
    await tv.keyboard.press('ArrowDown');
    const first = await focused();
    expect(first).not.toBeNull();
    const reached = new Set<string>([first!]);
    const todo = [first!];
    while (todo.length > 0) {
      const from = todo.shift()!;
      for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
        await tv.evaluate((id) => document.querySelector<HTMLElement>(`[data-nav="${id}"]`)?.focus(), from);
        await tv.keyboard.press(key);
        const to = await focused();
        if (to !== null && !reached.has(to)) {
          reached.add(to);
          todo.push(to);
        }
      }
    }
    const missed = controls.filter((_, index) => !reached.has(String(index)));
    expect(missed, 'controls the arrow keys never reach').toEqual([]);

    // The focus is always shown, with the focus color of the skin, thick enough to see from the sofa.
    await tv.getByTestId('player-toggle').focus();
    const ring = await tv.getByTestId('player-toggle').evaluate((element) => {
      const style = getComputedStyle(element);
      const probe = document.createElement('span');
      probe.style.color = 'rgb(var(--gk-color-focus))';
      document.body.append(probe);
      const token = getComputedStyle(probe).color;
      probe.remove();
      return { style: style.outlineStyle, width: parseFloat(style.outlineWidth), color: style.outlineColor, token };
    });
    expect(ring.style).toBe('solid');
    expect(ring.width).toBeGreaterThanOrEqual(5);
    expect(ring.color).toBe(ring.token);

    // OK on the focused button, and the media keys of a remote wherever the focus is.
    await tv.keyboard.press('Enter');
    await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'paused');
    await tv.getByTestId('open-room').focus();
    await tv.keyboard.press('MediaPlayPause');
    await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await expect(phone.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await tv.keyboard.press('MediaTrackNext');
    await expectPlaying(tv, GRACE.instrumental);
    await expect(phone.getByTestId('now-playing-title')).toHaveText(GRACE.instrumental);
    expect(pageErrors).toEqual([]);
  });

  test('on the TV the remote scrolls the lyrics with up and down, then moves on; the full-screen button says its state once [F-M07-05][F-M07-08]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const phone = await openDevice('phone');
    await joinByLink(phone, invite.link, 'Mina');
    await search(phone, 'amazing grace');
    await reserve(phone, GRACE.karaoke);
    await expectPlaying(tv, GRACE.karaoke);
    await expect(tv.getByTestId('lyrics-panel')).toHaveAttribute('data-status', 'ready');
    const lines = tv.getByTestId('lyrics-lines-scroll');
    // A short box, so that the lines of this song do not all fit and there is something to scroll.
    await lines.evaluate((element) => {
      element.style.maxHeight = '160px';
      element.scrollTop = 0;
    });
    await lines.focus();
    const ring = await lines.evaluate((element) => getComputedStyle(element).outlineStyle);
    expect(ring, 'the lyrics show where the focus is').toBe('solid');
    const top = () => lines.evaluate((element) => element.scrollTop);
    await tv.keyboard.press('ArrowDown');
    await expect.poll(top).toBeGreaterThan(0);
    await expect(lines).toBeFocused();
    await tv.keyboard.press('ArrowUp');
    await expect.poll(top).toBe(0);
    // At the top, up leaves the lyrics for the control above them.
    await tv.keyboard.press('ArrowUp');
    await expect(lines).not.toBeFocused();

    // A control at the end of the lines (like "suggest a correction") comes next once the lines are scrolled through.
    await lines.evaluate((element) => {
      const button = document.createElement('button');
      button.textContent = 'end of the lines';
      button.setAttribute('data-testid', 'probe-end');
      element.append(button);
      element.scrollTop = 0;
    });
    await lines.focus();
    for (let press = 0; press < 30 && !(await tv.getByTestId('probe-end').evaluate((element) => element === document.activeElement)); press += 1) await tv.keyboard.press('ArrowDown');
    await expect(tv.getByTestId('probe-end')).toBeFocused();

    // The label says the state; no pressed state on top of it.
    await expect(tv.getByTestId('tv-fullscreen')).not.toHaveAttribute('aria-pressed', /.*/);
  });

  test('the TV layout is its own, in large type, drawn with the tokens of the skin [F-M07-08][F-M11-06]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const phone = await openDevice('phone');
    await joinByLink(phone, invite.link, 'Mina');
    await search(phone, 'amazing grace');
    for (const title of [GRACE.karaoke, GRACE.instrumental, GRACE.lyrics]) await reserve(phone, title);
    await expectPlaying(tv, GRACE.karaoke);
    await expect(tv.getByTestId('lyrics-panel')).toHaveAttribute('data-status', 'ready');

    const fontSize = (testId: string) => tv.getByTestId(testId).first().evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
    const rootSize = () => tv.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));

    // Type grows with the screen: one and a half times the size of the same text on a desktop page.
    await expect(tv.locator('html')).toHaveAttribute('data-device', 'tv');
    expect(await rootSize()).toBeCloseTo(24, 0);
    expect(await fontSize('now-playing-title')).toBeGreaterThanOrEqual(24);
    expect(await fontSize('tv-queue-item')).toBeGreaterThanOrEqual(24);
    expect(await fontSize('room-code')).toBeGreaterThanOrEqual(40);
    expect(await fontSize('lyrics-lines')).toBeGreaterThanOrEqual(24);

    // Its own layout: video and lyrics on the left, invitation and next songs in a column on the right.
    const boxes = async () => {
      const box = async (testId: string) => (await tv.getByTestId(testId).first().boundingBox())!;
      return { frame: await box('player-frame'), lyrics: await box('lyrics-panel'), invite: await box('tv-invite'), queue: await box('tv-queue'), bar: await box('now-playing') };
    };
    const inside = async (label: string) => {
      const viewport = tv.viewportSize()!;
      for (const [name, box] of Object.entries(await boxes())) {
        expect(box.x, `${label}: ${name} left`).toBeGreaterThanOrEqual(0);
        expect(box.y, `${label}: ${name} top`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `${label}: ${name} right`).toBeLessThanOrEqual(viewport.width + 0.5);
        expect(box.y + box.height, `${label}: ${name} bottom`).toBeLessThanOrEqual(viewport.height + 0.5);
      }
      expect(await horizontalOverflow(tv), `${label}: sideways scroll`).toBeLessThanOrEqual(0);
      expect(await tv.evaluate(() => document.documentElement.scrollHeight - window.innerHeight), `${label}: page scroll`).toBeLessThanOrEqual(0);
    };
    const full = await boxes();
    expect(full.invite.x).toBeGreaterThanOrEqual(full.frame.x + full.frame.width);
    expect(full.queue.x).toBeGreaterThanOrEqual(full.frame.x + full.frame.width);
    // D-247: the invitation is a low row below the next songs, not a large card above them.
    expect(full.invite.y).toBeGreaterThanOrEqual(full.queue.y + full.queue.height);
    expect(full.invite.height).toBeLessThanOrEqual(TV_VIEWPORT.height * 0.2);
    expect(full.lyrics.y).toBeGreaterThanOrEqual(full.bar.y + full.bar.height - 1);
    // The video keeps its shape and is the largest thing on screen.
    expect(full.frame.width / full.frame.height).toBeCloseTo(16 / 9, 1);
    expect(full.frame.height).toBeGreaterThanOrEqual(TV_VIEWPORT.height * 0.4);
    await inside('1920×1080');

    // A 720p TV and a 4K TV: the same picture, scaled.
    await tv.setViewportSize({ width: 1280, height: 720 });
    await expect.poll(rootSize).toBeCloseTo(16, 0);
    await inside('1280×720');
    const small = await boxes();
    expect(small.frame.width / small.frame.height).toBeCloseTo(16 / 9, 1);
    await tv.setViewportSize({ width: 3840, height: 2160 });
    await expect.poll(rootSize).toBeCloseTo(48, 0);
    await inside('3840×2160');
    await tv.setViewportSize(TV_VIEWPORT);

    // Colors and shapes are the tokens of the skin — the ones every other screen uses.
    const paint = () =>
      tv.evaluate(() => {
        const token = (value: string) => {
          const probe = document.createElement('span');
          probe.style.color = value;
          document.body.append(probe);
          const color = getComputedStyle(probe).color;
          probe.remove();
          return color;
        };
        const style = (testId: string) => getComputedStyle(document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!);
        return {
          canvas: getComputedStyle(document.body).backgroundColor,
          canvasToken: token('rgb(var(--gk-color-canvas))'),
          bar: style('now-playing').backgroundColor,
          surfaceToken: token('rgb(var(--gk-color-surface))'),
          code: style('room-code').color,
          primaryTextToken: token('rgb(var(--gk-color-primary-text))'),
          toggle: style('player-toggle').backgroundColor,
          primaryToken: token('rgb(var(--gk-color-primary))'),
        };
      });
    const dark = await paint();
    expect([dark.canvas, dark.bar, dark.code, dark.toggle]).toEqual([dark.canvasToken, dark.surfaceToken, dark.primaryTextToken, dark.primaryToken]);
    // Another skin, chosen on the phone: the TV is repainted from the same tokens.
    await phone.getByTestId('open-screen-settings').click();
    await phone.getByTestId('screen-skin').selectOption('minimal-light');
    await expect(tv.locator('html')).toHaveAttribute('data-skin', 'minimal-light');
    // (Colors change with a short transition: wait until it is over.)
    await expect
      .poll(async () => {
        const light = await paint();
        return light.canvas !== dark.canvas && [light.canvas, light.bar, light.code, light.toggle].join() === [light.canvasToken, light.surfaceToken, light.primaryTextToken, light.primaryToken].join();
      })
      .toBe(true);
    expect((await paint()).primaryToken).not.toBe(dark.primaryToken);
    // The QR code stays dark on white, whatever the skin: scanners expect that.
    expect(await scanQr(tv.getByTestId('room-qr').first())).toBe(invite.link);
  });
});

test.describe('rooms [M08]', () => {
  test.use({ viewport: TV_VIEWPORT });

  test('the digits of the code keep their order in a right-to-left language (D-247) [F-M07-08]', async ({ page: tv }) => {
    const { code } = await startTvRoom(tv, 'ar');
    // Where each digit is drawn, from left to right.
    const drawn = await tv.getByTestId('room-code').evaluate((element) => {
      const found: { digit: string; x: number }[] = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? '';
        for (let index = 0; index < text.length; index += 1) {
          if (!/\d/.test(text[index]!)) continue;
          const range = document.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + 1);
          found.push({ digit: text[index]!, x: range.getBoundingClientRect().x });
        }
      }
      return found.sort((a, b) => a.x - b.x).map((item) => item.digit).join('');
    });
    expect(drawn).toBe(code);
  });

  test('phones join with the code; wrong codes are refused; scanning twice does not join twice [F-M08-01][F-M08-07]', async ({ page: tv, openDevice, deviceErrors }) => {
    const invite = await startTvRoom(tv);
    const phone = await openDevice('phone');
    await phone.goto('/en/remote/');
    await expect(phone.getByTestId('join-form')).toBeVisible();

    // Not a code at all: said at once, nothing is sent.
    await phone.getByTestId('join-code').fill('1234');
    await phone.getByTestId('join-submit').click();
    await expect(phone.getByTestId('join-form')).toContainText('The code has 8 digits.');
    // A code no room has.
    await phone.getByTestId('join-code').fill(otherCode(invite.code));
    await phone.getByTestId('join-name').fill('Ann');
    await phone.getByTestId('join-submit').click();
    await expect(phone.getByTestId('join-failure')).toContainText('No room with this code or link');
    await expect(memberCount(tv)).toHaveAttribute('data-count', '1');

    // The right code, typed the way the TV shows it — here with the digits of another script and a space.
    const fullWidth = [...invite.code.slice(0, 4)].map((digit) => String.fromCharCode(0xff10 + Number(digit))).join('');
    await phone.getByTestId('join-code').fill(`${fullWidth} ${invite.code.slice(4)}`);
    await phone.getByTestId('join-submit').click();
    await expectInRoom(phone);
    await expect(memberCount(tv)).toHaveAttribute('data-count', '2');

    // No name given: the room makes one up, and tells two such guests apart.
    const second = await openDevice('second phone');
    await second.goto('/en/remote/');
    await second.getByTestId('join-code').fill(invite.code);
    await second.getByTestId('join-submit').click();
    await expectInRoom(second);
    const third = await openDevice('third phone');
    await third.goto(invite.link);
    await third.getByTestId('join-submit').click();
    await expectInRoom(third);
    const dialog = await openRoomDialog(tv);
    await expect(dialog.getByTestId('room-member-count')).toHaveAttribute('data-count', '4');
    await expect(dialog.getByTestId('room-member-name')).toHaveText([/^Screen/, 'Ann', 'Guest', 'Guest 2']);
    await expect(memberRow(dialog, 'Ann')).toHaveAttribute('data-role', 'guest');
    await expect(memberRow(dialog, 'Ann')).toHaveAttribute('data-device', 'remote');
    await expect(memberRow(dialog, 'Screen')).toHaveAttribute('data-role', 'host');
    await expect(memberRow(dialog, 'Screen')).toHaveAttribute('data-device', 'screen');
    const annId = await memberRow(dialog, 'Ann').getAttribute('data-member-id');

    // The same phone scans the QR code again (or types the code again): it is the same guest, not a new one.
    await phone.goto(invite.link);
    await expectInRoom(phone);
    await expect(dialog.getByTestId('room-member-count')).toHaveAttribute('data-count', '4');
    await expect(memberRow(dialog, 'Ann')).toHaveAttribute('data-member-id', annId!);
    await expect(memberRow(dialog, 'Ann')).toHaveAttribute('data-online', 'true');
    expect(deviceErrors).toEqual([]);
  });

  test('three phones reserve at the same moment: every device shows the same order [S13][F-M04-08][F-M08-08]', async ({ page: tv, openDevice, pageErrors, deviceErrors }) => {
    const invite = await startTvRoom(tv);
    const people = [
      { name: 'Ann', query: 'amazing grace', songs: [GRACE.karaoke, GRACE.instrumental, GRACE.lyrics] },
      { name: 'Ben', query: 'auld lang syne', songs: [AULD.karaoke, AULD.instrumental, AULD.lyrics] },
      { name: 'Cho', query: 'greensleeves', songs: [GREEN.karaoke, GREEN.instrumental, GREEN.lyrics] },
    ];
    const phones: Page[] = [];
    for (const [index, person] of people.entries()) {
      const phone = await openDevice(person.name);
      if (index === 1) await joinByCode(phone, invite.code, person.name);
      else await joinByLink(phone, invite.link, person.name);
      await search(phone, person.query);
      phones.push(phone);
    }
    await expect(memberCount(tv)).toHaveAttribute('data-count', '4');

    // Three rounds; in each, all three press "Reserve" together.
    for (let round = 0; round < 3; round += 1) {
      await Promise.all(phones.map((phone, index) => reserve(phone, people[index]!.songs[round]!)));
    }

    // Nine songs: one on screen, eight waiting — nothing lost, nothing twice.
    await expect(tv.getByTestId('tv-queue-count')).toHaveAttribute('data-count', '8');
    for (const phone of phones) await expect(phone.getByTestId('queue-item')).toHaveCount(8);
    const order = await queueOrder(phones[0]!);
    expect(new Set(order).size).toBe(9);
    for (const phone of phones.slice(1)) expect(await queueOrder(phone)).toEqual(order);
    // The TV lists the next six and counts the rest.
    await expect(tv.getByTestId('tv-queue-item')).toHaveCount(6);
    await expect(tv.getByTestId('tv-queue-more')).toHaveText('+2 more');
    expect(await queueOrder(tv)).toEqual(order.slice(0, 7));
    await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');

    // Every song carries the name of who reserved it, three each.
    const bylines = [(await phones[0]!.getByTestId('queue-current').textContent()) ?? '', ...(await phones[0]!.getByTestId('queue-item').getByTestId('queue-byline').allTextContents())];
    for (const person of people) expect(bylines.filter((line) => line.includes(`by ${person.name}`))).toHaveLength(3);

    // Two people want the same song at the same moment: it is reserved once, and only one of them is told "reserved".
    const [ann, ben] = [phones[0]!, phones[1]!];
    await Promise.all([search(ann, 'twinkle'), search(ben, 'twinkle')]);
    await Promise.all([reserve(ann, TWINKLE), reserve(ben, TWINKLE)]);
    for (const phone of phones) await expect(phone.getByTestId('queue-item')).toHaveCount(9);
    const twinkle = ann.getByTestId('queue-item').filter({ hasText: TWINKLE });
    await expect(twinkle).toHaveCount(1);
    const winner = ((await twinkle.getByTestId('queue-byline').textContent()) ?? '').includes('by Ann') ? ann : ben;
    const loser = winner === ann ? ben : ann;
    await expect(toast(loser, 'This song is already reserved.')).toBeVisible();
    await expect(toast(loser, `Reserved: ${TWINKLE}`)).toHaveCount(0);
    expect(await queueOrder(ben)).toEqual(await queueOrder(ann));
    expect([...pageErrors, ...deviceErrors]).toEqual([]);
  });

  test('guests reserve and cancel their own songs; the host decides what else they may do [F-M08-03][F-M08-02][F-M04-11]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const ann = await openDevice('Ann');
    const ben = await openDevice('Ben');
    await joinByLink(ann, invite.link, 'Ann');
    await joinByCode(ben, invite.code, 'Ben');

    // A guest reserves; "play now" (which would replace the song on screen) is not offered.
    await search(ann, 'amazing grace');
    await expect(card(ann, GRACE.karaoke).getByTestId('reserve')).toBeVisible();
    await expect(ann.getByTestId('play-now')).toHaveCount(0);
    for (const title of [GRACE.karaoke, GRACE.instrumental, GRACE.lyrics]) await reserve(ann, title);
    await search(ben, 'auld lang syne');
    await reserve(ben, AULD.karaoke);
    await expectPlaying(tv, GRACE.karaoke);
    await expect(tv.getByTestId('tv-queue-item')).toHaveCount(3);

    // In the queue a guest can cancel their own songs — not other people's — and cannot change the order.
    await ann.getByTestId('nav-queue').click();
    const annRows = ann.getByTestId('queue-item');
    await expect(annRows).toHaveCount(3);
    await expect(annRows.filter({ hasText: GRACE.instrumental }).getByTestId('queue-remove')).toBeVisible();
    await expect(annRows.filter({ hasText: AULD.karaoke }).getByTestId('queue-remove')).toHaveCount(0);
    // The first waiting song says it is next; each phone marks its own reservations.
    await expect(annRows.first().getByTestId('queue-next-badge')).toBeVisible();
    await expect(ann.getByTestId('queue-next-badge')).toHaveCount(1);
    await expect(annRows.filter({ hasText: GRACE.instrumental }).getByTestId('queue-mine-badge')).toBeVisible();
    await expect(annRows.filter({ hasText: GRACE.lyrics }).getByTestId('queue-mine-badge')).toBeVisible();
    await expect(annRows.filter({ hasText: AULD.karaoke }).getByTestId('queue-mine-badge')).toHaveCount(0);
    for (const id of ['queue-up', 'queue-down', 'queue-jump', 'queue-play-next', 'queue-clear', 'queue-allow-duplicates']) await expect(ann.getByTestId(id)).toHaveCount(0);
    await ben.getByTestId('nav-queue').click();
    await expect(ben.getByTestId('queue-item').filter({ hasText: AULD.karaoke }).getByTestId('queue-remove')).toBeVisible();
    await expect(ben.getByTestId('queue-item').filter({ hasText: GRACE.lyrics }).getByTestId('queue-remove')).toHaveCount(0);
    await expect(ben.getByTestId('queue-mine-badge')).toHaveCount(1);
    await expect(ben.getByTestId('queue-item').filter({ hasText: AULD.karaoke }).getByTestId('queue-mine-badge')).toBeVisible();

    // Guests may pause and skip — until the host says otherwise.
    await ann.getByTestId('player-toggle').click();
    await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'paused');
    await ann.getByTestId('player-toggle').click();
    await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    const dialog = await openRoomDialog(tv);
    await expect(dialog.getByTestId('room-perm-playback')).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.getByTestId('room-perm-queueOrder')).toHaveAttribute('aria-checked', 'false');
    await dialog.getByTestId('room-perm-playback').click();
    await expect(ann.getByTestId('player-toggle')).toBeDisabled();
    await expect(ann.getByTestId('player-next')).toBeDisabled();
    await expect(ben.getByTestId('player-next')).toBeDisabled();
    // The host's own controls are not affected.
    await tv.keyboard.press('Escape');
    await tv.getByTestId('player-toggle').click();
    await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'paused');
    await tv.getByTestId('player-toggle').click();
    await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');

    // The host lets guests manage the queue: order, play at once, other people's songs.
    await openRoomDialog(tv);
    await dialog.getByTestId('room-perm-queueOrder').click();
    await expect(annRows.filter({ hasText: AULD.karaoke }).getByTestId('queue-remove')).toBeVisible();
    await expect(ann.getByTestId('queue-clear')).toBeVisible();
    await annRows.filter({ hasText: AULD.karaoke }).getByTestId('queue-up').click();
    await expect(tv.getByTestId('tv-queue-item').nth(1)).toContainText(AULD.karaoke);
    expect(await queueOrder(ben)).toEqual(await queueOrder(tv));
    await ann.getByTestId('nav-search').click();
    await expect(card(ann, GRACE.other).getByTestId('play-now')).toBeVisible();
    await card(ann, GRACE.other).getByTestId('play-now').click();
    await expectPlaying(tv, GRACE.other);
    await expect(tv.getByTestId('now-playing')).toContainText('by Ann');
  });

  test('a second device of the host gets all permissions through the host QR code [F-M08-03]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const guest = await openDevice('guest');
    await joinByLink(guest, invite.link, 'Gil');

    const dialog = await openRoomDialog(tv);
    await dialog.getByTestId('room-host-remote').click();
    const hostLink = await scanQr(dialog.getByTestId('room-host-qr'));
    expect(new URL(hostLink).hash).toMatch(/^#h=[A-Za-z0-9_-]{22,}$/);
    expect(hostLink).not.toBe(invite.link);

    const hostPhone = await openDevice('host phone');
    await hostPhone.goto(hostLink);
    await expect(hostPhone.getByTestId('join-invited')).toContainText("This is the host's remote");
    await hostPhone.getByTestId('join-name').fill('Hana');
    await hostPhone.getByTestId('join-submit').click();
    await expectInRoom(hostPhone);
    await expect(memberRow(dialog, 'Hana')).toHaveAttribute('data-role', 'host');
    await expect(memberRow(dialog, 'Hana')).toHaveAttribute('data-device', 'remote');
    // Hosts are not removed by other hosts; guests can be.
    await expect(memberRow(dialog, 'Hana').getByTestId('room-kick')).toHaveCount(0);
    await expect(memberRow(dialog, 'Gil').getByTestId('room-kick')).toBeVisible();

    // The host's phone: play at once, the rules of the room, and removing a guest.
    await search(hostPhone, 'amazing grace');
    await card(hostPhone, GRACE.karaoke).getByTestId('play-now').click();
    await expectPlaying(tv, GRACE.karaoke);
    const phoneDialog = await openRoomDialog(hostPhone);
    await expect(phoneDialog.getByTestId('room-host-tools')).toBeVisible();
    await expect(phoneDialog.getByTestId('room-end')).toBeVisible();
    // With another host in the room, this one may also just leave.
    await expect(phoneDialog.getByTestId('room-leave')).toBeVisible();
    await memberRow(phoneDialog, 'Gil').getByTestId('room-kick').click();
    await memberRow(phoneDialog, 'Gil').getByTestId('room-kick-yes').click();
    await expect(guest.getByTestId('room-closed')).toContainText('The host removed you from the room.');

    // A guest sees no host tools, and no way to end the room.
    const other = await openDevice('other guest');
    await joinByCode(other, invite.code, 'Ola');
    const guestDialog = await openRoomDialog(other);
    await expect(guestDialog.getByTestId('room-members')).toBeVisible();
    for (const id of ['room-host-tools', 'room-end', 'room-kick', 'room-host-remote', 'room-rotate']) await expect(guestDialog.getByTestId(id)).toHaveCount(0);
    await expect(guestDialog.getByTestId('room-leave')).toBeVisible();
  });

  test('the host removes a guest, renews the invitation and ends the room; old codes and links stop working [F-M08-04][F-M08-05][F-M07-06]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const ann = await openDevice('Ann');
    const ben = await openDevice('Ben');
    await joinByLink(ann, invite.link, 'Ann');
    await joinByLink(ben, invite.link, 'Ben');
    await search(ann, 'amazing grace');
    await reserve(ann, GRACE.karaoke);
    await reserve(ann, GRACE.lyrics);
    await expectPlaying(tv, GRACE.karaoke);

    // Remove Ann: her phone is told, her songs stay.
    const dialog = await openRoomDialog(tv);
    await expect(dialog.getByTestId('room-member-count')).toHaveAttribute('data-count', '3');
    await memberRow(dialog, 'Ann').getByTestId('room-kick').click();
    await expect(memberRow(dialog, 'Ann')).toContainText('Remove Ann from the room?');
    await memberRow(dialog, 'Ann').getByTestId('room-kick-yes').click();
    await expect(dialog.getByTestId('room-member-count')).toHaveAttribute('data-count', '2');
    await expect(memberRow(dialog, 'Ann')).toHaveCount(0);
    await expect(ann.getByTestId('remote-join')).toBeVisible();
    await expect(ann.getByTestId('room-closed')).toContainText('The host removed you from the room.');
    // The QR code she scanned is not offered again by itself: she is asked for the code.
    await expect(ann.getByTestId('join-invited')).toHaveCount(0);
    await expect(ann.getByTestId('join-code')).toBeVisible();
    await expect(tv.getByTestId('tv-queue-item')).toContainText(GRACE.lyrics);
    await expectPlaying(tv, GRACE.karaoke);

    // A new code and QR code: the old ones are dead, people in the room stay.
    // Renewing is asked once first; cancelling keeps the code as it is.
    await dialog.getByTestId('room-rotate').click();
    await expect(dialog.getByTestId('room-rotate-confirm')).toContainText('will stop working');
    await dialog.getByTestId('room-rotate-cancel').click();
    await expect(dialog.getByTestId('room-code')).toHaveAttribute('data-code', invite.code);
    await dialog.getByTestId('room-rotate').click();
    await dialog.getByTestId('room-rotate-yes').click();
    await expect(toast(tv, 'A new code and QR code are ready.')).toBeVisible();
    await expect(dialog.getByTestId('room-code')).not.toHaveAttribute('data-code', invite.code);
    const renewed = await readInvite(dialog);
    expect(renewed.code).not.toBe(invite.code);
    expect(renewed.link).not.toBe(invite.link);
    await ann.getByTestId('join-code').fill(invite.code);
    await ann.getByTestId('join-submit').click();
    await expect(ann.getByTestId('join-failure')).toContainText('No room with this code or link');
    await ann.goto(invite.link);
    await ann.getByTestId('join-name').fill('Ann');
    await ann.getByTestId('join-submit').click();
    await expect(ann.getByTestId('join-failure')).toContainText('No room with this code or link');
    // The dead link is given up: the code on the screen is the way in.
    await expect(ann.getByTestId('join-code')).toBeVisible();
    await expectInRoom(ben);
    await search(ben, 'auld lang syne');
    await reserve(ben, AULD.karaoke);
    await expect(tv.getByTestId('tv-queue-item')).toHaveCount(2);
    // With the new code Ann is welcome again.
    await ann.getByTestId('join-code').fill(renewed.code);
    await ann.getByTestId('join-submit').click();
    await expectInRoom(ann);
    await expect(dialog.getByTestId('room-member-count')).toHaveAttribute('data-count', '3');

    // End the room: every device is told, and nothing leads into it any more.
    await dialog.getByTestId('room-end').click();
    await expect(dialog.getByTestId('room-confirm')).toContainText('End the room for everyone?');
    await dialog.getByTestId('room-confirm-yes').click();
    await expect(tv.getByTestId('tv-start')).toBeVisible();
    await expect(tv.getByTestId('room-closed')).toContainText('The room has ended.');
    for (const phone of [ann, ben]) {
      await expect(phone.getByTestId('remote-join')).toBeVisible();
      await expect(phone.getByTestId('room-closed')).toContainText('The room has ended.');
    }
    await ben.getByTestId('join-code').fill(renewed.code);
    await ben.getByTestId('join-submit').click();
    await expect(ben.getByTestId('join-failure')).toContainText('No room with this code or link');
    await ann.goto(renewed.link);
    await ann.getByTestId('join-submit').click();
    await expect(ann.getByTestId('join-failure')).toContainText('No room with this code or link');
    // A phone that was in the room does not come back to it by itself either.
    await ben.reload();
    await expect(ben.getByTestId('join-form')).toBeVisible();
    await expect(ben.getByTestId('join-resuming')).toHaveCount(0);

    // The TV can start again: a new room, with another code.
    await tv.getByTestId('tv-start-button').click();
    await expect(tv.getByTestId('tv')).toHaveAttribute('data-room', 'active');
    const next = await readInvite(tv);
    expect([invite.code, renewed.code]).not.toContain(next.code);
    await expect(tv.getByTestId('tv-queue-empty')).toBeVisible();
  });

  test('a guest leaves; the room goes on with their songs [F-M08-02]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const ann = await openDevice('Ann');
    await joinByLink(ann, invite.link, 'Ann');
    await search(ann, 'amazing grace');
    await reserve(ann, GRACE.karaoke);
    await reserve(ann, GRACE.lyrics);
    await expectPlaying(tv, GRACE.karaoke);

    // A new name shows next to the songs already reserved.
    const dialog = await openRoomDialog(ann);
    await dialog.getByTestId('room-name').fill('Annika');
    await dialog.getByTestId('room-name-save').click();
    await expect(tv.getByTestId('now-playing')).toContainText('by Annika');
    await expect(tv.getByTestId('tv-queue-item')).toContainText('by Annika');

    await dialog.getByTestId('room-leave').click();
    await expect(dialog.getByTestId('room-confirm')).toContainText('Leave this room?');
    await dialog.getByTestId('room-confirm-yes').click();
    await expect(ann.getByTestId('room-closed')).toContainText('You left the room.');
    await expect(memberCount(tv)).toHaveAttribute('data-count', '1');
    await expectPlaying(tv, GRACE.karaoke);
    await expect(tv.getByTestId('tv-queue-item')).toContainText(GRACE.lyrics);
    // The only host cannot leave, only end the room.
    const tvDialog = await openRoomDialog(tv);
    await expect(tvDialog.getByTestId('room-end')).toBeVisible();
    await expect(tvDialog.getByTestId('room-leave')).toHaveCount(0);
  });
});

test.describe('staying connected [M07]', () => {
  test.use({ viewport: TV_VIEWPORT });

  test('a phone that loses the network catches up when it is back; reloads continue the same place [F-M07-04][F-M08-07]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const ann = await openDevice('Ann');
    const ben = await openDevice('Ben');
    await joinByLink(ann, invite.link, 'Ann');
    await joinByLink(ben, invite.link, 'Ben');
    await search(ann, 'amazing grace');
    await reserve(ann, GRACE.karaoke);
    await expectPlaying(tv, GRACE.karaoke);
    const tvDialog = await openRoomDialog(tv);
    const annId = await memberRow(tvDialog, 'Ann').getAttribute('data-member-id');
    await expect(memberRow(tvDialog, 'Ann')).toHaveAttribute('data-online', 'true');

    // Ann's phone loses its network: it says so, the others see her as away, and nothing she presses is lost silently.
    await ann.context().setOffline(true);
    await expect(ann.getByTestId('room-status-bar')).toContainText('No network');
    await expect(memberRow(tvDialog, 'Ann')).toHaveAttribute('data-online', 'false');
    await expect(memberRow(tvDialog, 'Ann')).toContainText('Away');
    await reserve(ann, GRACE.lyrics);
    await expect(toast(ann, 'Not connected to the room right now.')).toBeVisible();

    // Meanwhile the room goes on.
    await search(ben, 'auld lang syne');
    await reserve(ben, AULD.karaoke);
    await reserve(ben, AULD.lyrics);
    await ben.getByTestId('player-next').click();
    await expectPlaying(tv, AULD.karaoke);
    await expect(ann.getByTestId('now-playing-title')).toHaveText(GRACE.karaoke);

    // Back online: the phone reconnects by itself and shows the room as it is now.
    await ann.context().setOffline(false);
    await expect(ann.getByTestId('room-status-bar')).toHaveCount(0);
    await expect(ann.getByTestId('now-playing-title')).toHaveText(AULD.karaoke);
    await expect(ann.getByTestId('queue-item')).toHaveCount(1);
    expect(await queueOrder(ann)).toEqual(await queueOrder(tv));
    await expect(memberRow(tvDialog, 'Ann')).toHaveAttribute('data-online', 'true');
    await expect(memberRow(tvDialog, 'Ann')).toHaveAttribute('data-member-id', annId!);
    await reserve(ann, GRACE.lyrics);
    await expect(tv.getByTestId('tv-queue-item')).toHaveCount(2);

    // The phone's browser is reloaded: no form, the same guest, the current state.
    await ann.reload();
    await expectInRoom(ann);
    await expect(ann.getByTestId('now-playing-title')).toHaveText(AULD.karaoke);
    await expect(ann.getByTestId('queue-item')).toHaveCount(2);
    await expect(tvDialog.getByTestId('room-member-count')).toHaveAttribute('data-count', '3');
    await expect(memberRow(tvDialog, 'Ann')).toHaveAttribute('data-member-id', annId!);

    // The TV is reloaded (or switched off and on): it is the screen of its room again and goes on with the song.
    await tv.keyboard.press('Escape');
    await seekTo(tv, 90);
    // (The position of the song is noted every five seconds.)
    await expect.poll(() => tv.evaluate(() => (JSON.parse(localStorage.getItem('gk.session.pos.v1') ?? '{}') as { seconds?: number }).seconds ?? 0), { timeout: 12_000 }).toBeGreaterThanOrEqual(90);
    await tv.reload();
    await expect(tv.getByTestId('tv')).toHaveAttribute('data-room', 'active');
    await expectPlaying(tv, AULD.karaoke);
    expect((await fakePlayerState(tv))?.time).toBeGreaterThanOrEqual(60);
    await expect(tv.getByTestId('room-code').first()).toHaveAttribute('data-code', invite.code);
    await expect(tv.getByTestId('tv-queue-item')).toHaveCount(2);
    await expect(memberCount(tv)).toHaveAttribute('data-count', '3');
    await expect(ben.getByTestId('remote-player')).toHaveAttribute('data-screen', 'on');
  });

  test('the same guest in two tabs: the newer one takes over, and either can take it back [F-M08-07]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const first = await openDevice('first tab');
    await joinByLink(first, invite.link, 'Ann');
    await expect(memberCount(tv)).toHaveAttribute('data-count', '2');

    // A second tab of the same browser comes back to the same place.
    const second = await first.context().newPage();
    await second.goto('/en/remote/');
    await expectInRoom(second);
    await expect(first.getByTestId('room-closed')).toContainText('opened in another tab');
    await expect(memberCount(tv)).toHaveAttribute('data-count', '2');
    // The first tab takes the connection back: now the second one is told.
    await first.getByTestId('room-reconnect').click();
    await expectInRoom(first);
    await expect(second.getByTestId('room-closed')).toContainText('opened in another tab');
    await expect(memberCount(tv)).toHaveAttribute('data-count', '2');
    await search(first, 'amazing grace');
    await reserve(first, GRACE.karaoke);
    await expectPlaying(tv, GRACE.karaoke);
  });

  test('without a screen nothing plays, and the remote says so; songs wait for the screen [F-M07-03]', async ({ page: tv, openDevice }) => {
    const invite = await startTvRoom(tv);
    const phone = await openDevice('phone');
    await joinByLink(phone, invite.link, 'Mina');
    await search(phone, 'amazing grace');
    await reserve(phone, GRACE.karaoke);
    await expectPlaying(tv, GRACE.karaoke);
    await expect(phone.getByTestId('remote-player')).toHaveAttribute('data-screen', 'on');

    // The TV goes away (switched off, browser closed).
    const context = tv.context();
    await tv.close();
    await expect(phone.getByTestId('remote-player')).toHaveAttribute('data-screen', 'off');
    await expect(phone.getByTestId('remote-no-screen')).toContainText('The screen is not connected right now.');
    await expect(phone.getByTestId('player-status')).toHaveText('No screen connected');
    // Reservations are still taken.
    await reserve(phone, GRACE.lyrics);
    await phone.getByTestId('nav-queue').click();
    await expect(phone.getByTestId('queue-item')).toHaveCount(1);

    // The TV comes back: it continues the room, and the remote sees the screen again.
    const again = await context.newPage();
    await installFakeYouTube(again);
    await presetFakeYouTube(again, { defaultDuration: LONG_SONG_SEC });
    await again.goto('/en/tv/');
    await expect(again.getByTestId('tv')).toHaveAttribute('data-room', 'active');
    await expectPlaying(again, GRACE.karaoke);
    await expect(again.getByTestId('tv-queue-item')).toContainText(GRACE.lyrics);
    await expect(phone.getByTestId('remote-player')).toHaveAttribute('data-screen', 'on');
    await expect(phone.getByTestId('remote-no-screen')).toHaveCount(0);
    await expect(phone.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
  });
});

test.describe('rooms on the start screen [M08]', () => {
  test('the start screen opens a room without interrupting the song, and keeps the songs when the room ends [F-M08-01][F-M08-05][F-M07-03]', async ({ page, openDevice, pageErrors, deviceErrors }) => {
    await presetFakeYouTube(page, { defaultDuration: LONG_SONG_SEC });
    await page.goto('/en/');
    await playSong(page, 'amazing grace', GRACE.karaoke);
    await reserve(page, GRACE.instrumental);
    await reserve(page, GRACE.lyrics);
    await expect(page.getByTestId('queue-item')).toHaveCount(2);
    await seekTo(page, 100);
    const before = await queueOrder(page);

    // "Connect phones": this browser becomes the screen of a new room, and the song goes on.
    await page.getByTestId('open-room').click();
    const dialog = page.getByTestId('room-dialog');
    await expect(dialog.getByTestId('room-intro')).toBeVisible();
    await dialog.getByTestId('room-create').click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-room', 'active');
    await expect(dialog.getByTestId('room-connection')).toHaveAttribute('data-status', 'online');
    const invite = await readInvite(dialog);
    expect(await queueOrder(page)).toEqual(before);
    const player = await fakePlayerState(page);
    expect(player?.players).toBe(1);
    expect(player?.state).toBe(1);
    expect(player?.time).toBeGreaterThanOrEqual(100);
    await expect(page.getByTestId('open-room-count')).toHaveText('1');
    await page.keyboard.press('Escape');

    // A phone joins and reserves; the start screen shows it like its own songs.
    const phone = await openDevice('phone');
    await joinByLink(phone, invite.link, 'Kim');
    await expect(page.getByTestId('open-room-count')).toHaveText('2');
    await expect(phone.getByTestId('now-playing-title')).toHaveText(GRACE.karaoke);
    await phone.getByTestId('nav-queue').click();
    await expect(phone.getByTestId('queue-item')).toHaveCount(2);
    expect(await queueOrder(phone)).toEqual(before);
    await phone.getByTestId('nav-search').click();
    await search(phone, 'auld lang syne');
    await reserve(phone, AULD.karaoke);
    await expect(page.getByTestId('queue-item')).toHaveCount(3);
    await expect(page.getByTestId('queue-item').last().getByTestId('queue-byline')).toContainText('by Kim');
    // The start screen keeps all its controls (it is the host).
    await page.getByTestId('queue-item').last().getByTestId('queue-up').click();
    await expect(phone.getByTestId('queue-item').nth(1)).toContainText(AULD.karaoke);
    // Both devices get the same order from the server; the one that moved may see it a moment later.
    await expect.poll(async () => JSON.stringify(await queueOrder(phone)) === JSON.stringify(await queueOrder(page))).toBe(true);
    // The host removes the first waiting song by mistake and puts it back: it returns to its place on every device.
    const titlesOf = (target: typeof page) => target.getByTestId('queue-item').getByTestId('queue-title').allTextContents();
    const ordered = await titlesOf(page);
    await page.getByTestId('queue-item').first().getByTestId('queue-remove').click();
    await expect(phone.getByTestId('queue-item')).toHaveCount(2);
    await page.getByTestId('toast').filter({ hasText: ordered[0]! }).getByTestId('toast-action').click();
    await expect.poll(() => titlesOf(phone)).toEqual(ordered);
    await expect.poll(() => titlesOf(page)).toEqual(ordered);
    const inRoom = await queueOrder(page);

    // End the room: the phone is told; this screen goes on singing alone with the songs of the room.
    const again = await openRoomDialog(page);
    await again.getByTestId('room-end').click();
    await again.getByTestId('room-confirm-yes').click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-room', 'idle');
    await expect(toast(page, 'The room has ended. Its songs stay on this screen.')).toBeVisible();
    await expect(phone.getByTestId('room-closed')).toContainText('The room has ended.');
    expect(await queueOrder(page)).toEqual(inRoom);
    await expectPlaying(page, GRACE.karaoke);
    expect((await fakePlayerState(page))?.players).toBe(1);
    expect((await fakePlayerState(page))?.time).toBeGreaterThanOrEqual(100);
    await expect(page.getByTestId('open-room')).toHaveAttribute('data-room', 'none');

    // They are this browser's songs again: still there after a reload, and the queue works as before.
    await page.reload();
    await expectPlaying(page, GRACE.karaoke);
    await expect(page.getByTestId('queue-item')).toHaveCount(3);
    expect(await queueOrder(page)).toEqual(inRoom);
    await page.getByTestId('queue-item').first().getByTestId('queue-remove').click();
    await expect(page.getByTestId('queue-item')).toHaveCount(2);
    expect([...pageErrors, ...deviceErrors]).toEqual([]);
  });

  test('a song sung on YouTube itself shows on the phones, and the room goes on afterwards [F-M03-09][F-M07-03]', async ({ page, openDevice, pageErrors, deviceErrors }) => {
    const REFUSED = 'Mossfield - Quartz Harbor (Karaoke Version)';
    await page.context().route('https://www.youtube.com/watch**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>YouTube</title>' }));
    await page.goto('/en/');
    await page.getByTestId('open-room').click();
    const dialog = page.getByTestId('room-dialog');
    await dialog.getByTestId('room-create').click();
    await expect(dialog.getByTestId('room-connection')).toHaveAttribute('data-status', 'online');
    const invite = await readInvite(dialog);
    await page.keyboard.press('Escape');
    const phone = await openDevice('phone');
    await joinByLink(phone, invite.link, 'Kim');

    // The phone reserves a video that only plays on YouTube, and another song after it.
    await search(phone, 'quartz harbor');
    await reserve(phone, REFUSED);
    await search(phone, 'amazing grace');
    await reserve(phone, GRACE.karaoke);
    await expect(page.getByTestId('player-error-reason')).toHaveAttribute('data-code', 'PLAYER_EMBED_BLOCKED');
    await expect(phone.getByTestId('player-status')).toHaveAttribute('data-status', 'error');

    // The screen opens it on YouTube: every phone sees that, and can keep reserving.
    const [tab] = await Promise.all([page.context().waitForEvent('page'), page.getByTestId('player-error-open').click()]);
    await tab.close();
    await expect(page.getByTestId('player-external')).toBeVisible();
    await expect(phone.getByTestId('player-status')).toHaveText('Playing on YouTube');
    await search(phone, 'auld lang syne');
    await reserve(phone, AULD.karaoke);
    await expect(page.getByTestId('queue-item')).toHaveCount(2);

    // The phone says the song is over ("next"): the screen plays the next reserved song of the room.
    await phone.getByTestId('player-next').click();
    await expectPlaying(page, GRACE.karaoke);
    await expect(page.getByTestId('player-external')).toHaveCount(0);
    await expect(phone.getByTestId('player-status')).not.toHaveText('Playing on YouTube');
    expect([...pageErrors, ...deviceErrors]).toEqual([]);
  });

  test('a browser that opened a room comes back to it after a reload [F-M07-04]', async ({ page, openDevice }) => {
    await presetFakeYouTube(page, { defaultDuration: LONG_SONG_SEC });
    await page.goto('/en/');
    await page.getByTestId('open-room').click();
    await page.getByTestId('room-create').click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-room', 'active');
    const invite = await readInvite(page.getByTestId('room-dialog'));
    await page.keyboard.press('Escape');
    const phone = await openDevice('phone');
    await joinByCode(phone, invite.code, 'Kim');
    await search(phone, 'amazing grace');
    await reserve(phone, GRACE.karaoke);
    await reserve(phone, GRACE.lyrics);
    await expectPlaying(page, GRACE.karaoke);

    await page.reload();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-room', 'active');
    await expectPlaying(page, GRACE.karaoke);
    await expect(page.getByTestId('queue-item')).toHaveCount(1);
    await expect(page.getByTestId('open-room-count')).toHaveText('2');
    const dialog = await openRoomDialog(page);
    await expect(dialog.getByTestId('room-code')).toHaveAttribute('data-code', invite.code);
    // Still the host: the tools are there.
    await expect(dialog.getByTestId('room-host-tools')).toBeVisible();
    await expect(phone.getByTestId('remote-player')).toHaveAttribute('data-screen', 'on');
  });

  test('with rooms switched off by the operator nothing offers them [F-M14-03]', async ({ page, admin }) => {
    await admin.setSetting('features', { rooms: false });
    await page.goto('/en/');
    await expect(page.getByTestId('open-settings')).toBeVisible();
    await expect(page.getByTestId('open-room')).toHaveCount(0);
    await page.goto('/en/tv/');
    await expect(page.getByTestId('rooms-disabled')).toContainText('This feature is currently turned off.');
    await expect(page.getByTestId('tv-start-button')).toHaveCount(0);
    await page.goto('/en/remote/');
    await expect(page.getByTestId('rooms-disabled')).toContainText('This feature is currently turned off.');
    await expect(page.getByTestId('join-form')).toHaveCount(0);
    // The way back to singing alone is still there.
    await page.getByTestId('join-solo').click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-variant', 'stage');
  });
});

test.describe('rooms in Korean and on small phones [M08]', () => {
  test('the invitation address works without a language, and the remote fits a small phone [F-M08-01][F-M01-01]', async ({ page: tv, openDevice }) => {
    await tv.setViewportSize(TV_VIEWPORT);
    const invite = await startTvRoom(tv, 'ko');
    await expect(tv.getByTestId('tv-waiting')).toContainText('QR코드를 스캔해서 노래를 예약하세요');

    // A phone set to Korean lands on the Korean remote; the address typed by hand (/j) asks for the code.
    const phone = await openDevice('small phone', { viewport: { width: 320, height: 568 }, locale: 'ko-KR' });
    await phone.goto('/j');
    await expect(phone).toHaveURL(/\/ko\/remote\/$/);
    await expect(phone.getByTestId('join-code')).toBeVisible();
    await phone.getByTestId('join-code').fill(invite.code);
    await phone.getByTestId('join-name').fill('민준');
    await phone.getByTestId('join-submit').click();
    await expectInRoom(phone);
    await search(phone, 'amazing grace');
    await reserve(phone, GRACE.karaoke);
    await reserve(phone, GRACE.lyrics);
    await expectPlaying(tv, GRACE.karaoke);
    await expect(tv.getByTestId('now-playing')).toContainText('예약자 민준');

    // Everything of the remote is reachable on a 320 px phone.
    expect(await horizontalOverflow(phone)).toBeLessThanOrEqual(0);
    for (const id of ['player-toggle', 'player-next', 'open-screen-settings', 'open-room']) await phone.getByTestId(id).click({ trial: true });
    const dialog = await openRoomDialog(phone);
    await expect(dialog.getByTestId('room-qr')).toHaveAttribute('data-ready', 'true');
    expect(await scanQr(dialog.getByTestId('room-qr'))).toBe(invite.link);
    expect(await horizontalOverflow(phone)).toBeLessThanOrEqual(0);
  });
});
