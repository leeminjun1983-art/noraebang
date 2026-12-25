import { horizontalOverflow } from '../support/e2e';
import { TV_VIEWPORT, expect, expectInRoom, startTvRoom, test } from '../support/room-pages';

/**
 * How a phone gets to a TV or a car (F-M07-09): the home screen says what to do, takes the code
 * of the TV, and never turns the phone itself into the TV without being asked.
 */
const PHONE = { width: 392, height: 800 };

test.describe('connecting a TV or a car from the phone [F-M07-09]', () => {
  test('the home tiles explain the TV and the car, and the car screen opens from there', async ({ page, pageErrors, baseURL }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/ko/');
    await expect(page.getByTestId('home-tiles').locator('li')).toHaveCount(6);

    await page.getByTestId('home-tile-together').click();
    const tv = page.getByTestId('connect-tv');
    await expect(tv.getByTestId('connect-address')).toHaveText(`${new URL(baseURL!).host}/tv`);
    await expect(tv.getByTestId('connect-tv-mirror')).toBeVisible();
    await page.goBack();
    await expect(tv).toHaveCount(0);

    await page.getByTestId('home-tile-car').click();
    await expect(page.getByTestId('connect-car-warning')).toBeVisible();
    await page.getByTestId('connect-car-start').click();
    await expect(page).toHaveURL(/\/ko\/car\/$/);
    // The safety notice of the car screen still comes first.
    await expect(page.getByTestId('car-safety')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('the code of the TV typed on the home screen joins its room, under the saved name', async ({ page: tv, openDevice }) => {
    await tv.setViewportSize(TV_VIEWPORT);
    const { code } = await startTvRoom(tv);
    const phone = await openDevice('phone');
    await phone.setViewportSize(PHONE);
    await phone.goto('/en/');
    await phone.getByTestId('open-settings').click();
    await phone.getByTestId('settings-nickname').fill('Mina');
    // Enter saves the name; Escape closes the settings.
    await phone.keyboard.press('Enter');
    await phone.keyboard.press('Escape');
    await phone.getByTestId('home-tile-together').click();

    await phone.getByTestId('connect-code').fill('123');
    await phone.getByTestId('connect-join').click();
    await expect(phone.getByTestId('connect-tv').getByRole('alert')).toBeVisible();
    await expect(phone).toHaveURL(/\/en\/$/);

    await phone.getByTestId('connect-code').fill(`${code.slice(0, 4)} ${code.slice(4)}`);
    await phone.getByTestId('connect-join').click();
    await expectInRoom(phone);
    await expect(tv.getByTestId('tv-members')).toHaveAttribute('data-count', '2');
    await tv.getByTestId('open-room').click();
    await expect(tv.getByTestId('room-member-name').filter({ hasText: 'Mina' })).toBeVisible();
  });

  test('a code that leads nowhere stays in the form, with the reason', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/en/');
    await page.getByTestId('home-tile-together').click();
    await page.getByTestId('connect-code').fill('00000000');
    await page.getByTestId('connect-join').click();
    await expect(page.getByTestId('join-failure')).toBeVisible();
    await expect(page.getByTestId('join-code')).toHaveValue('00000000');
  });

  test('the TV address on a phone says where it belongs; using the phone as the screen is a choice', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/ko/tv/');
    await expect(page.getByTestId('tv-on-phone')).toBeVisible();
    await expect(page.getByTestId('room-qr')).toHaveCount(0);
    await page.getByTestId('tv-how').click();
    await expect(page.getByTestId('connect-tv')).toBeVisible();
    await page.goBack();
    await page.getByTestId('tv-use-phone').click();
    await expect(page.getByTestId('tv-start-button')).toBeVisible();
  });

  test('every language fits a small phone', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 360, height: 740 });
    for (const locale of ['en', 'ko', 'ja', 'zh-CN', 'zh-TW', 'es', 'pt', 'fr', 'de', 'ru', 'vi', 'id', 'th', 'tr', 'hi', 'ar', 'he']) {
      await page.goto(`/${locale}/`);
      expect(await horizontalOverflow(page), `${locale} home`).toBeLessThanOrEqual(0);
      for (const [tile, dialog] of [['together', 'connect-tv'], ['car', 'connect-car']] as const) {
        await page.getByTestId(`home-tile-${tile}`).click();
        const wide = await page.getByTestId(dialog).evaluate((el) => [el, ...el.querySelectorAll('*')].filter((node) => node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 0 && getComputedStyle(node).display !== 'inline' && !node.classList.contains('sr-only')).map((node) => node.className));
        expect(wide, `${locale} ${dialog}`).toEqual([]);
        await page.keyboard.press('Escape');
      }
    }
  });
});
