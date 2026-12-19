import type { Page } from '@playwright/test';
import { expect, horizontalOverflow, test, searchBox } from '../support/e2e';
import { fakePlayerState, presetFakeYouTube } from '../support/fake-youtube';

/**
 * M10 — car mode (work order §12): a large-button screen for a passenger behind a safety notice.
 * What a browser cannot do in a car is stated on the screen. Sound through real car Bluetooth and
 * the behaviour with a locked phone need a real device (D-M10-01, D-M10-02).
 */

const GRACE = { karaoke: 'Traditional - Amazing Grace (Karaoke Version)', lyrics: 'Traditional - Amazing Grace (Lyrics)' };

/** A browser stand-in for the Screen Wake Lock API: counts what the page asks for. */
async function installFakeWakeLock(page: Page, mode: 'grant' | 'refuse' | 'missing'): Promise<void> {
  await page.addInitScript((kind) => {
    const state = { requests: 0, active: 0 };
    (window as unknown as { __gkWakeLock: typeof state }).__gkWakeLock = state;
    if (kind === 'missing') {
      Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get: () => undefined });
      // `'wakeLock' in navigator` must be false as well.
      delete (Navigator.prototype as unknown as Record<string, unknown>).wakeLock;
      return;
    }
    const api = {
      request: async () => {
        state.requests += 1;
        if (kind === 'refuse') throw new DOMException('refused', 'NotAllowedError');
        state.active += 1;
        const listeners: Array<() => void> = [];
        let released = false;
        return {
          release: async () => {
            if (released) return;
            released = true;
            state.active -= 1;
            listeners.forEach((listener) => listener());
          },
          addEventListener: (_type: string, listener: () => void) => void listeners.push(listener),
        };
      },
    };
    Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get: () => api });
  }, mode);
}
const wakeLockState = (page: Page) => page.evaluate(() => (window as unknown as { __gkWakeLock: { requests: number; active: number } }).__gkWakeLock);

async function carSearch(page: Page, query: string): Promise<void> {
  await page.getByTestId('car-search-input').fill(query);
  await page.getByTestId('car-search-submit').click();
  await expect(page.getByTestId('car-results')).toHaveAttribute('data-query', query);
}
const result = (page: Page, title: string) => page.getByTestId('car-result').filter({ has: page.getByTestId('car-result-title').getByText(title, { exact: true }) });

