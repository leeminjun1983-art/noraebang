import type { Locator, Page } from '@playwright/test';
import { expect, searchBox } from './e2e';

/**
 * Steps on the start screen that several browser tests share: search the sample catalog, pick a
 * song, wait for it to play. Search runs against the built-in sample catalog and the YouTube
 * player is a test double (tests/support/fake-youtube.ts).
 */

/** Search and wait until the results of exactly this query are on screen. */
export async function search(page: Page, query: string): Promise<void> {
  await (await searchBox(page)).fill(query);
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', query);
}

/** The list entry with exactly this title. */
export function card(page: Page, title: string, list = 'search-result'): Locator {
  return page.getByTestId(list).filter({ has: page.getByTestId('song-title').getByText(title, { exact: true }) });
}

export async function expectPlaying(page: Page, title: string): Promise<void> {
  await expect(page.getByTestId('now-playing-title')).toHaveText(title);
  await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
}

/** Search for a song and start it at once. */
export async function playSong(page: Page, query: string, title: string): Promise<void> {
  await search(page, query);
  await card(page, title).getByTestId('play-now').click();
  await expectPlaying(page, title);
}

/** The video id the sample catalog gives a song (ids are derived from the catalog, not written into tests). */
export async function videoIdOf(page: Page, query: string, title: string): Promise<string> {
  const response = await page.request.get(`/api/search?q=${encodeURIComponent(query)}&country=US`);
  expect(response.ok(), `search for "${query}"`).toBe(true);
  const body = (await response.json()) as { results: Array<{ videoId: string; title: string }> };
  const found = body.results.find((video) => video.title === title);
  if (!found) throw new Error(`The sample catalog has no video titled "${title}" for the query "${query}"`);
  return found.videoId;
}

/** Move the fake player to a position of the current video (seconds). */
export async function seekTo(page: Page, seconds: number): Promise<void> {
  await page.evaluate((value) => (window as unknown as { __gkFakeYT?: { seek: (seconds: number) => void } }).__gkFakeYT?.seek(value), seconds);
}

/** Pause the song through the player's own button, so that its position stays where a test puts it. */
export async function pauseSong(page: Page): Promise<void> {
  await page.getByTestId('player-toggle').click();
  await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'paused');
}

/** Position and size of an element on screen (fails when it is not rendered). */
export async function boxOf(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('The element is not on screen');
  return box;
}

/** True when two rectangles share any area. */
export function overlap(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean {
  return a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
}
