import type { Page } from '@playwright/test';
import { expect, test } from '../support/e2e';
import { installFakeYouTube } from '../support/fake-youtube';

/**
 * Home, the phone's Back button and the logo (F-M01-06). The browser's Back is what Android's
 * Back button sends to an installed web app; leaving the app shows up here as leaving the page.
 */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function search(page: Page, query: string): Promise<void> {
  // A phone opens on home, which has no search box (D-099): the search is a tab of its own.
  const input = page.getByTestId('search-input');
  if (!(await input.isVisible())) await page.getByTestId('nav-search').click();
  await input.fill(query);
  await input.press('Enter');
  await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', query);
}

/** Lets the intro show: automated browsers never get it (the boot script asks navigator.webdriver). */
async function asAPerson(page: Page): Promise<void> {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
}

test.describe('home, Back and the logo [F-M01-06]', () => {
  test('Back closes a dialog, then returns from the results and the tabs to home, without reloading the page', async ({ page, pageErrors }) => {
    await page.goto('/en/');
    await page.goto('/ko/');
    // A marker that a reload would wipe out.
    await page.evaluate(() => ((window as unknown as { gkMarker: number }).gkMarker = 1));
    const marker = () => page.evaluate(() => (window as unknown as { gkMarker?: number }).gkMarker ?? 0);

    // The app opens on its home screen, with a way to sing together.
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'home');
    await expect(page.getByTestId('home-screen')).toBeVisible();
    await expect(page.getByTestId('home-tile-together')).toBeVisible();

    // Search tab → results → queue tab, then a dialog on top.
    await search(page, 'amazing grace');
    await page.getByTestId('nav-queue').click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'queue');
    await page.getByTestId('open-settings').click();
    await expect(page.getByRole('dialog')).toBeVisible();

    await page.goBack();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'queue');

    await page.goBack();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'search');
    await expect(page.getByTestId('search-results')).toBeVisible();

    await page.goBack();
    await expect(page.getByTestId('search-results')).toHaveCount(0);
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'search');

    await page.goBack();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'home');
    await expect(page.getByTestId('home-screen')).toBeVisible();
    expect(await marker()).toBe(1);

    // From the first screen Back leaves the app (here: back to the page before it).
    await page.goBack();
    await expect(page).toHaveURL(/\/en\/$/);
    expect(pageErrors).toEqual([]);
  });

  test('a dialog closed with its own button leaves no extra Back step; the logo goes home', async ({ page, pageErrors }) => {
    await page.goto('/en/');
    await page.goto('/ko/');
    await page.evaluate(() => ((window as unknown as { gkMarker: number }).gkMarker = 1));

    await search(page, 'amazing grace');
    // Closed with ✕ in the page: the next Back closes the results at once.
    await page.getByTestId('open-settings').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('dialog').getByRole('button').first().click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.goBack();
    await expect(page.getByTestId('search-results')).toHaveCount(0);
    await page.goBack();
    await expect(page.getByTestId('home-screen')).toBeVisible();
    await expect(page).toHaveURL(/\/ko\/$/);

    // The logo: the installed icon's picture, and home without reloading.
    await expect(page.getByTestId('logo-mark')).toHaveAttribute('src', '/icon.svg');
    await search(page, 'amazing grace');
    await page.getByTestId('app-logo').click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'home');
    await expect(page.getByTestId('home-screen')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { gkMarker?: number }).gkMarker ?? 0)).toBe(1);
    // Home took the results' place: Back shows the search tab, not an emptied results screen twice.
    await page.goBack();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'search');
    await expect(page.getByTestId('search-results')).toHaveCount(0);
    await page.goBack();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'home');
    expect(pageErrors).toEqual([]);
  });

  test('home is a screen of its own: no search box and no keyboard; search is its own tab and the magnifier (D-099)', async ({ page, pageErrors }) => {
    await page.goto('/ko/');
    await expect(page.getByTestId('nav-home')).toHaveText('홈');
    await expect(page.getByTestId('nav-search')).toHaveText('검색');
    await expect(page.getByTestId('home-screen')).toBeVisible();
    await expect(page.getByTestId('home-tiles')).toBeVisible();
    await expect(page.getByTestId('home-greeting')).toBeVisible();
    // No field on home, nothing typed into: the phone's keyboard stays down.
    await expect(page.getByTestId('search-input')).toBeHidden();
    expect(await page.evaluate(() => document.activeElement?.tagName ?? '')).not.toBe('INPUT');

    // The magnifier opens the search, ready to type.
    await page.getByTestId('home-open-search').click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'search');
    await expect(page.getByTestId('search-input')).toBeFocused();

    // From another tab the search tab comes back as it was left; pressed again it starts afresh.
    await search(page, 'amazing grace');
    await page.getByTestId('nav-queue').click();
    await page.getByTestId('nav-search').click();
    await expect(page.getByTestId('search-results')).toBeVisible();
    await page.getByTestId('nav-search').click();
    await expect(page.getByTestId('search-results')).toHaveCount(0);
    await expect(page.getByTestId('search-input')).toBeFocused();

    // Home again: the home screen, and its big buttons lead into the app.
    await page.getByTestId('nav-home').click();
    await expect(page.getByTestId('home-screen')).toBeVisible();
    await page.getByTestId('home-tile-queue').click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'queue');
    await page.getByTestId('nav-home').click();
    await page.getByTestId('home-tile-search').click();
    await expect(page.getByTestId('search-input')).toBeFocused();
    expect(pageErrors).toEqual([]);
  });

  test('home lists what is popular and the songs sung lately, each ready to sing (D-099)', async ({ page, pageErrors }) => {
    await page.goto('/ko/');
    await expect(page.getByTestId('home-popular-song').first()).toBeVisible();
    // Popular music leads to its noraebang version on the search tab.
    await page.getByTestId('home-popular-song').first().getByTestId('home-find-karaoke').click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'search');
    await expect(page.getByTestId('search-results')).toBeVisible();
    await page.getByTestId('search-result').first().getByTestId('play-now').click();
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    // Sung once, it is on home under the songs sung lately.
    await page.getByTestId('nav-home').click();
    await expect(page.getByTestId('home-recent-song')).toHaveCount(1);
    // "More" opens the library on the songs sung lately, not on the favourites.
    await page.getByTestId('home-recent-more').click();
    await expect(page.getByTestId('library-panel')).toHaveAttribute('data-view', 'history');
    await expect(page.getByTestId('library-song')).toHaveCount(1);
    expect(pageErrors).toEqual([]);
  });
});