test.describe('Car mode [M10]', () => {
  test('nothing can be operated before the safety notice is acknowledged — on every visit [F-M10-02]', async ({ page, pageErrors }) => {
    await presetFakeYouTube(page, {});
    await installFakeWakeLock(page, 'grant');
    await page.goto('/ko/car/');
    const safety = page.getByTestId('car-safety');
    await expect(safety).toBeVisible();
    await expect(safety).toContainText('운전 중에는 절대 검색하거나 화면을 조작하지 마세요');
    // No search field, no player, no controls yet — and the screen lock has not been asked for.
    for (const id of ['car-search-input', 'car-toggle', 'car-next', 'car-player', 'car-queue']) await expect(page.getByTestId(id)).toHaveCount(0);
    await expect(page.getByTestId('car')).toHaveAttribute('data-open', 'false');
    expect((await wakeLockState(page)).requests).toBe(0);

    await page.getByTestId('car-safety-agree').click();
    await expect(page.getByTestId('car')).toHaveAttribute('data-open', 'true');
    await expect(page.getByTestId('car-search-input')).toBeVisible();
    await expect(page.getByTestId('car-reminder')).toContainText('운전 중에는 화면을 만지지 마세요');

    // The acknowledgement is not kept: a reload or a new visit asks again.
    await page.reload();
    await expect(page.getByTestId('car-safety')).toBeVisible();
    await expect(page.getByTestId('car-search-input')).toHaveCount(0);
    // "Go back" leaves car mode.
    await page.getByTestId('car-safety-back').click();
    await expect(page).toHaveURL(/\/ko\/$/);
    expect(pageErrors).toEqual([]);
  });

  test('search, play, reserve, control and the current song with large buttons — phone, sideways phone and car display [F-M10-01]', async ({ page, pageErrors }) => {
    await presetFakeYouTube(page, { defaultDuration: 120 });
    await installFakeWakeLock(page, 'grant');
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
      { width: 1280, height: 720 },
    ]) {
      const label = `${viewport.width}×${viewport.height}`;
      await page.setViewportSize(viewport);
      await page.goto('/en/car/');
      await page.evaluate(() => localStorage.clear());
      await page.reload();
      await page.getByTestId('car-safety-agree').click();
      await expect(page.getByTestId('car-nothing')).toBeVisible();
      await expect(page.getByTestId('car-toggle')).toBeDisabled();

      await carSearch(page, 'amazing grace');
      await result(page, GRACE.karaoke).getByTestId('car-play-now').click();
      await expect(page.getByTestId('car-now-title'), label).toHaveText(GRACE.karaoke);
      await expect(page.getByTestId('car-status')).toHaveAttribute('data-status', 'playing');
      await result(page, GRACE.lyrics).getByTestId('car-reserve').click();
      await expect(page.getByTestId('car-queue')).toHaveAttribute('data-count', '1');
      await expect(page.getByTestId('car-up-next')).toContainText(GRACE.lyrics);

      // Pause and resume with the big button; the player really follows.
      await page.getByTestId('car-toggle').click();
      await expect(page.getByTestId('car-status')).toHaveAttribute('data-status', 'paused');
      expect((await fakePlayerState(page))?.state, label).toBe(2); // YT.PlayerState.PAUSED
      await page.getByTestId('car-toggle').click();
      await expect(page.getByTestId('car-status')).toHaveAttribute('data-status', 'playing');

      // Everything that can be pressed is large, inside the screen, and nothing lies on the video.
      const check = await page.evaluate(() => {
        const small: string[] = [];
        const outside: string[] = [];
        for (const element of document.querySelectorAll<HTMLElement>('[data-testid="car"] button, [data-testid="car"] a, [data-testid="car"] input')) {
          const rect = element.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          const name = element.getAttribute('data-testid') ?? element.tagName;
          if (rect.height < 63.5 || rect.width < 63.5) small.push(`${name} ${Math.round(rect.width)}×${Math.round(rect.height)}`);
          if (rect.left < -0.5 || rect.right > window.innerWidth + 0.5) outside.push(name);
        }
        const frame = document.querySelector('[data-testid="player-frame"]')!;
        frame.scrollIntoView({ block: 'nearest' });
        const box = frame.getBoundingClientRect();
        const host = document.querySelector('[data-player-host]')!;
        const covered: string[] = [];
        for (const fx of [0.1, 0.5, 0.9]) {
          for (const fy of [0.1, 0.5, 0.9]) {
            const top = document.elementFromPoint(box.left + box.width * fx, box.top + box.height * fy);
            if (!top || !host.contains(top)) covered.push(`${fx},${fy}`);
          }
        }
        return { small, outside, covered, frame: { width: box.width, height: box.height } };
      });
      expect(check.small, `${label} small targets`).toEqual([]);
      expect(check.outside, label).toEqual([]);
      expect(check.covered, label).toEqual([]);
      expect(check.frame.width, label).toBeGreaterThanOrEqual(200);
      expect(check.frame.height, label).toBeGreaterThanOrEqual(200);
      expect(await horizontalOverflow(page), label).toBeLessThanOrEqual(0);

      // Next song, then cancel a reservation.
      await page.getByTestId('car-next').click();
      await expect(page.getByTestId('car-now-title')).toHaveText(GRACE.lyrics);
      await expect(page.getByTestId('car-queue')).toHaveAttribute('data-count', '0');
      await result(page, GRACE.karaoke).getByTestId('car-reserve').click();
      await expect(page.getByTestId('car-queue')).toHaveAttribute('data-count', '1');
      await page.getByTestId('car-queue-remove').click();
      await expect(page.getByTestId('car-queue')).toHaveAttribute('data-count', '0');
      // A removal tapped by mistake comes back with one tap, on a button as big as the other car buttons,
      // that does not go away by itself.
      const removed = page.getByTestId('toast').filter({ hasText: 'Reservation cancelled' });
      const undo = removed.getByTestId('toast-action');
      if (viewport.width === 390) await page.waitForTimeout(11_000); // once is enough: it used to go after 10 s
      await expect(undo).toBeVisible();
      const undoBox = (await undo.boundingBox())!;
      expect(undoBox.height, label).toBeGreaterThanOrEqual(64);
      expect((await removed.getByRole('button').last().boundingBox())!.height, label).toBeGreaterThanOrEqual(64);
      await undo.click();
      await expect(page.getByTestId('car-queue')).toHaveAttribute('data-count', '1');
      await page.getByTestId('car-queue-remove').click();
      await expect(page.getByTestId('car-queue')).toHaveAttribute('data-count', '0');
    }
    expect(pageErrors).toEqual([]);
  });

  test('a failed search says why and is tried again with one button; videos refused here are left out, doubtful ones are marked [F-M10-01][F-M03-08]', async ({ page, pageErrors }) => {
    await page.goto('/en/car/');
    await page.getByTestId('car-safety-agree').click();
    // The server cannot be reached: the message says so and offers to try again.
    await page.route('**/api/search?**', (route) => route.abort('connectionrefused'));
    await page.getByTestId('car-search-input').fill('amazing grace');
    await page.getByTestId('car-search-submit').click();
    await expect(page.getByTestId('car-search-error')).toContainText("Can't reach the noraebang server");
    await page.unroute('**/api/search?**');
    // Back again: the first result is refused here, the second may be.
    let refusedId = '';
    let doubtfulId = '';
    await page.route('**/api/search?**', async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { results: Array<{ videoId: string; playback?: string }> };
      [refusedId, doubtfulId] = [body.results[0]!.videoId, body.results[1]!.videoId];
      body.results[0]!.playback = 'blocked';
      body.results[1]!.playback = 'suspect';
      await route.fulfill({ response, json: body });
    });
    await page.getByTestId('car-search-retry').click();
    await expect(page.getByTestId('car-results')).toHaveAttribute('data-query', 'amazing grace');
    await expect(page.locator(`[data-testid="car-result"][data-video-id="${refusedId}"]`)).toHaveCount(0);
    await expect(page.getByTestId('car-results-hidden')).toHaveText("Left out because they can't play here: 1");
    await expect(page.locator(`[data-testid="car-result"][data-video-id="${doubtfulId}"]`).getByTestId('car-result-suspect')).toHaveText('May not play here');
    expect(pageErrors).toEqual([]);
  });

  test('the songs are the ones of this device: what was reserved on the start screen is there, and the way back keeps them [F-M10-01]', async ({ page }) => {
    await presetFakeYouTube(page, { defaultDuration: 120 });
    await installFakeWakeLock(page, 'grant');
    await page.goto('/en/');
    await (await searchBox(page)).fill('amazing grace');
    await page.getByTestId('search-input').press('Enter');
    const card = (title: string) => page.getByTestId('search-result').filter({ has: page.getByTestId('song-title').getByText(title, { exact: true }) });
    await card(GRACE.karaoke).getByTestId('play-now').click();
    await expect(page.getByTestId('now-playing-title')).toHaveText(GRACE.karaoke);
    await card(GRACE.lyrics).getByTestId('reserve').click();
    await expect(page.getByTestId('queue-count')).toHaveAttribute('data-count', '1');

    // The way in is in the settings.
    await page.getByTestId('open-settings').click();
    await page.getByTestId('settings-car-open').click();
    await expect(page).toHaveURL(/\/en\/car\/$/);
    await page.getByTestId('car-safety-agree').click();
    await expect(page.getByTestId('car-now-title')).toHaveText(GRACE.karaoke);
    await expect(page.getByTestId('car-queue-item')).toHaveCount(1);

    await page.getByTestId('car-exit').click();
    await expect(page).toHaveURL(/\/en\/$/);
    await expect(page.getByTestId('now-playing-title')).toHaveText(GRACE.karaoke);
    await expect(page.getByTestId('queue-count')).toHaveAttribute('data-count', '1');
  });

  test('the limits are stated: no Bluetooth control, playback stops in the background, no microphone mix [F-M10-03]', async ({ page }) => {
    await presetFakeYouTube(page, {});
    await installFakeWakeLock(page, 'grant');
    await page.goto('/en/car/');
    await page.getByTestId('car-safety-agree').click();
    await expect(page.getByTestId('car-notice-bluetooth')).toContainText("this app can't control Bluetooth");
    await expect(page.getByTestId('car-notice-background')).toContainText('Playback stops when the screen is locked or the browser goes to the background');
    await expect(page.getByTestId('car-notice-microphone')).toContainText('not supported here');
    // Nothing on the page offers to connect, pair or pick a Bluetooth device.
    const text = (await page.getByTestId('car').innerText()).toLowerCase();
    for (const claim of ['connect to car', 'pair', 'bluetooth connected', 'select device']) expect(text).not.toContain(claim);
    await expect(page.locator('[data-testid="car"] button', { hasText: /bluetooth/i })).toHaveCount(0);
    // The page never touches the Web Bluetooth API.
    expect(await page.evaluate(() => (window as unknown as { __gkBluetoothAsked?: boolean }).__gkBluetoothAsked ?? false)).toBe(false);
  });

  test('the screen is kept on where the browser can, and the page says so honestly where it cannot [F-M10-04]', async ({ browser, server }) => {
    const open = async (mode: 'grant' | 'refuse' | 'missing') => {
      const context = await browser.newContext({ baseURL: server.url });
      const page = await context.newPage();
      await presetFakeYouTube(page, {});
      await installFakeWakeLock(page, mode);
      await page.goto('/en/car/');
      await page.getByTestId('car-safety-agree').click();
      return { context, page };
    };

    const granted = await open('grant');
    await expect(granted.page.getByTestId('car')).toHaveAttribute('data-wake-lock', 'on');
    await expect(granted.page.getByTestId('car-notice-wakeLock')).toContainText('The screen will stay on');
    expect(await wakeLockState(granted.page)).toEqual({ requests: 1, active: 1 });
    await granted.context.close();

    const refused = await open('refuse');
    await expect(refused.page.getByTestId('car')).toHaveAttribute('data-wake-lock', 'failed');
    await expect(refused.page.getByTestId('car-notice-wakeLock')).toContainText('could not be kept on');
    await expect(refused.page.getByTestId('car-notice-wakeLock')).not.toContainText('will stay on');
    // Car mode itself keeps working.
    await expect(refused.page.getByTestId('car-search-input')).toBeVisible();
    await refused.context.close();

    const missing = await open('missing');
    await expect(missing.page.getByTestId('car')).toHaveAttribute('data-wake-lock', 'unsupported');
    await expect(missing.page.getByTestId('car-notice-wakeLock')).toContainText("can't keep the screen on");
    await expect(missing.page.getByTestId('car-search-input')).toBeVisible();
    await missing.context.close();
  });

  test('switched off by the operator: the page says so, offers nothing to operate, and the links to it are gone [F-M10-01][F-M14-02]', async ({ page, admin }) => {
    await admin.setSetting('features', { carMode: false });
    await presetFakeYouTube(page, {});
    await page.goto('/en/car/');
    await expect(page.getByTestId('car-off')).toBeVisible();
    await expect(page.getByTestId('car-safety')).toHaveCount(0);
    await expect(page.getByTestId('car-search-input')).toHaveCount(0);
    await page.getByTestId('car-exit').click();
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('settings-dialog')).toBeVisible();
    await expect(page.getByTestId('settings-car-open')).toHaveCount(0);
  });
});
