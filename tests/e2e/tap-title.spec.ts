import type { Page } from '@playwright/test';
import { expect, horizontalOverflow, test } from '../support/e2e';

/** Looking through a list reserves nothing and selects no word for Chrome on Android to look up; "+" reserves (D-249). */
const video = (n: number, title: string) => ({ videoId: `charttap00${n}`, title: `${title} - 가온별 (KY.9000${n})`, channelId: 'UCcharttest01', channelTitle: '시험 노래방', durationSec: 200, kind: 'karaoke', trusted: false, songTitle: title, artist: '가온별' });
const SONGS = [
  { rank: 1, title: '푸른 언덕(드라마OST)', artist: '가온별', video: video(1, '푸른 언덕') },
  { rank: 2, title: '응급실(쾌걸춘향OST)', artist: '가온별', video: video(2, '응급실') },
  { rank: 3, title: 'Neon Skyline', artist: 'Aurora Lane', video: null },
];

async function openChart(page: Page): Promise<void> {
  await page.route('**/api/search/home**', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), chart: { source: 'TJ', songs: SONGS } } });
  });
  await page.goto('/ko/');
}

const selected = (page: Page) => page.evaluate(() => getSelection()?.toString().trim() ?? '');

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('a tap on a title or row selects and reserves nothing; the + button reserves; what people copy can be selected [F-M02-28]', async ({ page, pageErrors }) => {
    await openChart(page);
    const chart = page.getByTestId('home-chart');
    const words = [chart.getByText(SONGS[1]!.title), chart.getByText('가온별').nth(1), chart.getByText('Neon Skyline'), chart.getByRole('heading'), chart.getByTestId('chart-note')];
    for (const word of words) {
      await word.tap();
      await word.dblclick();
      expect(await selected(page)).toBe('');
    }
    // Still on home, with nothing playing and nothing waiting.
    await expect(page.getByTestId('stage')).toHaveAttribute('data-tab', 'home');
    await expect(page.getByTestId('home-greeting')).toBeVisible();

    await chart.getByTestId('chart-song').nth(0).getByTestId('chart-reserve').tap();
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await chart.getByTestId('chart-song').nth(1).getByTestId('chart-reserve').tap();
    await expect(page.getByText(/예약했습니다: 응급실/)).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tap-phone.png` });
    expect(await horizontalOverflow(page)).toBe(0);
    await page.getByTestId('nav-queue').tap();
    await expect(page.getByTestId('queue-item')).toHaveCount(1);
    await expect(page.getByTestId('queue-item')).toHaveAttribute('data-video-id', 'charttap002');

    // The same in the search results, whose field keeps its text selectable.
    await page.getByTestId('nav-search').tap();
    const input = page.getByTestId('search-input');
    await expect(input).toHaveCSS('user-select', 'text');
    await input.fill('neon skyline');
    await input.press('Enter');
    const title = page.getByTestId('search-result').first().getByTestId('song-title');
    await title.dblclick();
    expect(await selected(page)).toBe('');
    await page.getByTestId('nav-queue').tap();
    await expect(page.getByTestId('queue-item')).toHaveCount(1);
    expect(pageErrors).toEqual([]);
  });
});

test('on a PC a click on a title reserves nothing, the + button does, and words can still be selected [F-M02-28]', async ({ page, pageErrors }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openChart(page);
  const chart = page.getByTestId('chart');
  await chart.getByText(SONGS[1]!.title).dblclick();
  expect(await selected(page)).not.toBe('');
  await expect(page.getByTestId('player-status')).toHaveCount(0);
  await chart.getByTestId('chart-song').nth(0).getByTestId('chart-reserve').click();
  await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
  await chart.getByTestId('chart-song').nth(1).getByTestId('chart-reserve').click();
  await expect(page.getByTestId('queue-item')).toHaveCount(1);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tap-pc.png` });
  expect(pageErrors).toEqual([]);
});
