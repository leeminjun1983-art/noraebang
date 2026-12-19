import type { Page } from '@playwright/test';
import { expect, horizontalOverflow, openAdmin, test } from '../support/e2e';
import { presetFakeYouTube } from '../support/fake-youtube';
import { card, expectPlaying, search } from '../support/stage';

/**
 * M15 — promotion spaces (work order §18). They are blocks of their own in the search and queue
 * panels: labelled, never over the video, the lyrics or a control, and the service works the
 * same without any ad provider. No external provider is part of the build (X-M15-01).
 */

const GRACE = { karaoke: 'Traditional - Amazing Grace (Karaoke Version)', lyrics: 'Traditional - Amazing Grace (Lyrics)' };

const PROMO = { id: 'spring', enabled: true, title: 'Spring song list', body: 'New songs every week.', linkUrl: 'https://example.com/spring', linkLabel: 'See the list', slots: ['home', 'search', 'queue'], locale: '' };
const adsWith = (change: Record<string, unknown> = {}) => ({ slots: { search: true, queue: true, home: true }, builtin: true, promotions: [], provider: { id: '', clientId: '' }, rotateSec: 30, ...change });

/** Where a slot is and what it touches — measured in the page. */
async function inspectSlot(page: Page, slot: string) {
  return page.evaluate((name) => {
    const element = document.querySelector<HTMLElement>(`[data-ad-slot="${name}"]`);
    if (!element) return null;
    element.scrollIntoView({ block: 'center' });
    const rect = element.getBoundingClientRect();
    const hits = (other: Element) => {
      const box = other.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return false;
      return rect.left < box.right - 0.5 && box.left < rect.right - 0.5 && rect.top < box.bottom - 0.5 && box.top < rect.bottom - 0.5;
    };
    // In the page flow the songs, their buttons and the fields never share space with a promotion.
    const flowSelectors = ['[data-testid="search-result"]', '[data-testid="popular-song"]', '[data-testid="queue-item"]', '[data-testid="queue-current"]', '[data-testid="search-input"]', '[data-testid="add-by-link"]', '[data-testid="lyrics-panel"]'];
    const touching: string[] = [];
    for (const selector of flowSelectors) {
      for (const other of document.querySelectorAll(selector)) if (hits(other)) touching.push(selector);
    }
    // The video, the playback controls and the navigation may be pinned while the page scrolls under
    // them. Wherever the promotion is scrolled to, they stay on top: no point of them shows the promotion.
    const pinnedSelectors = ['[data-testid="player-frame"]', '[data-testid="now-playing"]', '[data-testid="bottom-nav"]'];
    const covering: string[] = [];
    for (const block of ['start', 'center', 'end'] as const) {
      element.scrollIntoView({ block });
      for (const selector of pinnedSelectors) {
        for (const other of document.querySelectorAll(selector)) {
          const box = other.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) continue;
          for (const fx of [0.1, 0.5, 0.9]) {
            for (const fy of [0.1, 0.5, 0.9]) {
              const top = document.elementFromPoint(box.left + box.width * fx, box.top + box.height * fy);
              if (top && element.contains(top)) covering.push(`${selector}@${block}`);
            }
          }
        }
      }
    }
    element.scrollIntoView({ block: 'center' });
    // In the page flow: neither the slot nor anything around it up to its panel is taken out of the flow.
    const positions: string[] = [];
    for (let node: HTMLElement | null = element; node && !node.matches('[data-testid="search-panel"], [data-testid="queue-panel"]'); node = node.parentElement) positions.push(getComputedStyle(node).position);
    return {
      width: rect.width,
      height: rect.height,
      left: rect.left,
      right: rect.right,
      vw: window.innerWidth,
      touching,
      covering,
      positions: [...new Set(positions)],
      insidePlayer: !!element.closest('[data-testid="player-panel"], [data-testid="player-frame"], [data-testid="lyrics-panel"], [data-testid="now-playing"]'),
      label: element.querySelector('[data-testid="ad-label"]')?.textContent?.trim() ?? '',
    };
  }, slot);
}

