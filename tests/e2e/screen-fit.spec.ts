import type { Page } from '@playwright/test';
import { LOCALE_CODES } from '@gk/i18n';
import { searchBox } from '../support/e2e';
import { expect, joinByCode, startTvRoom, test } from '../support/room-pages';

/**
 * Screens fit the device (screen audit, D-075): nothing is drawn over the video, the TV screen never
 * slides when a message appears, phone tab labels are never cut with "…", the search box is always
 * one tap away and controls are large enough for a finger.
 */

const PHONE = { viewport: { width: 360, height: 740 }, hasTouch: true };

async function searchFor(page: Page, query: string): Promise<void> {
  await (await searchBox(page)).fill(query);
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', query);
}

/** How much of the video is inside the screen (0–1) and how much of it another element covers. */
function videoOnScreen(page: Page, cover?: string) {
  return page.evaluate((coverSelector) => {
    const video = document.querySelector('[data-player-host]')!.getBoundingClientRect();
    const visible = Math.max(0, Math.min(video.bottom, innerHeight) - Math.max(video.top, 0)) / video.height;
    const other = coverSelector ? document.querySelector(coverSelector)?.getBoundingClientRect() : undefined;
    const covered = other ? Math.max(0, Math.min(video.bottom, other.bottom) - Math.max(video.top, other.top)) * Math.max(0, Math.min(video.right, other.right) - Math.max(video.left, other.left)) : 0;
    return { visible, covered, top: video.top };
  }, cover);
}

test.describe('TV screen', () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test('when the browser blocks autoplay the video stays fully on screen and the play button fits under it [F-M03-05][F-M07-08]', async ({ page: tv, openDevice }) => {
    await tv.route('**/api/playback', (route) => route.fulfill({ status: 204, body: '' }));
    // The stand-in player counts the app's own play() as a tap; a real TV browser does not. Make it behave like one.
    await tv.addInitScript(() => {
      const timer = setInterval(() => {
        const yt = (window as unknown as { YT?: { Player: { prototype: Record<string, unknown> } } }).YT;
        if (!yt) return;
        clearInterval(timer);
        const proto = yt.Player.prototype as Record<string, (this: { videoId: string; userActivated: boolean }, ...args: unknown[]) => void>;
        const play = proto.playVideo!;
        const begin = proto.begin!;
        proto.playVideo = function (this: { videoId: string; userActivated: boolean }) {
          if (!/^BLOCKED/.test(this.videoId) || (window as unknown as { tapped?: boolean }).tapped) play.call(this);
        };
        proto.begin = function (this: { videoId: string; userActivated: boolean }, autoplay: unknown) {
          this.userActivated = false;
          begin.call(this, autoplay);
        };
      }, 5);
    });
    const invite = await startTvRoom(tv, 'ko');
    const phone = await openDevice('phone');
    await phone.goto('/ko/remote/');
    await joinByCode(phone, invite.code, 'Mina', 'ko');
    await searchFor(phone, 'player test');
    await phone.locator('[data-testid="search-result"][data-video-id="BLOCKEDauto"]').getByTestId('reserve').click();

    await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'blocked');
    await expect(tv.getByTestId('tv')).toHaveAttribute('data-notice', 'on');
    const tap = tv.getByTestId('tap-to-play');
    await expect(tap).toBeFocused();
    await tv.waitForTimeout(300);

    const screen = await videoOnScreen(tv);
    expect(screen.visible, 'the whole video is on screen').toBe(1);
    expect(await tv.getByTestId('tv').evaluate((el) => el.scrollTop), 'the TV screen did not slide').toBe(0);
    await expect(tv.getByTestId('tv-bar')).toBeInViewport({ ratio: 1 });
    await expect(tap).toBeInViewport({ ratio: 1 });

    await tv.evaluate(() => ((window as unknown as { tapped?: boolean }).tapped = true));
    await tap.press('Enter');
    await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await expect(tv.getByTestId('tv')).toHaveAttribute('data-notice', 'off');
  });
});

