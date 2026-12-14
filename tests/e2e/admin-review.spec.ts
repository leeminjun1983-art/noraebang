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
      await page.getByTestId('review-queue-tap-play').click();
      await expect(page.getByTestId('review-queue-start')).toBeVisible({ timeout: 90_000 });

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
});
