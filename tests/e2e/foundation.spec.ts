import { expect, horizontalOverflow, test } from '../support/e2e';
import { installFakeYouTube } from '../support/fake-youtube';

test.describe('first visit and language [M01]', () => {
  test('opens in the browser language and estimates the search country [F-M01-01][F-M01-02][S01][S02]', async ({ browser, server, pageErrors: _unused }) => {
    const context = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
    await installFakeYouTube(context);
    const page = await context.newPage();
    const response = await page.goto(`${server.url}/`);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/ko\/$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
    await expect(page.getByTestId('app-logo')).toContainText('노래방');
    // Installed from a Korean page, the app is called 노래방; from any other language, Noraebang.
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.ko.webmanifest');
    expect(((await (await page.request.get(`${server.url}/manifest.ko.webmanifest`)).json()) as { name: string }).name).toBe('노래방');
    expect(((await (await page.request.get(`${server.url}/manifest.webmanifest`)).json()) as { name: string }).name).toBe('Noraebang');
    // The app brings its own languages: browsers are told not to translate the page (a translated
    // page crashes when the app updates its text — seen on a real phone, D-072).
    await expect(page.locator('html')).toHaveAttribute('translate', 'no');
    await expect(page.locator('meta[name="google"]')).toHaveAttribute('content', 'notranslate');
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('settings-country')).toContainText('대한민국');
    await context.close();
  });

  test('falls back to English for an unsupported browser language [F-M01-01]', async ({ browser, server }) => {
    const context = await browser.newContext({ locale: 'xx-XX' });
    await installFakeYouTube(context);
    const page = await context.newPage();
    await page.goto(`${server.url}/`);
    await expect(page).toHaveURL(/\/en\/$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await context.close();
  });

  test('the user can change the language and the choice is remembered [F-M01-03][S02]', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/en\/$/);
    await page.getByTestId('open-language').click();
    await page.getByTestId('language-option-ko').click();
    await expect(page).toHaveURL(/\/ko\/$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
    // The explicit choice wins over the browser language on the next visit.
    await page.goto('/');
    await expect(page).toHaveURL(/\/ko\/$/);
  });

  test('the user can change the search country independently of the language [F-M01-02]', async ({ page }) => {
    await page.goto('/en/');
    await page.getByTestId('open-settings').click();
    await page.getByTestId('settings-country').selectOption('JP');
    await page.keyboard.press('Escape');
    await page.reload();
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('settings-country')).toHaveValue('JP');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('the language-neutral entry page redirects without the server redirect [F-M01-01]', async ({ browser, server }) => {
    // A plain static host serves index.html for "/"; simulate that by opening the file path directly.
    const context = await browser.newContext({ locale: 'ko-KR' });
    await installFakeYouTube(context);
    const page = await context.newPage();
    await page.goto(`${server.url}/index.html`);
    await expect(page).toHaveURL(/\/ko\/$/);
    await context.close();
  });
});

test.describe('skins [M11]', () => {
  test('changing the skin applies immediately and survives a reload [F-M11-01][F-M11-03][S14]', async ({ page }) => {
    await page.goto('/en/');
    await expect(page.locator('html')).toHaveAttribute('data-skin', 'premium-dark');
    const before = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    // The skins are chosen in the settings (D-096): the header keeps language and settings only.
    await expect(page.getByTestId('open-skin')).toHaveCount(0);
    await page.getByTestId('open-settings').click();
    await page.getByTestId('skin-option-minimal-light').click();
    await expect(page.locator('html')).toHaveAttribute('data-skin', 'minimal-light');
    const after = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(after).not.toBe(before);
    await page.keyboard.press('Escape');
    await page.reload();
    // Applied by the inline boot script before the app code runs — no flash of the default skin.
    await expect(page.locator('html')).toHaveAttribute('data-skin', 'minimal-light');
  });

  test('the operator can disable a skin and change the default [F-M11-04][F-M14-03]', async ({ page, admin }) => {
    await admin.setSetting('themes.config', { enabled: ['neon-club', 'luxury-gold'], defaultSkin: 'neon-club', overrides: {} });
    await page.goto('/en/');
    await expect(page.locator('html')).toHaveAttribute('data-skin', 'neon-club');
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('skin-option-neon-club')).toBeVisible();
    await expect(page.getByTestId('skin-option-luxury-gold')).toBeVisible();
    await expect(page.getByTestId('skin-option-premium-dark')).toHaveCount(0);
  });
});

