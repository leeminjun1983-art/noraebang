import { rmSync, writeFileSync } from 'node:fs';
import { evaluate, FEATURES, SCENARIOS } from '@gk/quality-check';
import { E2E_ADMIN_PASSWORD, expect, horizontalOverflow, loginToAdmin, openAdmin, test } from '../support/e2e';

test.describe('admin dashboard [M14]', () => {
  test('requires a password; wrong passwords are rejected [F-M14-01][S18]', async ({ page }) => {
    await page.goto('/admin/');
    await expect(page.getByTestId('admin-login-form')).toBeVisible();
    await page.getByTestId('admin-password').fill('definitely-wrong');
    await page.getByTestId('admin-login').click();
    await expect(page.getByTestId('admin-login-form').getByRole('alert')).toBeVisible();
    await expect(page.getByTestId('status-server')).toHaveCount(0);

    await page.getByTestId('admin-password').fill(E2E_ADMIN_PASSWORD);
    await page.getByTestId('admin-login').click();
    await expect(page.getByTestId('status-server')).toBeVisible();
    await expect(page.getByTestId('status-build-version')).not.toBeEmpty();
    await expect(page.getByTestId('status-database')).toContainText(/Connected|연결됨/);
  });

  test('admin API is closed without a session [F-M14-01]', async ({ request, server }) => {
    for (const path of ['/status', '/settings', '/audit', '/errors', '/usage']) {
      const response = await request.get(`${server.url}/api/admin${path}`);
      expect(response.status(), path).toBe(401);
    }
    const write = await request.put(`${server.url}/api/admin/settings/features`, { data: { value: {} }, headers: { 'x-gk-csrf': '1' } });
    expect(write.status()).toBe(401);
  });

  test('a setting change is validated, applied to the app and recorded [F-M14-02][F-M14-04][S19]', async ({ page, request, server, admin: _cleanup, adminSession }) => {
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-features').click();
    const toggle = page.getByTestId('feature-carMode');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await page.getByTestId('setting-features-save').click();
    await expect(page.getByTestId('setting-features-saved')).toBeVisible();

    const config = await (await request.get(`${server.url}/api/config`)).json();
    expect(config.features.carMode).toBe(false);

    await page.getByTestId('admin-nav-audit').click();
    const first = page.getByTestId('audit-entry').first();
    await expect(first).toHaveAttribute('data-action', 'setting.update');
    await expect(first).toHaveAttribute('data-target', 'features');
  });

  test('invalid settings are rejected and nothing changes [F-M14-05]', async ({ page, request, server, admin: _cleanup, adminSession }) => {
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-settings').click();
    await page.getByTestId('setting-features-json').fill('{"search": "yes"}');
    await page.getByTestId('setting-features-save').click();
    await expect(page.getByTestId('setting-features-issues')).toContainText('search');
    const config = await (await request.get(`${server.url}/api/config`)).json();
    expect(config.features.search).toBe(true);
  });

  test('settings can be restored to defaults [F-M14-06]', async ({ page, request, server, admin, adminSession }) => {
    await admin.setSetting('features', { danceCoach: false, ads: false });
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-features').click();
    await expect(page.getByTestId('feature-danceCoach')).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('setting-features-restore').click();
    await page.getByTestId('setting-features-restore-confirm').click();
    await expect(page.getByTestId('feature-danceCoach')).toHaveAttribute('aria-checked', 'true');
    const config = await (await request.get(`${server.url}/api/config`)).json();
    expect(config.features.danceCoach).toBe(true);
    expect(config.features.ads).toBe(true);
  });

  test('low-contrast skin colors cannot be saved [F-M11-04]', async ({ page, admin: _cleanup, adminSession }) => {
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-skins').click();
    const card = page.getByTestId('skin-admin-premium-dark');
    await card.locator('summary').click();
    // Text color equal to the background → unreadable.
    await page.getByTestId('skin-color-premium-dark-fg').fill('#0d0d12');
    await expect(page.getByTestId('skin-contrast-premium-dark')).toBeVisible();
    await page.getByTestId('setting-themes.config-save').click();
    await expect(page.getByTestId('setting-themes.config-issues')).toContainText(/contrast/i);
  });

  test('signing out closes the session [F-M14-01]', async ({ page, server }) => {
    await loginToAdmin(page);
    await page.getByTestId('admin-logout').click();
    await expect(page.getByTestId('admin-login-form')).toBeVisible();
    const response = await page.request.get(`${server.url}/api/admin/status`);
    expect(response.status()).toBe(401);
  });

  test('the dashboard works on a phone-sized screen [F-M14-07]', async ({ page, adminSession }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-tab-errors').click();
    await expect(page.getByTestId('errors-source')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('shows service status, deployed version and API usage [F-M14-09][F-M19-02]', async ({ page, request, server, adminSession, admin }) => {
    const version = await (await request.get(`${server.url}/api/version`)).json();
    // Other tests of this worker may have searched already, so both usage states are set up here.
    // 1. No external call was made: the dashboard says so instead of showing made-up numbers.
    await page.route('**/api/admin/usage?**', (route) => route.fulfill({ json: { rows: [] } }));
    await openAdmin(page, adminSession);
    await expect(page.getByTestId('status-server')).toContainText(/Running|정상 동작/);
    await expect(page.getByTestId('status-database')).toContainText(/Connected|연결됨/);
    await expect(page.getByTestId('status-build-version')).toHaveText(version.version);
    await expect(page.getByTestId('status-version')).toContainText(version.gitSha);
    await expect(page.getByTestId('admin-title')).toContainText(`v${version.version}`);
    // The dashboard has its own Korean / English switch: browsers are told not to translate it (D-072).
    await expect(page.locator('html')).toHaveAttribute('translate', 'no');
    await expect(page.locator('meta[name="google"]')).toHaveAttribute('content', 'notranslate');
    await expect(page.getByTestId('status-errors')).toBeVisible();
    await page.getByTestId('admin-nav-usage').click();
    await expect(page.getByTestId('usage-empty')).toBeVisible();
    // D-203: what spent the searches of a day, on a phone too.
    await page.unroute('**/api/admin/usage?**');
    const works = [['dance_find_mv', 14, 14], ['visitor', 9, 31], ['dance_find_words', 2, 2], ['karaoke_review', 0, 706], ['dance_list', 0, 25], ['dance_list_solo', 0, 12]].map(([work, searches, lookups]) => ({ day: '2026-12-28', provider: 'youtube', work, searches, lookups }));
    await page.route('**/api/admin/usage?**', (route) => route.fulfill({ json: { rows: [{ day: '2026-12-28', provider: 'youtube', endpoint: 'search.list', calls: 25, units: 2500, errors: 0 }], works } }));
    const before = page.viewportSize()!;
    await page.evaluate(() => localStorage.setItem('gk.admin.lang', 'ko'));
    for (const [width, height] of [[1440, 900], [360, 740]] as const) {
      await page.setViewportSize({ width, height });
      await page.reload();
      await expect(page.getByTestId('usage-works').locator('[data-work="visitor"]')).toContainText('931');
      // D-233: looking through the channels' names costs no search.
      await expect(page.getByTestId('usage-works').locator('[data-work="dance_list"]')).toContainText('채널 목록에서');
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `test-results/d203-usage-${width}.png` });
    }
    await page.setViewportSize(before);
    await page.evaluate(() => localStorage.removeItem('gk.admin.lang'));
    await page.reload();
    await page.unroute('**/api/admin/usage?**');

    // 2. After a search that reached the provider, its real numbers are listed.
    const searched = await request.get(`${server.url}/api/search?q=${encodeURIComponent('usage check song')}&country=US`);
    expect(searched.status()).toBe(200);
    interface UsageRow {
      provider: string;
      endpoint: string;
      calls: number;
      units: number;
    }
    const searchRow = async () => (await admin.get<{ rows: UsageRow[] }>('/usage?days=30')).rows.find((row) => row.provider === 'fixture' && row.endpoint === 'search.list');
    await expect.poll(async () => (await searchRow())?.calls ?? 0).toBeGreaterThan(0);
    const row = await searchRow();
    await page.getByTestId('admin-nav-overview').click();
    await page.getByTestId('admin-nav-usage').click();
    // Exactly the search calls — a channel list for the playback test has a row of its own.
    const line = page.getByTestId('usage-table').locator('tbody tr').filter({ has: page.locator('td', { hasText: /^search\.list$/ }) });
    await expect(line).toHaveCount(1);
    await expect(line.locator('td').nth(1)).toHaveText('fixture');
    await expect(line.locator('td').nth(3)).toHaveText(String(row?.calls));
    await expect(line.locator('td').nth(4)).toHaveText(String(row?.units));
    await expect(page.getByTestId('usage-empty')).toHaveCount(0);
  });

  test('QA results: nothing is shown as complete before a QA run [F-M14-08]', async ({ page, server, adminSession }) => {
    rmSync(server.qaReportPath, { force: true });
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-qa').click();
    await expect(page.getByTestId('qa-no-report')).toBeVisible();
    await expect(page.getByTestId('qa-gate-state')).toHaveAttribute('data-ok', 'false');
    await expect(page.getByTestId('qa-count-pass')).toHaveText('0');
    await expect(page.getByTestId('qa-count-not_run')).toHaveText(String(FEATURES.length + SCENARIOS.length));
    await page.getByTestId('qa-module-toggle-M04').click();
    await expect(page.getByTestId('qa-item-F-M04-01')).toHaveAttribute('data-status', 'not_run');
  });

  test('QA results: shows per-feature states, failures and whether the report matches this build [F-M14-08][F-M16-03]', async ({ page, request, server, adminSession }) => {
    const version = await (await request.get(`${server.url}/api/version`)).json();
    expect(version.fingerprint, 'the production build carries its source fingerprint').toMatch(/^[0-9a-f]{16}$/);
    const report = (sourceFingerprint: string) =>
      evaluate({
        generatedAt: '2026-12-12T10:00:00.000Z',
        codeVersion: 'abc123def456',
        appVersion: version.version,
        sourceFingerprint,
        steps: [{ name: 'typecheck', ok: true, durationMs: 1200 }],
        results: [
          { runner: 'playwright', project: 'e2e', file: 'tests/e2e/queue.spec.ts', title: 'adds [F-M04-01]', status: 'passed', durationMs: 300 },
          // Logic tests alone do not verify something the user sees: stays "not run".
          { runner: 'vitest', project: 'unit', file: 'packages/queue/src/queue.test.ts', title: 'clears [F-M04-03]', status: 'passed', durationMs: 3 },
          { runner: 'playwright', project: 'e2e', file: 'tests/e2e/queue.spec.ts', title: 'reorders [F-M04-02][S06]', status: 'failed', durationMs: 900, error: 'expected the second song to be first', attachments: ['reports/qa/failures/01-queue-test-failed-1.png'] },
        ],
      });
    writeFileSync(server.qaReportPath, JSON.stringify(report(version.fingerprint)));
    try {
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-qa').click();
      await expect(page.getByTestId('qa-no-report')).toHaveCount(0);
      await expect(page.getByTestId('qa-mismatch')).toHaveCount(0);
      await expect(page.getByTestId('qa-match')).toHaveText(/Yes|일치/);
      await expect(page.getByTestId('qa-code-version')).toHaveText('abc123def456');
      await expect(page.getByTestId('qa-gate-state')).toHaveAttribute('data-ok', 'false');
      await expect(page.getByTestId('qa-count-pass')).toHaveText('1');
      await expect(page.getByTestId('qa-count-fail')).toHaveText('2'); // F-M04-02 and scenario S06

      // The failure record carries message, reproduction command, attachment and code version.
      const failure = page.getByTestId('qa-failure');
      await expect(failure).toContainText('expected the second song to be first');
      await expect(failure).toContainText('pnpm exec playwright test tests/e2e/queue.spec.ts -g "reorders [F-M04-02][S06]"');
      await expect(failure).toContainText('01-queue-test-failed-1.png');
      await expect(failure).toContainText('abc123def456');
      await expect(page.getByTestId('qa-blocker').first()).toBeVisible();

      await page.getByTestId('qa-module-toggle-M04').click();
      await expect(page.getByTestId('qa-item-F-M04-01')).toHaveAttribute('data-status', 'pass');
      await expect(page.getByTestId('qa-item-F-M04-02')).toHaveAttribute('data-status', 'fail');
      await expect(page.getByTestId('qa-item-F-M04-03')).toHaveAttribute('data-status', 'not_run');
      await expect(page.getByTestId('qa-item-F-M04-03')).toContainText(/no passing browser test|화면\(브라우저\) 검증/);
      await page.getByTestId('qa-filter').getByRole('radio', { name: /Failed|실패/ }).click();
      await expect(page.getByTestId('qa-item-F-M04-02')).toBeVisible();
      await expect(page.getByTestId('qa-item-F-M04-01')).toHaveCount(0);
      await expect(page.getByTestId('qa-item-S06')).toHaveAttribute('data-status', 'fail');
      await expect(page.getByTestId('qa-item-X-M02-01')).toHaveAttribute('data-status', 'needs_external');
      await expect(page.getByTestId('qa-item-D-M07-01')).toHaveAttribute('data-status', 'needs_device');

      // A report made for other code is flagged instead of being presented as current.
      writeFileSync(server.qaReportPath, JSON.stringify(report('0000000000000000')));
      await page.getByTestId('qa-reload').click();
      await expect(page.getByTestId('qa-mismatch')).toBeVisible();
      await expect(page.getByTestId('qa-match')).toHaveText(/No|불일치/);

      await page.setViewportSize({ width: 390, height: 780 });
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    } finally {
      rmSync(server.qaReportPath, { force: true });
    }
  });
});