test.describe('the intro when the app is opened [F-M01-08]', () => {
  test('a fresh launch shows the intro, then home; a tap skips it; a reload or a language change does not show it again', async ({ page, pageErrors }) => {
    await asAPerson(page);
    await page.goto('/ko/');
    const intro = page.getByTestId('app-intro');
    await expect(intro).toBeVisible();
    await expect(intro).toContainText('노래방');
    await expect(intro).toContainText('노래하고, 춤추고, 같이 놀아요');
    // A tap goes straight to home; the intro hides nothing from assistive technology.
    await expect(intro).toHaveAttribute('aria-hidden', 'true');
    await intro.click();
    await expect(intro).toBeHidden();
    await expect(page.getByTestId('home-screen')).toBeVisible();

    await page.reload();
    await expect(page.locator('html')).not.toHaveAttribute('data-intro');
    await expect(intro).toBeHidden();

    await page.getByTestId('open-language').click();
    await page.getByTestId('language-option-ja').click();
    await expect(page).toHaveURL(/\/ja\/$/);
    await expect(page.locator('html')).not.toHaveAttribute('data-intro');
    expect(pageErrors).toEqual([]);
  });

  test('left alone it ends by itself in under three seconds', async ({ page }) => {
    await asAPerson(page);
    await page.goto('/ko/');
    await expect(page.getByTestId('app-intro')).toBeVisible();
    await expect(page.getByTestId('app-intro')).toBeHidden({ timeout: 3_000 });
    await expect(page.locator('html')).not.toHaveAttribute('data-intro');
  });

  test('with reduced motion it is a still picture, briefly', async ({ browser, server }) => {
    const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
    await installFakeYouTube(context);
    const page = await context.newPage();
    await asAPerson(page);
    // Shown from the first paint (checked then: it lasts only a moment).
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => ((window as unknown as { gkIntro: boolean }).gkIntro = document.documentElement.hasAttribute('data-intro'))));
    await page.goto(`${server.url}/ko/`);
    expect(await page.evaluate(() => (window as unknown as { gkIntro?: boolean }).gkIntro)).toBe(true);
    // Nothing in it moves: the picture is the finished one.
    for (const part of ['.gk-intro-title', '.gk-intro-pick', '.gk-intro-tagline', '.gk-intro-scene']) {
      expect(await page.locator(part).first().evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
    }
    // It stays for a moment despite the page-wide rule that cuts every animation short.
    expect(await page.getByTestId('app-intro').evaluate((el) => getComputedStyle(el).animationDuration)).toBe('1.5s');
    await expect(page.getByTestId('app-intro')).toBeHidden({ timeout: 2_500 });
    await context.close();
  });

  test('the TV and the car screens never show it', async ({ page }) => {
    await asAPerson(page);
    for (const path of ['/ko/tv/', '/ko/car/']) {
      await page.goto(path);
      await expect(page.locator('html')).not.toHaveAttribute('data-intro');
    }
  });
});

