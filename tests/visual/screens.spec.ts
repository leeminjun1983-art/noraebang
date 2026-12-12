import type { Page } from '@playwright/test';
import { LOCALE_CODES } from '@gk/i18n';
import { DEFAULT_SKIN_ID, SKIN_IDS } from '@gk/themes';
import { E2E_ADMIN_PASSWORD, expect, test } from '../support/e2e';
import { auditLayout, captureScreen, hasVisibleFocus, VIEWPORT_NAMES, VIEWPORTS, type ViewportName } from '../support/layout';

/**
 * Screen checks (work order §19.4): every screen is opened at phone, tablet, PC and TV size,
 * in every language (default skin) and in every skin (Korean), and audited for sideways
 * scrolling, clipped or covered content, text contrast and touch target size.
 * Screenshots are kept in reports/screens/ as evidence.
 */

interface Screen {
  id: string;
  /** Path below /{locale}. */
  path: string;
  /** Bring the screen into the state to check; returns the selector to audit (or nothing = page). */
  open?: (page: Page) => Promise<string | void>;
  ready: string;
}

const dialog = (opener: string, id: string) => async (page: Page) => {
  await page.getByTestId(opener).click();
  await expect(page.getByTestId(id)).toBeVisible();
  return `[data-testid="${id}"]`;
};

const SCREENS: Screen[] = [
  { id: 'home', path: '/', ready: 'app-header' },
  { id: 'settings', path: '/', ready: 'app-header', open: dialog('open-settings', 'settings-dialog') },
  { id: 'language', path: '/', ready: 'app-header', open: dialog('open-language', 'language-dialog') },
  { id: 'skins', path: '/', ready: 'app-header', open: dialog('open-skin', 'skin-dialog') },
  { id: 'not-found', path: '/no-such-page/', ready: 'not-found' },
];

/** All languages with the default skin + every other skin in Korean. */
const COMBINATIONS: Array<{ locale: string; skin: string }> = [
  ...LOCALE_CODES.map((locale) => ({ locale, skin: DEFAULT_SKIN_ID })),
  ...SKIN_IDS.filter((skin) => skin !== DEFAULT_SKIN_ID).map((skin) => ({ locale: 'ko', skin })),
];

async function useSkin(page: Page, skin: string): Promise<void> {
  await page.evaluate((id) => {
    localStorage.setItem('gk.prefs.v1', JSON.stringify({ skin: id }));
    localStorage.setItem('gk.skin', id);
  }, skin);
}

for (const viewport of VIEWPORT_NAMES) {
  test.describe(`screens at ${viewport} size`, () => {
    test.use({ viewport: VIEWPORTS[viewport], hasTouch: viewport === 'phone' || viewport === 'tablet' });

    for (const screen of SCREENS) {
      test(`"${screen.id}" has no layout problems in any language or skin (${viewport}) [F-M16-06][F-M11-05]`, async ({ page }, testInfo) => {
        test.slow();
        const problems: string[] = [];
        for (const { locale, skin } of COMBINATIONS) {
          await page.goto(`/${locale}/`);
          await useSkin(page, skin);
          await page.goto(`/${locale}${screen.path}`);
          await expect(page.getByTestId(screen.ready)).toBeVisible();
          await expect(page.locator('html')).toHaveAttribute('data-skin', skin);
          const root = (await screen.open?.(page)) ?? undefined;
          await captureScreen(page, testInfo, viewport, `${screen.id}.${locale}.${skin}`);
          const found = await auditLayout(page, { root, touch: viewport === 'phone' || viewport === 'tablet' });
          for (const problem of found) problems.push(`[${locale} · ${skin}] ${problem.kind}: ${problem.detail}`);
        }
        expect(problems, problems.join('\n')).toEqual([]);
      });
    }
  });
}

const ADMIN_SECTIONS = ['overview', 'features', 'skins', 'qa', 'errors', 'usage', 'audit', 'settings'];

for (const viewport of ['phone', 'tablet', 'pc'] as ViewportName[]) {
  test.describe(`admin screens at ${viewport} size`, () => {
    test.use({ viewport: VIEWPORTS[viewport], hasTouch: viewport !== 'pc' });

    test(`the dashboard has no layout problems in Korean or English (${viewport}) [F-M16-06][F-M14-07]`, async ({ page }, testInfo) => {
      test.slow();
      const problems: string[] = [];
      const touch = viewport !== 'pc';
      for (const lang of ['ko', 'en']) {
        await page.goto('/admin/');
        await page.evaluate((value) => localStorage.setItem('gk.admin.lang', value), lang);
        await page.reload();
        if (await page.getByTestId('admin-login-form').isVisible().catch(() => false)) {
          for (const problem of await auditLayout(page, { touch })) problems.push(`[login · ${lang}] ${problem.kind}: ${problem.detail}`);
          await captureScreen(page, testInfo, viewport, `admin-login.${lang}`);
          await page.getByTestId('admin-password').fill(E2E_ADMIN_PASSWORD);
          await page.getByTestId('admin-login').click();
        }
        for (const section of ADMIN_SECTIONS) {
          await page.goto(`/admin/#/${section}`);
          await expect(page.getByTestId(`admin-section-${section}`)).toBeVisible();
          // Wait for the section's data instead of auditing a spinner.
          await expect(page.getByTestId(`admin-section-${section}`).getByRole('status')).toHaveCount(0);
          await captureScreen(page, testInfo, viewport, `admin-${section}.${lang}`);
          for (const problem of await auditLayout(page, { touch })) problems.push(`[${section} · ${lang}] ${problem.kind}: ${problem.detail}`);
        }
      }
      expect(problems, problems.join('\n')).toEqual([]);
    });
  });
}

test.describe('keyboard focus', () => {
  test('focused controls are clearly marked in every skin [F-M11-02]', async ({ page }) => {
    for (const skin of SKIN_IDS) {
      await page.goto('/en/');
      await useSkin(page, skin);
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-skin', skin);
      for (const id of ['open-language', 'open-skin', 'open-settings']) {
        expect(await hasVisibleFocus(page, `[data-testid="${id}"]`), `${id} in ${skin}`).toBe(true);
      }
    }
  });
});
