import type { Page } from '@playwright/test';
import { expect, openAdmin, test, type AdminSession, searchBox } from '../support/e2e';

/**
 * Search settings in the dashboard (work order §4.4, §17): provider status, ranking / exclusion
 * rules, per-country keyword profiles and the ranking preview. Search runs on the sample catalog.
 */

const GRACE = {
  karaoke: 'Traditional - Amazing Grace (Karaoke Version)',
  lyrics: 'Traditional - Amazing Grace (Lyrics)',
  other: 'Amazing Grace - acoustic cover',
};

async function openSearchSettings(page: Page, session: AdminSession): Promise<void> {
  await openAdmin(page, session);
  await page.getByTestId('admin-nav-search').click();
  await expect(page.getByTestId('search-state')).toBeVisible();
}

async function userSearch(page: Page, query: string): Promise<string[]> {
  await page.goto('/en/');
  await (await searchBox(page)).fill(query);
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', query);
  return page.getByTestId('search-result').getByTestId('song-title').allTextContents();
}

test.describe('search settings in the dashboard [M02][M14]', () => {
  test('shows the provider status, quota use and cache, and the cache can be cleared [F-M14-10][F-M14-09]', async ({ page, request, server, adminSession }) => {
    // Two searches by a user: answers are cached and the calls are counted.
    for (const query of ['amazing grace', 'neon skyline']) expect((await request.get(`${server.url}/api/search?q=${encodeURIComponent(query)}&country=US`)).status()).toBe(200);

    await openSearchSettings(page, adminSession);
    await expect(page.getByTestId('search-provider')).toHaveText('Sample data (tests only)');
    await expect(page.getByTestId('search-status-sample')).toContainText('not real YouTube results');
    await expect(page.getByTestId('search-state').locator('[data-state]')).toHaveAttribute('data-state', 'ready');
    const [used, budget] = ((await page.getByTestId('search-units').textContent()) ?? '').split('/').map((part) => Number(part.replace(/[^\d]/g, '')));
    expect(used).toBeGreaterThan(0);
    expect(budget).toBe(9000);
    const cachedBefore = Number.parseInt((await page.getByTestId('search-cache-entries').textContent()) ?? '', 10);
    expect(cachedBefore).toBeGreaterThanOrEqual(2);

    await page.getByTestId('search-cache-clear').click();
    await expect(page.getByTestId('search-cache-clear-confirm')).toBeVisible();
    await page.getByTestId('search-cache-clear-yes').click();
    await expect(page.getByTestId('search-cache-cleared')).toContainText(`${cachedBefore} cached answers were removed`);
    await expect(page.getByTestId('search-cache-entries')).toContainText(/^0 /);

    // The action is part of the change history.
    await page.getByTestId('admin-nav-audit').click();
    await expect(page.getByTestId('audit-entry').first()).toHaveAttribute('data-action', 'search.cache_clear');
  });

  test('a missing provider is shown as "external service setup needed", never as working [F-M02-07]', async ({ page, adminSession }) => {
    await page.route('**/api/admin/search/status', (route) =>
      route.fulfill({
        json: { provider: 'youtube', configured: false, state: 'not_configured', pausedReason: null, pausedUntil: null, unitsToday: 0, lookupUnitsToday: 0, dailyUnitBudget: 9000, costPerSearchCall: 101, cache: { entries: 0, ttlHours: 24 } },
      }),
    );
    await openSearchSettings(page, adminSession);
    await expect(page.getByTestId('search-provider')).toHaveText('YouTube Data API v3');
    await expect(page.getByTestId('search-state').locator('[data-state]')).toHaveAttribute('data-state', 'not_configured');
    await expect(page.getByTestId('search-state')).toContainText('Not connected');
    await expect(page.getByTestId('search-status-missing')).toContainText('YOUTUBE_API_KEY');
    await expect(page.getByTestId('search-status-missing')).toContainText('external service setup needed');
    await expect(page.getByTestId('search-status-sample')).toHaveCount(0);
  });

  test('ranking and exclusion rules are edited in the dashboard and change what users find [F-M02-06][F-M14-10][F-M14-03]', async ({ page, admin: _cleanup, adminSession }) => {
    const before = await userSearch(page, 'amazing grace');
    expect(before[0]).toBe(GRACE.karaoke);
    expect(before).toContain(GRACE.other);

    await openSearchSettings(page, adminSession);
    await page.getByTestId('rules-exclude-keywords-input').fill('acoustic');
    await page.getByTestId('rules-exclude-keywords-add').click();
    await expect(page.getByTestId('rules-exclude-keywords-list')).toContainText('acoustic');
    await page.getByTestId('rules-weight-karaoke').fill('5');
    await page.getByTestId('rules-weight-lyrics').fill('300');
    await page.getByTestId('setting-search.rules-save').click();
    await expect(page.getByTestId('setting-search.rules-saved')).toBeVisible();

    // The preview shows the new order with the score of every result.
    await page.getByTestId('preview-query').fill('amazing grace');
    await page.getByTestId('preview-country').fill('us');
    await page.getByTestId('preview-run').click();
    await expect(page.getByTestId('preview-result')).toHaveAttribute('data-country', 'US');
    const rows = page.getByTestId('preview-row');
    await expect(rows.first()).toHaveAttribute('data-kind', 'lyrics');
    await expect(rows.first().getByTestId('preview-title')).toHaveText(GRACE.lyrics);
    const scores = (await rows.getByTestId('preview-score').allTextContents()).map(Number);
    expect(scores.length).toBeGreaterThan(1);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(scores[0]).toBeGreaterThanOrEqual(300);
    await expect(page.getByTestId('preview-table')).not.toContainText('acoustic cover');
    await expect(page.getByTestId('preview-steps')).toContainText('amazing grace karaoke');

    // Users get the same order from their next search on.
    const after = await userSearch(page, 'amazing grace');
    expect(after[0]).toBe(GRACE.lyrics);
    expect(after).not.toContain(GRACE.other);
    expect(after).toContain(GRACE.karaoke);
  });

  test('rule values that make no sense are refused and nothing changes [F-M14-02][F-M14-05]', async ({ page, admin, adminSession }) => {
    await openSearchSettings(page, adminSession);
    await page.getByTestId('rules-min-duration').fill('900');
    await page.getByTestId('rules-max-duration').fill('60');
    await page.getByTestId('setting-search.rules-save').click();
    await expect(page.getByTestId('setting-search.rules-issues')).toContainText('minDurationSec');
    await expect(page.getByTestId('setting-search.rules-saved')).toHaveCount(0);
    const stored = await admin.get<{ value: { minDurationSec: number; maxDurationSec: number }; usingDefault: boolean }>('/settings/search.rules');
    expect(stored.value).toMatchObject({ minDurationSec: 45, maxDurationSec: 900 });
    expect(stored.usingDefault).toBe(true);

    // An empty number field is refused as well (not silently turned into 0).
    await page.getByTestId('setting-search.rules-discard').click();
    await page.getByTestId('rules-daily-budget').fill('');
    await page.getByTestId('setting-search.rules-save').click();
    await expect(page.getByTestId('setting-search.rules-issues')).toContainText('dailyUnitBudget');
  });

  test('keyword profiles are edited per country and feed the start screen [F-M02-06][F-M02-04]', async ({ page, request, server, admin: _cleanup, adminSession }) => {
    const quick = async (country: string) => ((await (await request.get(`${server.url}/api/search/home?country=${country}`)).json()) as { quickSearches: string[] }).quickSearches;
    const defaults = await quick('NL');
    expect(defaults).toContain('pop hits');

    await openSearchSettings(page, adminSession);
    const editor = page.getByTestId('profile-editor');
    await expect(editor).toHaveAttribute('data-country', 'DEFAULT');
    // Brand names are disclosed as keywords only, right where they are edited.
    await page.getByTestId('profiles-country').selectOption('KR');
    await expect(editor).toHaveAttribute('data-country', 'KR');
    await expect(page.getByTestId('profile-brands-list')).toContainText('TJ');
    await expect(editor).toContainText("not connected to those companies' databases");

    // Change the Korean quick searches.
    await page.getByTestId('profile-quick-input').fill('캐럴');
    await page.getByTestId('profile-quick-add').click();
    // Add a profile for a country that had none.
    await page.getByTestId('profiles-new-country').fill('nl');
    await page.getByTestId('profiles-add').click();
    await expect(editor).toHaveAttribute('data-country', 'NL');
    await expect(page.getByTestId('profile-karaoke-list')).toContainText('karaoke');
    await page.getByTestId('profile-quick-input').fill('Nederpop');
    await page.getByTestId('profile-quick-add').click();
    await page.getByTestId('setting-search.keywordProfiles-save').click();
    await expect(page.getByTestId('setting-search.keywordProfiles-saved')).toBeVisible();

    expect(await quick('KR')).toContain('캐럴');
    expect(await quick('NL')).toEqual(['Nederpop']);

    // A user whose search country is Korea sees the new quick search on the start screen.
    await page.goto('/ko/');
    await page.evaluate(() => localStorage.setItem('gk.prefs.v1', JSON.stringify({ country: 'KR' })));
    await page.reload();
    await expect(page.getByTestId('quick-search').filter({ hasText: '캐럴' })).toBeVisible();

    // Removing the profile brings the default one back for that country.
    await page.goto('/admin/#/search');
    await page.getByTestId('profiles-country').selectOption('NL');
    await page.getByTestId('profile-remove').click();
    await expect(editor).toHaveAttribute('data-country', 'DEFAULT');
    await page.getByTestId('setting-search.keywordProfiles-save').click();
    await expect(page.getByTestId('setting-search.keywordProfiles-saved')).toBeVisible();
    expect(await quick('NL')).toEqual(defaults);
  });

  test('a duplicate or malformed country profile cannot be added [F-M14-02]', async ({ page, admin: _cleanup, adminSession }) => {
    await openSearchSettings(page, adminSession);
    await page.getByTestId('profiles-new-country').fill('K1');
    await page.getByTestId('profiles-add').click();
    await expect(page.getByTestId('setting-search.keywordProfiles')).toContainText('Enter a 2-letter country code');
    await page.getByTestId('profiles-new-country').fill('kr');
    await page.getByTestId('profiles-add').click();
    await expect(page.getByTestId('setting-search.keywordProfiles')).toContainText('already has a profile');
    await expect(page.getByTestId('profile-editor')).toHaveAttribute('data-country', 'KR');
    // Nothing to save: the list is unchanged.
    await expect(page.getByTestId('setting-search.keywordProfiles-save')).toBeDisabled();

    // The last karaoke keyword cannot be saved away: the server refuses an empty list.
    const remove = page.getByTestId('profile-karaoke-list').locator('li button');
    while ((await remove.count()) > 0) await remove.first().click();
    await page.getByTestId('setting-search.keywordProfiles-save').click();
    await expect(page.getByTestId('setting-search.keywordProfiles-issues')).toContainText('karaoke');
  });
});
