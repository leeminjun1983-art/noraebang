import { expect, test } from '../support/e2e';

const PLAYS = { videoId: 'chartplay01', title: '푸른 언덕 - 가온별 (KY.90002)', channelId: 'UCcharttest01', channelTitle: '시험 노래방', durationSec: 200, kind: 'karaoke', trusted: false, songTitle: '푸른 언덕', artist: '가온별' };
const SONGS = Array.from({ length: 30 }, (_, index) => ({ rank: index + 1, title: index === 0 ? '푸른 언덕(드라마OST)' : index === 1 ? 'Neon Skyline' : `노래방에서 부르는 노래 ${index + 1}`, artist: index === 1 ? 'Aurora Lane' : '가온별', video: index === 0 ? PLAYS : null }));

for (const [name, viewport] of [['phone', { width: 390, height: 844 }], ['pc', { width: 1440, height: 900 }]] as const) {
  test(`the noraebang chart is on the start screen: a song plays from it, one without a video is searched for — ${name} [F-M02-21]`, async ({ page, pageErrors }) => {
    await page.setViewportSize(viewport);
    await page.route('**/api/search/home**', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), chart: { source: 'TJ', songs: SONGS } } });
    });
    await page.goto('/ko/');
    const chart = page.getByTestId(name === 'phone' ? 'home-chart' : 'chart');
    await expect(chart.getByRole('heading')).toHaveText('노래방 인기차트');
    await expect(chart.getByTestId('chart-note')).toContainText('TJ');
    await expect(chart.getByTestId('chart-song')).toHaveCount(name === 'phone' ? 10 : 20);
    // It takes the place of the music chart.
    await expect(page.getByTestId(name === 'phone' ? 'home-popular' : 'popular')).toHaveCount(0);

    if (name === 'phone') {
      await page.getByTestId('home-chart-more').click();
      await expect(page.getByTestId('chart').getByTestId('chart-song')).toHaveCount(20);
    }
    const full = page.getByTestId('chart');
    await full.getByTestId('chart-more').click();
    await expect(full.getByTestId('chart-song')).toHaveCount(30);
    await expect(full.getByTestId('chart-more')).toHaveCount(0);

    await full.getByTestId('chart-song').first().getByTestId('chart-play').click();
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await full.getByTestId('chart-song').nth(1).getByTestId('chart-find').click();
    await expect(page.getByTestId('search-results')).toBeVisible();
    await expect(page.getByTestId('search-result').first()).toContainText('Neon Skyline');
    expect(pageErrors).toEqual([]);
  });
}

for (const [name, viewport] of [['phone', { width: 390, height: 844 }], ['pc', { width: 1440, height: 900 }]] as const) {
  test(`popular music of the country is there on a day without searches left — ${name} [F-M02-23]`, async ({ page, admin, pageErrors }) => {
    await page.setViewportSize(viewport);
    await admin.setSetting('search.rules', { dailyUnitBudget: 50 });
    const home = page.waitForResponse((response) => response.url().includes('/api/search/home'));
    await page.goto('/ja/');
    expect(((await (await home).json()) as { search: { state: string } }).search.state).toBe('quota_exceeded');
    await expect(page.getByTestId(name === 'phone' ? 'home-popular-song' : 'popular-song').first()).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ja-${name}.png` });
    expect(pageErrors).toEqual([]);
  });
}
