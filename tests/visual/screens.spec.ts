import type { Page } from '@playwright/test';
import { LOCALE_CODES } from '@gk/i18n';
import { DEFAULT_SKIN_ID, SKIN_IDS } from '@gk/themes';
import { expect, openAdmin, test } from '../support/e2e';
import { finishFakeVideo, presetFakeYouTube } from '../support/fake-youtube';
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

/** The video itself belongs to YouTube: its inside is not ours to audit (and never restyled). */
const PLAYER_EMBED = '[data-player-host]';

const isPhoneLayout = (page: Page) => page.getByTestId('bottom-nav').isVisible();

async function searchFor(page: Page, query: string): Promise<void> {
  await page.getByTestId('search-input').fill(query);
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', query);
}

/** Notifications disappear by themselves; wait so that they are not part of the audited screen. */
const toastsGone = (page: Page) => expect(page.getByTestId('toast')).toHaveCount(0);

/** One song on screen and three more reserved. */
async function startSinging(page: Page): Promise<void> {
  await searchFor(page, 'arirang');
  const results = page.getByTestId('search-result');
  await results.nth(0).getByTestId('play-now').click();
  await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
  for (const index of [1, 2, 3]) await results.nth(index).getByTestId('reserve').click();
  await expect(page.getByTestId('queue-count')).toHaveAttribute('data-count', '3');
  await toastsGone(page);
}

async function playFromPlayerTests(page: Page, videoId: string): Promise<void> {
  await searchFor(page, 'player test');
  await page.locator(`[data-testid="search-result"][data-video-id="${videoId}"]`).getByTestId('play-now').click();
}

const SCREENS: Screen[] = [
  { id: 'home', path: '/', ready: 'app-header' },
  {
    id: 'search-results',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await searchFor(page, 'arirang');
      await expect(page.getByTestId('search-result')).toHaveCount(8);
    },
  },
  { id: 'playing', path: '/', ready: 'app-header', open: startSinging },
  {
    id: 'queue',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await startSinging(page);
      if (await isPhoneLayout(page)) await page.getByTestId('nav-queue').click();
      await page.getByTestId('queue-clear').click();
      await expect(page.getByTestId('queue-clear-confirm')).toBeVisible();
    },
  },
  {
    id: 'library',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await searchFor(page, 'arirang');
      for (const index of [0, 1]) await page.getByTestId('search-result').nth(index).getByTestId('favorite-toggle').click();
      if (await isPhoneLayout(page)) await page.getByTestId('nav-library').click();
      else await page.getByTestId('browse-switch').locator('[data-value="library"]').click();
      await expect(page.getByTestId('library-song')).toHaveCount(2);
      await toastsGone(page);
    },
  },
  {
    id: 'finished',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await searchFor(page, 'arirang');
      await page.getByTestId('search-result').first().getByTestId('play-now').click();
      await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
      await finishFakeVideo(page);
      await expect(page.getByTestId('player-finished')).toBeVisible();
    },
  },
  {
    id: 'player-error',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await playFromPlayerTests(page, 'ERR100notfd');
      // Keep the notice on screen: without this the song is skipped after a countdown.
      await page.getByTestId('player-error-stay').click();
      await expect(page.getByTestId('player-error-countdown')).toHaveCount(0);
    },
  },
  {
    id: 'autoplay-blocked',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await playFromPlayerTests(page, 'BLOCKEDauto');
      await expect(page.getByTestId('autoplay-blocked')).toBeVisible();
    },
  },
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

/** Start from an empty browser (no queue, favorites or history of the previous combination) with this skin. */
async function useSkin(page: Page, skin: string): Promise<void> {
  await page.evaluate((id) => {
    localStorage.clear();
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
        // Songs keep playing while a screen is checked (the test double's default is 8 seconds).
        await presetFakeYouTube(page, { defaultDuration: 3600 });
        const problems: string[] = [];
        for (const { locale, skin } of COMBINATIONS) {
          await page.goto(`/${locale}/`);
          await useSkin(page, skin);
          await page.goto(`/${locale}${screen.path}`);
          await expect(page.getByTestId(screen.ready)).toBeVisible();
          await expect(page.locator('html')).toHaveAttribute('data-skin', skin);
          const root = (await screen.open?.(page)) ?? undefined;
          await captureScreen(page, testInfo, viewport, `${screen.id}.${locale}.${skin}`);
          const found = await auditLayout(page, { root, touch: viewport === 'phone' || viewport === 'tablet', ignore: [PLAYER_EMBED] });
          for (const problem of found) problems.push(`[${locale} · ${skin}] ${problem.kind}: ${problem.detail}`);
        }
        expect(problems, problems.join('\n')).toEqual([]);
      });
    }
  });
}

const ADMIN_SECTIONS = ['overview', 'features', 'search', 'skins', 'qa', 'errors', 'usage', 'audit', 'settings'];

for (const viewport of ['phone', 'tablet', 'pc'] as ViewportName[]) {
  test.describe(`admin screens at ${viewport} size`, () => {
    test.use({ viewport: VIEWPORTS[viewport], hasTouch: viewport !== 'pc' });

    test(`the dashboard has no layout problems in Korean or English (${viewport}) [F-M16-06][F-M14-07]`, async ({ page, adminSession }, testInfo) => {
      test.slow();
      const problems: string[] = [];
      const touch = viewport !== 'pc';
      const languages = ['ko', 'en'];
      const useLanguage = async (lang: string): Promise<void> => {
        await page.evaluate((value) => localStorage.setItem('gk.admin.lang', value), lang);
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
      };

      // The sign-in screen: this browser has no session yet.
      await page.goto('/admin/');
      for (const lang of languages) {
        await useLanguage(lang);
        await expect(page.getByTestId('admin-login-form')).toBeVisible();
        await captureScreen(page, testInfo, viewport, `admin-login.${lang}`);
        for (const problem of await auditLayout(page, { touch })) problems.push(`[login · ${lang}] ${problem.kind}: ${problem.detail}`);
      }

      // The dashboard, with the session this worker's tests share (signing in is tested in tests/e2e/admin.spec.ts).
      await openAdmin(page, adminSession);
      for (const lang of languages) {
        await useLanguage(lang);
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
