import { expect, openAdmin, test } from '../support/e2e';

/**
 * Review engine in the dashboard: channels per country, numbers with the country's flag, the
 * queue played on this device. Runs on the sample catalog and the test double of the YouTube
 * player; whether a real video plays in a real country can only be seen on a real device.
 */
const SAMPLE_CHANNEL = 'UCfxplayertest';

test.describe('review engine in the dashboard [F-M14-12]', () => {
  test('register a channel for a country, see the numbers with its flag, review the queue on this device [F-M14-12] [F-M03-10] [F-M14-13]', async ({ page, admin, adminSession }) => {
    test.setTimeout(150_000);
    try {
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-review').click();
      await expect(page.getByTestId('review-empty')).toBeVisible();

      // Register: the country is shown with its flag and name before anything is saved.
      await page.getByTestId('review-channel-source').fill(SAMPLE_CHANNEL);
      await page.getByTestId('review-channel-country').fill('kr');
      await expect(page.getByTestId('review-channel-country-name')).toContainText('🇰🇷');
      await page.getByTestId('review-channel-add').click();
      await expect(page.getByTestId('review-message')).toContainText('Player Test Lab [sample]');

      // One country card: flag + name, and what YouTube itself says is applied at once
      // (not embeddable, blocked in Korea, only in Japan, live broadcast → refused without playing).
      const card = page.getByTestId('review-country');
      await expect(card).toHaveCount(1);
      await expect(card.getByTestId('country-label')).toHaveAttribute('data-country', 'KR');
      await expect(card.getByTestId('country-label')).toContainText('🇰🇷');
      await expect(card.getByTestId('country-label')).toContainText(/South Korea|대한민국/);
      await expect(card.getByTestId('review-verified')).toHaveText('0');
      await expect(card.getByTestId('review-unverified')).toHaveText('8');
      await expect(card.getByTestId('review-refused')).toHaveText('4');
      await expect(card.getByTestId('review-rate')).toContainText('0%');
      await expect(page.getByTestId('review-today-text')).toHaveAttribute('data-unverified', '8');

      // The queue lists the unverified videos of that country and plays them on this device.
      await expect(page.getByTestId('review-queue-country')).toHaveValue('KR');
      await expect(page.getByTestId('review-queue-total')).toHaveAttribute('data-total', '8');
      await expect(page.getByTestId('review-queue-item')).toHaveCount(8);
      await page.getByTestId('review-queue-start').click();
      const box = await page.getByTestId('review-queue-player').boundingBox();
      expect(box && box.width >= 200 && box.height >= 200).toBeTruthy();
      // The run waits while less than half of the player is on screen, and goes on when it is back.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect(page.getByTestId('review-queue-held')).toBeVisible();
      await page.getByTestId('review-queue-player').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('review-queue-held')).toHaveCount(0);
      await expect(page.getByTestId('review-queue-tap')).toBeVisible({ timeout: 60_000 });
      await page.getByTestId('fake-youtube-player').click();
      // The next batch is asked for once this one is through: held back here, so the pause between batches can be seen.
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route('**/api/admin/review/queue**', async (route) => {
        await held;
        await route.continue();
      });
      await page.getByTestId('review-queue-tap-play').click();
      // Between two batches the run is still on: "Stop" stays (no "Start" that cannot be pressed), and stopping
      // there means the next batch is not started.
      await expect(page.getByTestId('review-queue-player')).toBeHidden({ timeout: 90_000 });
      await expect(page.getByTestId('review-queue-stop')).toBeVisible();
      await expect(page.getByTestId('review-queue-running')).toBeVisible();
      await expect(page.getByTestId('review-queue-start')).toHaveCount(0);
      await page.getByTestId('review-queue-stop').click();
      release();
      await page.unroute('**/api/admin/review/queue**');
      await expect(page.getByTestId('review-queue-start')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('review-queue-player')).toBeHidden();

      // Played → verified, refused by the player → refused; the numbers follow.
      await expect(card.getByTestId('review-verified')).toHaveText('4');
      await expect(card.getByTestId('review-unverified')).toHaveText('0');
      await expect(card.getByTestId('review-refused')).toHaveText('8');
      await expect(card.getByTestId('review-rate')).toContainText('33%');
      // The day's maximum and what is used of it are shown; the pace is the operator's setting.
      await expect(page.getByTestId('review-queue-pace')).toHaveAttribute('data-done', '8');
      await expect(page.getByTestId('review-queue-pace')).toHaveAttribute('data-max', '5000');
      await expect(page.getByTestId('review-pace-daily')).toHaveValue('5000');
      await expect(page.getByTestId('review-pace-gap')).toHaveValue('2');
      await expect(page.getByTestId('review-channel-backlog')).toHaveCount(0);
      await page.getByTestId('review-queue-reload').click();
      await expect(page.getByTestId('review-queue-empty')).toBeVisible();
      await expect(page.locator('[data-testid="review-channel"]').getByText(/Warning: many refused|주의/)).toBeVisible();

      // The first page of the dashboard says what is waiting today.
      await page.getByTestId('admin-nav-overview').click();
      await expect(page.getByTestId('review-today-text')).toHaveAttribute('data-unverified', '0');

      // The search lists a verified video as playable and a refused one as refused.
      const found = await page.request.get('/api/search?q=player%20test&country=KR');
      const results = ((await found.json()) as { results: Array<{ videoId: string; playback?: string }> }).results;
      expect(results.find((video) => video.videoId === 'fxreaction1' || video.videoId === 'fxnolength1')?.playback ?? 'ok').toBe('ok');
      expect(results.find((video) => video.videoId === 'ERR150embed')?.playback).toBe('blocked');

      // Removing the channel empties the dashboard.
      await page.getByTestId('admin-nav-review').click();
      await page.getByTestId('review-channel-remove').click();
      await page.getByTestId('review-channel-remove-yes').click();
      await expect(page.getByTestId('review-empty')).toBeVisible();
    } finally {
      // Other tests of this worker use the same sample videos: leave nothing behind.
      await admin.delete(`/review/channels/${SAMPLE_CHANNEL}`).catch(() => undefined);
      await admin.post('/playback/clear', {}).catch(() => undefined);
    }
  });

  test('a wrong entry is explained and nothing is registered [F-M14-12]', async ({ page, adminSession }) => {
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-review').click();
    await page.getByTestId('review-channel-source').fill('UCdoesnotexist');
    await page.getByTestId('review-channel-country').fill('JP');
    await page.getByTestId('review-channel-add').click();
    await expect(page.getByTestId('review-error')).toBeVisible();
    await expect(page.getByTestId('review-empty')).toBeVisible();
    await page.getByTestId('review-channel-country').fill('x');
    await page.getByTestId('review-channel-source').fill('UCfxplayertest');
    await expect(page.getByTestId('review-channel-add')).toBeDisabled();
  });

  test('loading, failing and empty are told apart: the overview and the queue never say "nothing to review" when they could not tell [F-M14-12]', async ({ page, admin, adminSession }) => {
    test.setTimeout(90_000);
    try {
      // The overview with no channel yet: it says what to do and leads to the review engine.
      await page.route('**/api/admin/review', (route) => route.abort('connectionrefused'));
      await openAdmin(page, adminSession);
      await expect(page.getByTestId('overview-review-error')).toContainText('Could not load the review state');
      await page.unroute('**/api/admin/review');
      await page.getByTestId('overview-review-retry').click();
      await expect(page.getByTestId('overview-review-none')).toBeVisible();
      await page.getByTestId('overview-review-go').click();
      await expect(page.getByTestId('review-empty')).toBeVisible();
      // Next to the button that spends it, the quota it costs and what is used today.
      await expect(page.getByTestId('review-run-cost')).toContainText('about 3 units per channel');
      await expect(page.getByTestId('review-quota')).toHaveAttribute('data-budget', /^\d+$/);

      // With a channel: a queue that cannot be loaded says so and offers to try again — not "no unverified videos".
      await page.getByTestId('review-channel-source').fill(SAMPLE_CHANNEL);
      await page.getByTestId('review-channel-country').fill('KR');
      await page.route('**/api/admin/review/queue**', (route) => route.abort('connectionrefused'));
      await page.getByTestId('review-channel-add').click();
      await expect(page.getByTestId('review-queue-error')).toContainText('Could not load the unverified videos');
      await expect(page.getByTestId('review-queue-total')).toHaveAttribute('data-status', 'error');
      await expect(page.getByTestId('review-queue-empty')).toHaveCount(0);
      await expect(page.getByTestId('review-queue-start')).toBeDisabled();
      await page.unroute('**/api/admin/review/queue**');
      await page.getByTestId('review-queue-retry').click();
      await expect(page.getByTestId('review-queue-total')).toHaveAttribute('data-status', 'ready');
      await expect(page.getByTestId('review-queue-total')).toHaveAttribute('data-total', '8');
      await expect(page.getByTestId('review-queue-error')).toHaveCount(0);
      await expect(page.getByTestId('review-queue-start')).toBeEnabled();
    } finally {
      await admin.delete(`/review/channels/${SAMPLE_CHANNEL}`).catch(() => undefined);
      await admin.post('/playback/clear', {}).catch(() => undefined);
    }
  });

  test('left on its own, a run fetches the next part of the channels, waits at the day\'s maximum, and says when everything is through [F-M14-13]', async ({ page, admin, adminSession }) => {
    test.setTimeout(120_000);
    const empty = { country: 'KR', total: 0, videos: [] };
    try {
      await admin.post('/review/channels', { channel: SAMPLE_CHANNEL, country: 'KR' });
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-review').click();
      await expect(page.getByTestId('review-queue-total')).toHaveAttribute('data-total', '8');

      // Nothing left to review: "Start" asks for the next part of the channels, and the run goes on with it.
      await page.route('**/api/admin/review/queue**', (route) => route.fulfill({ json: empty }));
      await page.getByTestId('review-queue-reload').click();
      await expect(page.getByTestId('review-queue-total')).toHaveAttribute('data-total', '0');
      const asked: unknown[] = [];
      await page.route('**/api/admin/review/next-chunk', async (route) => {
        asked.push(route.request().postDataJSON());
        await page.unroute('**/api/admin/review/queue**');
        await route.fulfill({ json: { ok: true, added: 8, state: 'added' } });
      });
      await page.getByTestId('review-queue-start').click();
      await expect(page.getByTestId('review-queue-player')).toBeVisible({ timeout: 30_000 });
      expect(asked).toEqual([{ country: 'KR', skipped: 0 }]);
      await page.getByTestId('review-queue-stop').click();
      await expect(page.getByTestId('review-queue-start')).toBeVisible();
      await page.unroute('**/api/admin/review/next-chunk');

      // The channels have nothing more yet: the run waits (with "Stop" on screen) and says when it looks again.
      await page.route('**/api/admin/review/queue**', (route) => route.fulfill({ json: empty }));
      await page.route('**/api/admin/review/next-chunk', (route) => route.fulfill({ json: { ok: true, added: 0, state: 'waiting' } }));
      await page.getByTestId('review-queue-reload').click();
      await page.getByTestId('review-queue-start').click();
      await expect(page.getByTestId('review-queue-waiting')).toHaveAttribute('data-reason', 'next');
      await expect(page.getByTestId('review-queue-stop')).toBeVisible();
      await page.getByTestId('review-queue-stop').click();
      await expect(page.getByTestId('review-queue-waiting')).toHaveCount(0);
      await expect(page.getByTestId('review-queue-start')).toBeVisible();

      // Every channel is read to its end and reviewed: said so, and there is nothing to start.
      await page.route('**/api/admin/review/next-chunk', (route) => route.fulfill({ json: { ok: true, added: 0, state: 'end' } }));
      await page.getByTestId('review-queue-start').click();
      await expect(page.getByTestId('review-queue-finished')).toBeVisible();
      await expect(page.getByTestId('review-queue-start')).toBeDisabled();
      await page.unroute('**/api/admin/review/next-chunk');
      await page.unroute('**/api/admin/review/queue**');

      // The day's maximum is reached: "Start" waits until a place opens, and says when.
      const resumeAt = Date.now() + 3 * 3_600_000;
      await page.route('**/api/admin/review', async (route) => {
        const body = (await (await route.fetch()).json()) as { pace: Record<string, unknown> };
        await route.fulfill({ json: { ...body, pace: { ...body.pace, doneToday: 5000, remaining: 0, resumeAt } } });
      });
      await page.reload();
      await expect(page.getByTestId('review-queue-cap')).toBeVisible();
      await expect(page.getByTestId('review-queue-start')).toBeEnabled();
      await page.getByTestId('review-queue-start').click();
      await expect(page.getByTestId('review-queue-waiting')).toHaveAttribute('data-reason', 'cap');
      await expect(page.getByTestId('review-queue-player')).toBeHidden();
      await page.getByTestId('review-queue-stop').click();
      await expect(page.getByTestId('review-queue-waiting')).toHaveCount(0);
    } finally {
      await admin.delete(`/review/channels/${SAMPLE_CHANNEL}`).catch(() => undefined);
      await admin.post('/playback/clear', {}).catch(() => undefined);
    }
  });

  test('the next batch is asked for only once every result of this one is stored, so no video is played twice [F-M14-13]', async ({ page, admin, adminSession }) => {
    test.setTimeout(150_000);
    try {
      await admin.post('/review/channels', { channel: SAMPLE_CHANNEL, country: 'KR' });
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-review').click();
      await expect(page.getByTestId('review-queue-total')).toHaveAttribute('data-total', '8');

      // Storing is slow (as while the server syncs channels): each result takes a while to be answered.
      const sent: string[] = [];
      const stored: number[] = [];
      await page.route('**/api/admin/review/results', async (route) => {
        const body = route.request().postDataJSON() as { results: Array<{ videoId: string }> };
        sent.push(...body.results.map((entry) => entry.videoId));
        await new Promise((resolve) => setTimeout(resolve, 2_500));
        await route.continue();
        stored.push(Date.now());
      });
      const asked: number[] = [];
      await page.route('**/api/admin/review/queue**', async (route) => {
        asked.push(Date.now());
        await route.continue();
      });

      await page.getByTestId('review-queue-start').click();
      await expect(page.getByTestId('review-queue-tap')).toBeVisible({ timeout: 60_000 });
      await page.getByTestId('fake-youtube-player').click();
      await page.getByTestId('review-queue-tap-play').click();
      await expect.poll(() => asked.length, { timeout: 90_000 }).toBeGreaterThan(0);
      await expect(page.getByTestId('review-queue-player')).toBeHidden();
      await page.getByTestId('review-queue-stop').click();
      await expect(page.getByTestId('review-queue-start')).toBeVisible({ timeout: 30_000 });

      // Every video was sent once, and the next list was read only after the last answer.
      expect(sent).toHaveLength(8);
      expect(new Set(sent).size).toBe(8);
      expect(stored).toHaveLength(8);
      expect(asked[0]!).toBeGreaterThanOrEqual(Math.max(...stored));
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await admin.delete(`/review/channels/${SAMPLE_CHANNEL}`).catch(() => undefined);
      await admin.post('/playback/clear', {}).catch(() => undefined);
    }
  });

  test('the fields of the review engine and the playback test show where the keyboard is [F-M14-12]', async ({ page, adminSession }) => {
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-review').click();
    for (const id of ['review-channel-source', 'review-channel-country']) {
      await page.getByTestId(id).focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(page.getByTestId(id)).toBeFocused();
      expect(await page.getByTestId(id).evaluate((el) => getComputedStyle(el).outlineStyle), id).toBe('solid');
    }
  });
});
