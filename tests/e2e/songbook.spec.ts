import type { Page } from '@playwright/test';
import { expect, searchBox, test } from '../support/e2e';

const SCREENS = [['phone', { width: 390, height: 844 }], ['pc', { width: 1440, height: 900 }]] as const;
const songs = Array.from({ length: 41 }, (_, i) => ({ title: ['거짓말', '길', '촛불 하나', '어머님께', '하늘색 풍선', '보통날', '0%', '니가 있어야 할 곳'][i] ?? `지오디 노래 ${i + 1}`, artist: i % 3 === 1 ? 'god(지오디)' : 'god', ...(i % 4 === 3 ? {} : { ky: 5990 + i }) }));
const members = [{ title: '나의 약점', artist: '손호영' }, { title: '그대라는 날개', artist: '김태우' }];
const GOD = { query: 'god', singer: { name: '지오디', count: 43, own: 41, songs: [...songs, ...members] }, singers: [{ name: 'Godsmack', count: 6 }], songs: [{ title: 'God is a woman', artist: 'Ariana Grande' }, { title: "God's Plan", artist: 'Drake' }], songCount: 2, exact: false };
const found = (videoId: string, channelTitle: string) => ({ videoId, title: `거짓말 - god / ${channelTitle}`, channelId: 'UCbooktest01', channelTitle, durationSec: 262, kind: 'karaoke', trusted: false, songTitle: '거짓말', artist: 'god' });

async function withBook(page: Page) {
  const searches: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/search') searches.push(url.searchParams.get('q') ?? '');
  });
  await page.route('**/api/search/book?**', (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    return route.fulfill({ json: { book: q === 'god' ? GOD : null, madeAt: null } });
  });
  await page.route('**/api/search/book/song?**', (route) => {
    const title = new URL(route.request().url()).searchParams.get('title');
    return route.fulfill({ json: { videos: title === '거짓말' ? [found('booksong001', 'JWPlay 노래방'), found('booksong002', '금영 노래방')] : [] } });
  });
  return searches;
}

for (const [name, viewport] of SCREENS) {
  test(`a singer lists their songs, a song its videos, and only + reserves — ${name} [F-M02-29]`, async ({ page, pageErrors }) => {
    await page.setViewportSize(viewport);
    const searches = await withBook(page);
    await page.goto('/ko/');
    await (await searchBox(page)).fill('god');
    await page.getByTestId('search-submit').click();
    const book = page.getByTestId('book');
    await expect(book.getByTestId('book-singer')).toHaveText('지오디 노래 41곡');
    // A member's own songs have a heading of their own, below the group's.
    await expect(book.getByTestId('book-members')).toHaveText('멤버 솔로·함께 부른 곡 2곡');
    await expect(book.getByTestId('book-songs').nth(1)).toContainText('손호영');
    await expect(book.getByTestId('book-songs').first()).not.toContainText('손호영');
    await expect(book.getByTestId('book-song')).toHaveCount(32);
    await expect(book.getByTestId('book-song').first()).toContainText('거짓말');
    await expect(book.getByTestId('book-number').first()).toHaveText('금영 5990');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/1-singer-${name}.png` });
    if (process.env.SHOTS) {
      await book.getByTestId('book-members').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.SHOTS}/1b-members-${name}.png` });
    }
    await book.getByTestId('book-more').click();
    await expect(book.getByTestId('book-song')).toHaveCount(43);

    await book.getByTestId('book-sides').getByRole('radio', { name: '노래 2' }).click();
    await expect(book.getByTestId('book-song')).toHaveCount(2);
    await expect(book.getByTestId('book-song').first()).toContainText('Ariana Grande');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/2-songs-${name}.png` });
    await book.getByTestId('book-sides').getByRole('radio', { name: '가수 43' }).click();

    // Looking at a song plays and reserves nothing.
    await book.getByTestId('book-open').first().click();
    await expect(page.getByTestId('search-results')).toContainText('거짓말 - god');
    await expect(page.getByTestId('search-result')).toHaveCount(2);
    await expect(page.locator('[data-testid="player-status"][data-status="playing"]')).toHaveCount(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/3-song-${name}.png` });
    // Back, on the screen and on the phone, returns to the songs and then home.
    await page.getByTestId('book-back').click();
    await expect(book).toBeVisible();
    await book.getByTestId('book-open').first().click();
    await expect(page.getByTestId('search-result')).toHaveCount(2);
    await page.goBack();
    await expect(book).toBeVisible();
    expect(searches).toEqual([]);

    await book.getByTestId('book-reserve').first().click();
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await expect(book).toBeVisible();
    await page.goBack();
    await expect(book).toHaveCount(0);
    expect(searches).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
}

test('what the book does not have, or has no playable video of, is searched for on YouTube [F-M02-29]', async ({ page, pageErrors }) => {
  const searches = await withBook(page);
  await page.goto('/ko/');
  await (await searchBox(page)).fill('Neon Skyline');
  await page.getByTestId('search-submit').click();
  await expect(page.getByTestId('search-result').first()).toContainText('Neon Skyline');
  await (await searchBox(page)).fill('god');
  await page.getByTestId('search-submit').click();
  await page.getByTestId('book-song').nth(1).getByTestId('book-reserve').click();
  await expect(page.getByTestId('search-results')).toContainText('길 - god(지오디)');
  await page.getByTestId('book-back').click();
  await page.getByTestId('search-online').click();
  await expect(page.getByTestId('book')).toHaveCount(0);
  await expect.poll(() => searches).toEqual(['Neon Skyline', '길 god(지오디)', 'god']);
  expect(pageErrors).toEqual([]);
});

test('the car screen lists the songs of the book with large buttons [F-M02-29]', async ({ page, pageErrors }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await withBook(page);
  await page.goto('/ko/car/');
  await page.getByTestId('car-safety-agree').click();
  await page.getByTestId('car-search-input').fill('god');
  await page.getByTestId('car-search-submit').click();
  await expect(page.getByTestId('car-book-song')).toHaveCount(30);
  await page.getByTestId('car-book-reserve').first().click();
  await expect(page.getByTestId('car-book-song').first()).toHaveAttribute('aria-busy', 'false');
  expect(pageErrors).toEqual([]);
});
