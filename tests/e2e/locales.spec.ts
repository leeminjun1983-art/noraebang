import { LOCALES } from '@gk/i18n';
import { expect, horizontalOverflow, test } from '../support/e2e';
import { installFakeYouTube } from '../support/fake-youtube';
import { boxOf, card, expectPlaying, search } from '../support/stage';

const GRACE = 'Traditional - Amazing Grace (Karaoke Version)';
const RTL_CODES = LOCALES.filter((l) => l.dir === 'rtl').map((l) => l.code);

test.describe('languages [M01]', () => {
  test('every offered language opens with its own text, direction and no sideways scrolling [F-M01-04]', async ({ browser, server }) => {
    test.slow();
    const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
    await installFakeYouTube(context);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto(`${server.url}/en/`);
    const english = (await page.getByTestId('search-input').getAttribute('placeholder')) ?? '';
    expect(english.length).toBeGreaterThan(3);

    expect(LOCALES.length).toBeGreaterThanOrEqual(17);
    for (const locale of LOCALES) {
      await page.goto(`${server.url}/${locale.code}/`);
      const html = page.locator('html');
      await expect(html, locale.code).toHaveAttribute('lang', locale.code);
      await expect(html, locale.code).toHaveAttribute('dir', locale.dir);
      await expect(page.getByTestId('bottom-nav'), locale.code).toBeVisible();
      const placeholder = (await page.getByTestId('search-input').getAttribute('placeholder')) ?? '';
      if (locale.code !== 'en') expect(placeholder, `${locale.code}: search field is still English`).not.toBe(english);
      expect(placeholder.trim(), locale.code).not.toBe('');
      expect(await horizontalOverflow(page), `${locale.code}: sideways scrolling at 320px`).toBeLessThanOrEqual(0);

      // The settings sheet has the longest labels of the app.
      await page.getByTestId('open-settings').click();
      await expect(page.getByTestId('settings-country'), locale.code).toBeVisible();
      expect(await horizontalOverflow(page), `${locale.code}: settings scroll sideways at 320px`).toBeLessThanOrEqual(0);
      await page.keyboard.press('Escape');
    }
    expect(errors).toEqual([]);
    await context.close();
  });

  test('the language picker lists every language under its own name [F-M01-03][F-M01-04]', async ({ page }) => {
    await page.goto('/en/');
    await page.getByTestId('open-language').click();
    for (const locale of LOCALES) {
      const option = page.getByTestId(`language-option-${locale.code}`);
      await expect(option).toContainText(locale.name);
      await expect(option).toHaveAttribute('lang', locale.code);
    }
    // The last entry can be reached on a phone-sized sheet.
    const last = page.getByTestId(`language-option-${LOCALES[LOCALES.length - 1]!.code}`);
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
  });

  const BROWSER_LANGUAGES: Array<[string, string]> = [
    ['ja-JP', 'ja'],
    ['zh-CN', 'zh-CN'],
    ['zh-SG', 'zh-CN'],
    ['zh-TW', 'zh-TW'],
    ['zh-HK', 'zh-TW'],
    ['es-MX', 'es'],
    ['pt-BR', 'pt'],
    ['fr-CA', 'fr'],
    ['de-AT', 'de'],
    ['ru-RU', 'ru'],
    ['tr-TR', 'tr'],
    ['ar-EG', 'ar'],
    ['he-IL', 'he'],
    ['hi-IN', 'hi'],
    ['id-ID', 'id'],
    ['vi-VN', 'vi'],
    ['th-TH', 'th'],
  ];

  test('the browser language picks the matching translation, including regional variants [F-M01-01][F-M01-04]', async ({ server }) => {
    // The server chooses from the Accept-Language header; asking it directly covers all variants quickly.
    for (const [browserLanguage, expected] of BROWSER_LANGUAGES) {
      const response = await fetch(`${server.url}/`, { redirect: 'manual', headers: { 'accept-language': `${browserLanguage},en;q=0.5` } });
      expect(response.status, browserLanguage).toBe(302);
      expect(response.headers.get('location'), browserLanguage).toBe(`/${expected}/`);
    }
  });

  test('a Traditional Chinese browser opens the Traditional Chinese pages without the server redirect [F-M01-01]', async ({ browser, server }) => {
    const context = await browser.newContext({ locale: 'zh-HK' });
    await installFakeYouTube(context);
    const page = await context.newPage();
    await page.goto(`${server.url}/index.html`);
    await expect(page).toHaveURL(/\/zh-TW\/$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-TW');
    await context.close();
  });
});

test.describe('right-to-left languages [M01]', () => {
  test('there are right-to-left languages on offer [F-M01-05]', () => {
    expect(RTL_CODES).toEqual(expect.arrayContaining(['ar', 'he']));
  });

  for (const code of ['ar', 'he']) {
    test(`${code}: the screen is mirrored and searching, reserving and playing work [F-M01-05]`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/${code}/`);
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      const width = 390;

      // Header: the logo starts at the right edge, the buttons sit at the left.
      const logo = await boxOf(page.getByTestId('app-logo'));
      const settings = await boxOf(page.getByTestId('open-settings'));
      expect(logo.x + logo.width / 2, 'logo on the right half').toBeGreaterThan(width / 2);
      expect(settings.x + settings.width / 2, 'settings button on the left half').toBeLessThan(width / 2);

      // Typed text starts from the right in the search field.
      const input = page.getByTestId('search-input');
      expect(await input.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');

      await search(page, 'amazing grace');
      const result = card(page, GRACE);
      await expect(result).toBeVisible();
      // Latin song titles stay readable (not reversed) and inside the card.
      await expect(result).toContainText(GRACE);
      // Titles come from the video, not from the translation: a Latin title is laid out left-to-right so it is cut at its end.
      expect(await result.getByTestId('song-title').evaluate((el) => getComputedStyle(el).direction)).toBe('ltr');
      const cardBox = await boxOf(result);
      expect(cardBox.x).toBeGreaterThanOrEqual(0);
      expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(width + 0.5);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

      await result.getByTestId('reserve').click();
      await result.getByTestId('play-now').click();
      await expectPlaying(page, GRACE);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

      // Dialogs: the close button moves to the left corner.
      await page.getByTestId('open-settings').click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
      await page.keyboard.press('Escape');

      // Back to a left-to-right language from inside the mirrored screen.
      await page.getByTestId('open-language').click();
      await page.getByTestId('language-option-en').click();
      await expect(page).toHaveURL(/\/en\/$/);
      await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    });
  }

  test('the wide layout is mirrored too and the TV screen opens right-to-left [F-M01-05]', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/ar/');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    const logo = await boxOf(page.getByTestId('app-logo'));
    expect(logo.x + logo.width / 2).toBeGreaterThan(720);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    await page.goto('/ar/tv/');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
});
