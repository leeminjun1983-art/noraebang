import type { Page } from '@playwright/test';
import { expect, test } from '../support/e2e';

/**
 * Home, the phone's Back button and the logo (F-M01-06). The browser's Back is what Android's
 * Back button sends to an installed web app; leaving the app shows up here as leaving the page.
 */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function search(page: Page, query: string): Promise<void> {
  await page.getByTestId('search-input').fill(query);
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', query);
}

test.describe('home, Back and the logo [F-M01-06]', () => {
  test('Back closes a dialog, then returns from the results and the tabs to home, without reloading the page', async ({ page, pageErrors }) => {
    await page.goto('/en/');
    await page.goto('/ko/');
    // A marker that a reload would wipe out.
    await page.evaluate(() => ((window as unknown as { gkMarker: number }).gkMarker = 1));
    const marker = () => page.evaluate(() => (window as unknown as { gkMarker?: number }).gkMarker ?? 0);

    // The start content of the first tab, with a way to sing together.
    await expect(page.getByTestId('home-welcome')).toBeVisible();
    await expect(page.getByTestId('home-together')).toBeVisible();

    // Results → queue tab → lyrics tab, then a dialog on top.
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
    await expect(page.getByTestId('home-welcome')).toBeVisible();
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
    // Closed with ✕ in the page: the next Back goes home at once.
    await page.getByTestId('open-settings').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('dialog').getByRole('button').first().click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.goBack();
    await expect(page.getByTestId('home-welcome')).toBeVisible();
    await expect(page).toHaveURL(/\/ko\/$/);

    // The logo: the installed icon's picture, and home without reloading; the results' Back step is gone with them.
    await expect(page.getByTestId('logo-mark')).toHaveAttribute('src', '/icon.svg');
    await search(page, 'amazing grace');
    await page.getByTestId('app-logo').click();
    await expect(page.getByTestId('home-welcome')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { gkMarker?: number }).gkMarker ?? 0)).toBe(1);
    await page.goBack();
    await expect(page).toHaveURL(/\/en\/$/);
    expect(pageErrors).toEqual([]);
  });

  test('the first tab is Home: from another tab it returns to the search as left, pressed again it shows home', async ({ page, pageErrors }) => {
    await page.goto('/ko/');
    await expect(page.getByTestId('nav-search')).toHaveText('홈');

    await search(page, 'amazing grace');
    await page.getByTestId('nav-queue').click();
    await page.getByTestId('nav-search').click();
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'search');
    await expect(page.getByTestId('search-results')).toBeVisible();

    await page.getByTestId('nav-search').click();
    await expect(page.getByTestId('search-results')).toHaveCount(0);
    await expect(page.getByTestId('home-welcome')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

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
