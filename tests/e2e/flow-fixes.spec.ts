import { horizontalOverflow, openAdmin } from '../support/e2e';
import { expect, test } from '../support/dance';
import { card, search } from '../support/stage';

/** D-175: four things that got in the way of singing, found while going through the service on a phone. */

const PHONE = { width: 390, height: 700 };

test.describe('small obstacles on a phone (D-175)', () => {
  test.use({ viewport: PHONE });

  test('a song that cannot be played says so in sight, also when there is no other video to offer [F-M03-03]', async ({ page, pageErrors }) => {
    await page.goto('/ko/');
    await search(page, 'player test');
    const last = card(page, 'Player Test - playback on other sites disabled 150 (Karaoke)');
    // Far down the page, as after looking through the results.
    await page.evaluate(() => document.body.style.setProperty('padding-top', '900px'));
    await last.getByTestId('play-now').scrollIntoViewIfNeeded();
    await last.getByTestId('play-now').click();
    await expect(page.getByTestId('player-error-reason')).toHaveAttribute('data-code', 'PLAYER_EMBED_BLOCKED');
    await expect(page.getByTestId('player-alternatives')).toHaveCount(0);
    await expect(page.getByTestId('player-error-reason')).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('player-error-skip')).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: 'test-results/d175-refused.png' });
    expect(pageErrors).toEqual([]);
  });

  test('messages do not pile up over the words and the reserve buttons: the newest one shows, "Undo" is back after it [F-M04-01]', async ({ page }) => {
    await page.goto('/ko/');
    await search(page, 'amazing grace');
    const reserve = page.getByTestId('search-result').getByTestId('reserve');
    for (let i = 0; i < 4; i += 1) await reserve.nth(i).click();
    await page.getByTestId('nav-queue').click();
    for (let i = 0; i < 3; i += 1) await page.getByTestId('queue-remove').first().click();
    const shown = page.getByTestId('toast').filter({ visible: true });
    await expect(page.getByTestId('toast').getByTestId('toast-action')).toHaveCount(3);
    await expect(shown).toHaveCount(1);
    await page.screenshot({ path: 'test-results/d175-messages.png' });
    const before = await page.getByTestId('queue-item').count();
    await shown.getByTestId('toast-action').click();
    await expect(page.getByTestId('queue-item')).toHaveCount(before + 1);
    // The one before it can still be undone.
    await expect(shown).toHaveCount(1);
    await shown.getByTestId('toast-action').click();
    await expect(page.getByTestId('queue-item')).toHaveCount(before + 2);
  });

  test('the open menu of the operator is in sight in the row of menus [F-M14-07]', async ({ page, adminSession }) => {
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await openAdmin(page, adminSession);
    await page.goto('/admin/#/settings');
    await expect(page.getByTestId('admin-tab-settings')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('admin-tab-settings')).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: 'test-results/d175-admin.png' });
    for (const id of ['map', 'dance', 'review']) {
      await page.goto(`/admin/#/${id}`);
      await expect(page.getByTestId(`admin-tab-${id}`)).toHaveAttribute('aria-current', 'page');
      await expect(page.getByTestId(`admin-tab-${id}`)).toBeInViewport({ ratio: 1 });
    }
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
});

test.describe('a server that was away for a moment (D-175)', () => {
  for (const [name, width, height] of [['phone', 390, 844], ['pc', 1440, 900]] as const) {
    test(`the warning goes by itself and the popular songs come — ${name} [F-M18-03]`, async ({ page, pageErrors }) => {
      await page.setViewportSize({ width, height });
      let down = true;
      await page.route(/\/api\/(config|search\/home)/, (route) => (down ? route.abort('connectionrefused') : route.fallback()));
      await page.goto('/ko/');
      const banner = page.getByTestId('server-unreachable-banner');
      const popular = page.getByTestId(name === 'phone' ? 'home-popular' : 'popular');
      await expect(banner).toBeVisible();
      await expect(popular).toHaveCount(0);
      await page.screenshot({ path: `test-results/d175-away-${name}.png` });
      down = false;
      // Nothing is pressed.
      await expect(banner).toHaveCount(0, { timeout: 20_000 });
      await expect(popular).toBeVisible();
      await page.screenshot({ path: `test-results/d175-back-${name}.png` });
      expect(pageErrors.filter((error) => !/ERR_CONNECTION_REFUSED|Failed to load resource/.test(String(error)))).toEqual([]);
    });
  }
});