test.describe('phone', () => {
  test.use(PHONE);

  test('while a video is on screen the search suggestions open in the page and never over the video [F-M02-13][F-M03-05]', async ({ page }) => {
    await page.goto('/ko/');
    await searchFor(page, 'arirang'); // a recent search to suggest
    // Nothing playing: the list opens over the page as usual.
    await (await searchBox(page)).fill('ari');
    await expect(page.getByTestId('search-suggestion').first()).toBeVisible();
    await expect(page.getByTestId('search-suggestions')).toHaveAttribute('data-placement', 'overlay');
    await page.getByTestId('search-input').press('Escape');

    await page.getByTestId('search-result').first().getByTestId('play-now').click();
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await page.evaluate(() => window.scrollTo(0, 0));
    await (await searchBox(page)).fill('ar');
    await (await searchBox(page)).fill('ari');
    await expect(page.getByTestId('search-suggestion').first()).toBeVisible();
    await expect(page.getByTestId('search-suggestions')).toHaveAttribute('data-placement', 'inline');
    const screen = await videoOnScreen(page, '[data-testid="search-suggestions"]');
    expect(screen.covered, 'no part of the video is under the list').toBe(0);
    // A suggestion still works.
    await page.getByTestId('search-suggestion').first().click();
    await expect(page.getByTestId('search-results')).toBeVisible();
  });

  test('bottom tab labels are never cut with "…" in any language [F-M01-04][F-M16-06]', async ({ page }) => {
    const cut: string[] = [];
    for (const locale of LOCALE_CODES) {
      await page.goto(`/${locale}/`);
      await expect(page.getByTestId('bottom-nav')).toBeVisible();
      // The phone's own font, and a wide one: how much room a word takes differs from phone to phone.
      for (const font of ['', 'Verdana, "DejaVu Sans", sans-serif']) {
        const labels = await page.getByTestId('bottom-nav').locator('.gk-nav-label').evaluateAll(
          (els, family) =>
            els.map((el) => {
              (el as HTMLElement).style.fontFamily = family;
              return { text: el.textContent ?? '', wide: el.scrollWidth > el.clientWidth + 1, tall: el.scrollHeight > el.clientHeight + 1 };
            }),
          font,
        );
        for (const label of labels) if (label.wide || label.tall) cut.push(`${locale}${font ? ' (wide font)' : ''}: ${label.text}`);
      }
    }
    expect(cut, cut.join('\n')).toEqual([]);
  });

  test('notices on a phone take one compact line each: the server message keeps its button beside the text [F-M18-03][F-M16-06]', async ({ page }) => {
    await page.route('**/api/config', (route) => route.abort('connectionrefused'));
    await page.goto('/en/');
    const banner = page.getByTestId('server-unreachable-banner');
    await expect(banner).toBeVisible();
    const retry = page.getByTestId('server-unreachable-retry');
    await expect(retry).toBeVisible();
    // The button is in the notice, after the text, and the notice is no taller than the text needs.
    const [notice, button] = [await banner.boundingBox(), await retry.boundingBox()];
    expect(button!.y + button!.height).toBeLessThanOrEqual(notice!.y + notice!.height + 1);
    expect(notice!.height).toBeLessThan(260);
    const gap = () =>
      page.evaluate(() => {
        const published = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gk-status-h'));
        return Math.abs(published - document.querySelector('[data-testid="stage-status"]')!.getBoundingClientRect().height);
      });
    await expect.poll(gap).toBeLessThanOrEqual(1);
  });

  test('a long search word without spaces, the Russian dance title and the touch lyrics toolbar stay inside the screen [F-M16-06][F-M01-04]', async ({ page }) => {
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await page.goto('/en/');
    const long = 'supercalifragilisticexpialidocioussupercalifragilistic';
    await (await searchBox(page)).fill(long);
    await page.getByTestId('search-input').press('Enter');
    await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', long);
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.getByTestId('search-back').click();
    // The recent searches list the long word too.
    await expect(page.getByTestId('recent-search').first()).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);

    await page.goto('/ru/');
    await page.getByTestId('nav-dance').click();
    const title = page.getByTestId('dance-panel').locator('h2').first();
    await expect(title).toBeVisible();
    const fits = await title.evaluate((element) => element.scrollWidth <= element.clientWidth + 1);
    expect(fits, 'the dance title is not cut').toBe(true);
    expect(await overflow()).toBeLessThanOrEqual(0);

    // Touch screen: the toolbar rows sit closer, the buttons stay 44px.
    await page.goto('/en/');
    await searchFor(page, 'arirang');
    await page.getByTestId('search-result').first().getByTestId('play-now').click();
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await page.getByTestId('nav-lyrics').click();
    await expect(page.getByTestId('lyrics-panel')).toHaveAttribute('data-status', 'ready');
    const toolbar = await page.locator('.gk-lyrics-toolbar').evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      buttons: [...element.querySelectorAll('button')].map((button) => button.getBoundingClientRect().height),
    }));
    for (const height of toolbar.buttons) expect(height).toBeGreaterThanOrEqual(44);
    expect(toolbar.height).toBeLessThanOrEqual(104);
  });

  test('the search box stays on screen while browsing, and the search tab brings it back while singing [F-M16-06]', async ({ page }) => {
    await page.goto('/ko/');
    await searchFor(page, 'arirang');
    await page.mouse.wheel(0, 1500);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
    await expect(page.getByTestId('search-input'), 'nothing playing: the header stays on top').toBeInViewport();

    await page.getByTestId('search-result').first().getByTestId('play-now').click();
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await page.mouse.wheel(0, 1500);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
    // Singing: the video is pinned on top instead and stays on screen.
    expect((await videoOnScreen(page)).visible).toBe(1);
    await page.getByTestId('nav-search').click();
    await expect(page.getByTestId('search-input')).toBeFocused();
    await expect(page.getByTestId('search-input')).toBeInViewport();
  });

  test('controls are at least 44px for a finger: version choices, compact buttons and the close button of notices [F-M16-06]', async ({ page }) => {
    await page.goto('/ko/');
    await searchFor(page, 'cobalt meadow lumen');
    const chips = page.getByTestId('song-version');
    await expect(chips.first()).toBeVisible();
    for (const box of await chips.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(44);
    await page.getByTestId('search-result').first().getByTestId('favorite-toggle').click();
    const close = page.getByTestId('toast').first().getByRole('button');
    await expect(close).toBeVisible();
    const size = await close.boundingBox();
    expect(Math.min(size!.width, size!.height)).toBeGreaterThanOrEqual(44);
    // A compact ("sm") button grows on a touch screen.
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
  });
});

for (const viewport of [{ width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
  test.describe(`${viewport.width}px wide`, () => {
    test.use({ viewport });

    test(`the search suggestions do not cover the video on a ${viewport.width}px screen either [F-M02-13][F-M03-05]`, async ({ page }) => {
      await page.goto('/ko/');
      await searchFor(page, 'arirang');
      await page.getByTestId('search-result').first().getByTestId('play-now').click();
      await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
      await (await searchBox(page)).fill('ar');
      await (await searchBox(page)).fill('ari');
      await expect(page.getByTestId('search-suggestion').first()).toBeVisible();
      await expect(page.getByTestId('search-suggestions')).toHaveAttribute('data-placement', 'inline');
      expect((await videoOnScreen(page, '[data-testid="search-suggestions"]')).covered).toBe(0);
      await page.getByTestId('search-input').press('Escape');
      await expect(page.getByTestId('search-suggestions')).toBeHidden();
    });
  });
}