test.describe('settings and resilience [M17][M18]', () => {
  test('settings are stored in the browser and can be reset [F-M17-01][F-M17-04]', async ({ page }) => {
    await page.goto('/en/');
    await page.getByTestId('open-settings').click();
    await page.getByTestId('settings-nickname').fill('  Minjun  ');
    await page.getByTestId('settings-nickname').blur();
    await page.keyboard.press('Escape');
    await page.reload();
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('settings-nickname')).toHaveValue('Minjun');
    await page.getByTestId('settings-reset').click();
    await page.getByTestId('settings-reset-yes').click();
    await expect(page.getByTestId('settings-nickname')).toHaveValue('');
    await expect(page.getByTestId('toast').first()).toBeVisible();
  });

  test('the settings say what is kept and link to the YouTube terms and the Google privacy policy [F-M17-06]', async ({ page }) => {
    for (const [locale, word, title] of [['en', 'does not tell who you are', 'Privacy and terms'], ['ko', '누구인지 알 수 없는', '개인정보·이용 안내']] as const) {
      await page.goto(`/${locale}/`);
      await page.getByTestId('open-settings').click();
      await expect(page.getByTestId('settings-about-server')).toContainText(word);
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(page.getByTestId('settings-youtube-terms')).toHaveAttribute('href', 'https://www.youtube.com/t/terms');
      await expect(page.getByTestId('settings-google-privacy')).toHaveAttribute('href', 'https://policies.google.com/privacy');
      for (const id of ['settings-youtube-terms', 'settings-google-privacy']) {
        await expect(page.getByTestId(id)).toHaveAttribute('target', '_blank');
        await expect(page.getByTestId(id)).toHaveAttribute('rel', 'noreferrer');
      }
    }
  });

  test('corrupted saved data does not break the app [F-M17-05][S20]', async ({ page, pageErrors }) => {
    await page.goto('/en/');
    await page.evaluate(() => {
      localStorage.setItem('gk.prefs.v1', '{not json');
      localStorage.setItem('gk.config.v1', '"garbage"');
      localStorage.setItem('gk.skin', 'no-such-skin');
    });
    await page.reload();
    await expect(page.getByTestId('app-header')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-skin', 'premium-dark');
    expect(pageErrors).toEqual([]);
  });

  test('the app still opens when the API is unreachable and says so [F-M18-03][S20]', async ({ page }) => {
    await page.route('**/api/config', (route) => route.abort('connectionrefused'));
    await page.goto('/en/');
    await expect(page.getByTestId('app-header')).toBeVisible();
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('server-unreachable')).toBeVisible();
  });

  test('unknown addresses show the 404 page in the address language [F-M19-03]', async ({ page }) => {
    const response = await page.goto('/ko/no-such-page/');
    expect(response?.status()).toBe(404);
    await expect(page.getByTestId('not-found')).toContainText('페이지를 찾을 수 없습니다');
  });

  test('browser errors are reported to the operator without personal data [F-M18-01]', async ({ page, admin }) => {
    await page.goto('/en/?t=SECRETTOKEN123456#k=ANOTHERSECRET12345');
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error('e2e synthetic failure token=abc123SECRET');
      }, 0);
    });
    await expect
      .poll(async () => {
        const { entries } = await admin.get<{ entries: Array<{ message: string; source: string; context: { path?: string } }> }>('/errors?limit=20');
        return entries.find((entry) => entry.message.includes('e2e synthetic failure'));
      })
      .toBeTruthy();
    const { entries } = await admin.get<{ entries: Array<{ message: string; source: string; context: { path?: string } }> }>('/errors?limit=20');
    const entry = entries.find((item) => item.message.includes('e2e synthetic failure'))!;
    expect(entry.source).toBe('client');
    expect(entry.message).not.toContain('abc123SECRET');
    expect(JSON.stringify(entry.context)).not.toContain('SECRETTOKEN');
    expect(JSON.stringify(entry.context)).not.toContain('ANOTHERSECRET');
    expect(entry.context.path).toBe('/en/');
  });

  test('the start screen has no sideways scrolling on a small phone [F-M11-05]', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/ko/');
    await expect(page.getByTestId('app-header')).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('settings-dialog')).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
});

test.describe('version [M19]', () => {
  test('the running version is shown to users [F-M19-02]', async ({ page, request, server }) => {
    const version = await (await request.get(`${server.url}/api/version`)).json();
    expect(version.version).toMatch(/^\d+\.\d+\.\d+/);
    await page.goto('/ko/');
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('app-version')).toContainText(version.version);
  });
});

test.describe('security headers [M18]', () => {
  test('pages are served with a content security policy and safe defaults [F-M18-04]', async ({ request, server }) => {
    const response = await request.get(`${server.url}/en/`);
    const headers = response.headers();
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['permissions-policy']).toContain('camera=(self)');
  });
});

test.describe('start-up failures [M18]', () => {
  test('errors before the app code runs are still reported [F-M18-02]', async ({ page, admin }) => {
    // Throw from an inline script that runs before any application code is loaded.
    await page.route('**/en/', async (route) => {
      const response = await route.fetch();
      const html = (await response.text()).replace('</head>', '<script>setTimeout(function(){ throw new Error("early boom before hydration"); }, 0);</script></head>');
      await route.fulfill({ response, body: html });
    });
    await page.goto('/en/');
    await expect
      .poll(async () => {
        const { entries } = await admin.get<{ entries: Array<{ message: string; code: string }> }>('/errors?limit=20');
        return entries.find((entry) => entry.message.includes('early boom'))?.code;
      })
      .toBe('EARLY_ERROR');
  });

  test('a browser that cannot run the app sees a message and the operator a report [F-M18-02]', async ({ page, admin }) => {
    await page.clock.install();
    // Simulate an unsupported browser: every application script fails to parse.
    await page.route('**/_next/static/**/*.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: 'this is not valid javascript ((' }));
    await page.goto('/en/');
    await expect(page.getByTestId('boot-failed')).toHaveCount(0);
    await page.clock.fastForward(16_000);
    await expect(page.getByTestId('boot-failed')).toBeVisible();
    await expect
      .poll(async () => {
        const { entries } = await admin.get<{ entries: Array<{ code: string }> }>('/errors?limit=20');
        return entries.some((entry) => entry.code === 'BOOT_FAILED');
      })
      .toBe(true);
  });
});