test.describe('language and the phone header [F-M01-06]', () => {
  test('choosing a language in its dialog opens that language, and Back returns to the one before', async ({ page, pageErrors }) => {
    await page.goto('/ko/');
    await page.getByTestId('open-language').click();
    await page.getByTestId('language-option-ja').click();
    await expect(page).toHaveURL(/\/ja\/$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
    await page.goBack();
    await expect(page).toHaveURL(/\/ko\/$/);
    // No step left over from the dialog: one more Back leaves the site.
    await page.goBack();
    await expect(page).toHaveURL(/about:blank|^$/);
    expect(pageErrors).toEqual([]);
  });

  test('on a phone the playback buttons carry a short word, the header has language and settings only, and the skin is chosen in the settings [F-M01-07]', async ({ page, pageErrors }) => {
    await page.goto('/ko/');
    // Header: language and settings; the skin moved into the settings.
    await expect(page.getByTestId('open-language')).toBeVisible();
    await expect(page.getByTestId('open-settings')).toBeVisible();
    await expect(page.getByTestId('open-skin')).toHaveCount(0);
    await page.getByTestId('open-settings').click();
    await expect(page.getByRole('dialog').getByTestId('skin-picker')).toBeVisible();
    await page.keyboard.press('Escape');

    await search(page, 'amazing grace');
    await page.getByTestId('search-result').first().getByTestId('play-now').click();
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    const captions = page.getByTestId('now-playing').getByTestId('player-caption');
    await expect(captions.filter({ has: page.getByTestId('player-restart') })).toContainText('처음부터');
    await expect(captions.filter({ has: page.getByTestId('player-toggle') })).toContainText('일시정지');
    await expect(captions.filter({ has: page.getByTestId('player-next') })).toContainText('다음 곡');
    // The word is for the eye: the button's name is still its full label.
    await expect(page.getByTestId('player-next')).toHaveAccessibleName('다음 곡');
    await page.getByTestId('player-toggle').click();
    await expect(captions.filter({ has: page.getByTestId('player-toggle') })).toContainText('재생');
    // Every word fits under its button, inside the screen.
    for (const box of await captions.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right))) expect(box).toBeLessThanOrEqual(390);
    expect(pageErrors).toEqual([]);
  });

  test('wide screens keep the playback buttons as icons [F-M01-07]', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/ko/');
    await search(page, 'amazing grace');
    await page.getByTestId('search-result').first().getByTestId('play-now').click();
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await expect(page.getByTestId('now-playing').getByTestId('player-caption').first().locator('span[aria-hidden]')).toBeHidden();
  });
});