test.describe('Promotion spaces [M15]', () => {
  test('promotions sit in their own labelled space and never touch the video, the lyrics, the songs or a control — phone, tablet and wide screen [F-M15-02]', async ({ page, pageErrors }) => {
    await presetFakeYouTube(page, { defaultDuration: 120 });
    for (const viewport of [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      { width: 844, height: 390 },
      { width: 820, height: 1180 },
      { width: 1440, height: 900 },
    ]) {
      const label = `${viewport.width}×${viewport.height}`;
      const phone = viewport.width < 768;
      await page.setViewportSize(viewport);
      await page.goto('/en/');
      await page.evaluate(() => localStorage.clear());
      await page.reload();

      // Start screen: the space below the suggestions.
      await expect(page.getByTestId('ad-slot-home'), label).toBeVisible();
      const home = await inspectSlot(page, 'home');
      expect(home?.touching, `${label} home`).toEqual([]);
      expect(home?.covering, `${label} home`).toEqual([]);
      expect(home?.label, `${label} home`).toBe('Promotion');

      // With a song playing and another one waiting.
      await search(page, 'amazing grace');
      await card(page, GRACE.karaoke).getByTestId('play-now').click();
      await expectPlaying(page, GRACE.karaoke);
      await card(page, GRACE.lyrics).getByTestId('reserve').click();
      await expect(page.getByTestId('queue-count')).toHaveAttribute('data-count', '1');
      await expect(page.getByTestId('ad-slot-home')).toHaveCount(0);

      for (const slot of ['search', 'queue']) {
        // The results are already on screen; the Home tab again would go back to the home view.
        if (phone && slot === 'queue') await page.getByTestId('nav-queue').click();
        await expect(page.getByTestId(`ad-slot-${slot}`), `${label} ${slot}`).toBeVisible();
        const found = await inspectSlot(page, slot);
        if (!found) throw new Error(`${label}: no ${slot} slot`);
        expect(found.touching, `${label} ${slot} touches`).toEqual([]);
        expect(found.positions, `${label} ${slot} is in the page flow`).toEqual(['static']);
        expect(found.covering, `${label} ${slot} covers`).toEqual([]);
        expect(found.insidePlayer, `${label} ${slot}`).toBe(false);
        expect(found.left, `${label} ${slot}`).toBeGreaterThanOrEqual(0);
        expect(found.right, `${label} ${slot}`).toBeLessThanOrEqual(found.vw);
        expect(found.label, `${label} ${slot}`).toBe('Promotion');
      }
      // Nothing of a promotion is inside the player, and the page does not scroll sideways.
      await expect(page.locator('[data-testid="player-panel"] [data-ad-slot]')).toHaveCount(0);
      expect(await horizontalOverflow(page), label).toBeLessThanOrEqual(0);
    }
    expect(pageErrors).toEqual([]);
  });

  test('the big TV screen shows no promotions at all [F-M15-02]', async ({ page }) => {
    await presetFakeYouTube(page, {});
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/en/tv/');
    await expect(page.getByTestId('tv-start')).toBeVisible();
    await expect(page.locator('[data-ad-slot]')).toHaveCount(0);
  });

  test('without an ad provider — and with one that is named but not part of the build — everything works and nothing is loaded from elsewhere [F-M15-03][F-M15-04]', async ({ page, admin, server, pageErrors }) => {
    await presetFakeYouTube(page, { defaultDuration: 120 });
    const foreign: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.origin !== new URL(server.url).origin && url.protocol.startsWith('http') && !/(^|\.)(youtube\.com|ytimg\.com|youtube-nocookie\.com)$/.test(url.hostname)) foreign.push(request.url());
    });
    const sing = async () => {
      await page.goto('/en/');
      await search(page, 'amazing grace');
      await card(page, GRACE.karaoke).getByTestId('play-now').click();
      await expectPlaying(page, GRACE.karaoke);
      await card(page, GRACE.lyrics).getByTestId('reserve').click();
      await expect(page.getByTestId('queue-count')).toHaveAttribute('data-count', '1');
      await page.getByTestId('player-next').click();
      await expectPlaying(page, GRACE.lyrics);
    };

    // 1. As delivered: no provider. House promotions only.
    await sing();
    await expect(page.getByTestId('ad-slot-search')).toHaveAttribute('data-ad-kind', 'builtin');
    await expect(page.getByTestId('ad-provider-box')).toHaveCount(0);

    // 2. The operator names a provider this build does not contain: still nothing of it is loaded.
    await admin.setSetting('ads.config', adsWith({ provider: { id: 'some-network', clientId: 'pub-0000' } }));
    await sing();
    await expect(page.getByTestId('ad-slot-search')).toHaveAttribute('data-ad-kind', 'builtin');
    await expect(page.getByTestId('ad-provider-box')).toHaveCount(0);

    // 3. Nothing to show at all (no built-in notes, no promotions): the spaces take no room.
    await admin.setSetting('ads.config', adsWith({ builtin: false }));
    await sing();
    await expect(page.locator('[data-ad-slot]')).toHaveCount(0);

    // 4. Ad slots switched off as a feature, with promotions written: none is shown.
    await admin.setSetting('ads.config', adsWith({ promotions: [PROMO] }));
    await admin.setSetting('features', { ads: false });
    await sing();
    await expect(page.locator('[data-ad-slot]')).toHaveCount(0);

    expect(foreign).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("the operator's promotion appears where it was placed, in its language only, with a safe link [F-M15-01]", async ({ page, admin }) => {
    await presetFakeYouTube(page, {});
    await admin.setSetting('ads.config', adsWith({ builtin: false, slots: { search: true, queue: false, home: true }, promotions: [{ ...PROMO, locale: 'en' }] }));
    await page.goto('/en/');
    const home = page.getByTestId('ad-slot-home');
    await expect(home).toHaveAttribute('data-ad-id', 'spring');
    await expect(home.getByTestId('ad-title')).toHaveText('Spring song list');
    await expect(home.getByTestId('ad-body')).toHaveText('New songs every week.');
    const link = home.getByTestId('ad-link');
    await expect(link).toHaveAttribute('href', 'https://example.com/spring');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    await expect(link).toHaveAttribute('rel', /sponsored/);
    // The queue space is switched off.
    await expect(page.getByTestId('ad-slot-queue')).toHaveCount(0);
    await search(page, 'amazing grace');
    await expect(page.getByTestId('ad-slot-search')).toHaveAttribute('data-ad-id', 'spring');
    // Written in English: not shown to Korean users.
    await page.goto('/ko/');
    await expect(page.getByTestId('search-panel')).toBeVisible();
    await expect(page.locator('[data-ad-slot]')).toHaveCount(0);
  });

  test('the promotions of a space take turns every "rotateSec" seconds, the first one from the start [F-M15-01]', async ({ page, admin, pageErrors }) => {
    await presetFakeYouTube(page, {});
    const SUMMER = { ...PROMO, id: 'summer', title: 'Summer song list' };
    await admin.setSetting('ads.config', adsWith({ builtin: false, rotateSec: 10, slots: { search: false, queue: false, home: true }, promotions: [PROMO, SUMMER] }));
    await page.clock.install();
    await page.goto('/en/');
    const home = page.getByTestId('ad-slot-home');
    await expect(home).toHaveAttribute('data-ad-id', 'spring');
    await page.clock.runFor(9000);
    await expect(home).toHaveAttribute('data-ad-id', 'spring');
    await page.clock.runFor(2000);
    await expect(home).toHaveAttribute('data-ad-id', 'summer');
    await page.clock.runFor(10_000);
    await expect(home).toHaveAttribute('data-ad-id', 'spring');
    expect(pageErrors).toEqual([]);
  });

  test('the dashboard: add a promotion, a bad link is refused, the site shows it, and the change is in the history [F-M15-01][F-M14-04]', async ({ page, admin, adminSession }) => {
    void admin; // settings are reset afterwards
    await presetFakeYouTube(page, {});
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-ads').click();
    await expect(page.getByTestId('admin-section-ads')).toBeVisible();
    // Honest state of the external provider.
    await expect(page.getByTestId('ads-provider-status')).toContainText('Not connected');
    await expect(page.getByTestId('ads-provider-registry')).toContainText('None');
    await expect(page.getByTestId('ads-promotions-empty')).toBeVisible();

    await page.getByTestId('ads-promotion-add').click();
    await page.getByTestId('ads-promotion-0-title').fill('Weekend party list');
    await page.getByTestId('ads-promotion-0-body').fill('Songs everybody knows.');
    await page.getByTestId('ads-promotion-0-link').fill('javascript:alert(1)');
    await expect(page.getByTestId('ads-promotion-0-link-bad')).toBeVisible();
    await page.getByTestId('setting-ads.config-save').click();
    await expect(page.getByTestId('setting-ads.config-issues')).toBeVisible();
    await expect(page.getByTestId('setting-ads.config-saved')).toHaveCount(0);

    await page.getByTestId('ads-promotion-0-link').fill('/en/tv/');
    await page.getByTestId('ads-promotion-0-link-label').fill('Open the TV');
    await expect(page.getByTestId('ads-promotion-0-link-bad')).toHaveCount(0);
    await page.getByTestId('ads-slot-queue').click();
    await page.getByTestId('setting-ads.config-save').click();
    await expect(page.getByTestId('setting-ads.config-saved')).toBeVisible();

    await page.getByTestId('admin-nav-audit').click();
    await expect(page.locator('[data-testid="audit-entry"][data-target="ads.config"]').first()).toBeVisible();

    await page.goto('/en/');
    const home = page.getByTestId('ad-slot-home');
    await expect(home.getByTestId('ad-title')).toHaveText('Weekend party list');
    const link = home.getByTestId('ad-link');
    await expect(link).toHaveText('Open the TV');
    await expect(link).toHaveAttribute('href', '/en/tv/');
    await expect(link).not.toHaveAttribute('target', '_blank');
    await expect(page.getByTestId('ad-slot-queue')).toHaveCount(0);
  });
});
