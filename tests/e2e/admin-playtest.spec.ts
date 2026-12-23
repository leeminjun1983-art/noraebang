import { expect, openAdmin, test } from '../support/e2e';

/**
 * Playback test in the dashboard (M03): a channel's most viewed videos are played one after
 * another in the player and the player's answer is noted. Runs on the sample catalog and the
 * test double of the YouTube player; real playback can only be checked on a real device.
 */
const SAMPLE_CHANNEL = 'UCfxplayertest';

test.describe('playback test in the dashboard [M03][M14]', () => {
  test('the list needs an admin session [F-M03-10]', async ({ request, server }) => {
    expect((await request.get(`${server.url}/api/admin/playtest/list?channel=${SAMPLE_CHANNEL}`)).status()).toBe(401);
  });

  test('plays each video for a moment and notes played / refused with the player code [F-M03-10] [F-M03-07]', async ({ page, adminSession }) => {
    test.setTimeout(120_000);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-review').click();
    await page.getByTestId('admin-sub-playtest').click();
    await page.getByTestId('playtest-source').fill(SAMPLE_CHANNEL);
    await page.getByTestId('playtest-count').selectOption('100');
    await page.getByTestId('playtest-load').click();
    await expect(page.getByTestId('playtest-sample')).toBeVisible();
    await expect(page.getByTestId('playtest-channel')).toHaveText('Player Test Lab [sample]');
    const rows = page.getByTestId('playtest-row');
    const total = await rows.count();
    expect(total).toBeGreaterThanOrEqual(10);
    // The live broadcast of the sample channel is not a song and is left out.
    await expect(page.locator('[data-testid="playtest-row"][data-video="fxlivenow01"]')).toHaveCount(0);

    await page.getByTestId('playtest-start').click();
    // The player is visible and at least 200 × 200 px while the test runs.
    const box = await page.getByTestId('playtest-player').boundingBox();
    expect(box && box.width >= 200 && box.height >= 200).toBeTruthy();

    // One video does not start by itself: the test waits for a tap instead of guessing.
    await expect(page.getByTestId('playtest-tap')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('playtest-player')).toHaveAttribute('data-video', 'BLOCKEDauto');
    await page.getByTestId('fake-youtube-player').click();
    await page.getByTestId('playtest-tap-play').click();

    await expect(page.getByTestId('playtest-summary')).toHaveAttribute('data-left', '0', { timeout: 90_000 });
    const verdict = (id: string) => page.locator(`[data-testid="playtest-row"][data-video="${id}"]`);
    await expect(verdict('ERR101embed')).toHaveAttribute('data-verdict', 'refused');
    await expect(verdict('ERR101embed')).toHaveAttribute('data-code', '101');
    await expect(verdict('ERR150embed')).toHaveAttribute('data-code', '150');
    await expect(verdict('ERR100notfd')).toHaveAttribute('data-code', '100');
    await expect(verdict('ERR005html5')).toHaveAttribute('data-verdict', 'refused');
    await expect(verdict('BLOCKEDauto')).toHaveAttribute('data-verdict', 'played');
    await expect(verdict('fxreaction1')).toHaveAttribute('data-verdict', 'played');
    await expect(page.getByTestId('playtest-summary')).toHaveAttribute('data-refused', '4');
    await expect(page.getByTestId('playtest-summary')).toHaveAttribute('data-played', String(total - 4));
    await expect(page.getByTestId('playtest-start')).toBeDisabled();

    // The results survive a reload of the page (kept on this device).
    await page.reload();
    await page.getByTestId('admin-nav-review').click();
    await page.getByTestId('admin-sub-playtest').click();
    await page.getByTestId('playtest-source').fill(SAMPLE_CHANNEL);
    await page.getByTestId('playtest-load').click();
    await expect(page.getByTestId('playtest-summary')).toHaveAttribute('data-refused', '4');

    await page.getByTestId('playtest-reset').click();
    await expect(page.getByTestId('playtest-summary')).toHaveAttribute('data-left', String(total));
  });

  test('a channel can be named by one of its videos; a wrong entry is explained [F-M03-10]', async ({ page, adminSession }) => {
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-review').click();
    await page.getByTestId('admin-sub-playtest').click();
    await page.getByTestId('playtest-source').fill('not a channel');
    await page.getByTestId('playtest-load').click();
    await expect(page.getByTestId('playtest-error')).toBeVisible();
    await page.getByTestId('playtest-source').fill('https://www.youtube.com/watch?v=fxreaction1');
    await page.getByTestId('playtest-count').selectOption('10');
    await page.getByTestId('playtest-load').click();
    await expect(page.getByTestId('playtest-channel')).toHaveText('Player Test Lab [sample]');
    // Ten were asked for; the live broadcast among them is left out.
    await expect(page.getByTestId('playtest-row')).toHaveCount(9);
  });
});
