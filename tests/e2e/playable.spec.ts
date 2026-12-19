import type { Page } from '@playwright/test';
import { expect, horizontalOverflow, openAdmin, test, searchBox } from '../support/e2e';
import { card, expectPlaying, search } from '../support/stage';

/**
 * "Only what can be played": videos the official player refuses (the owner does not allow playback
 * on other websites) are marked, listed last and replaced in one tap; and the search box suggests
 * songs while typing. Every scenario runs at a desktop size and at a phone size.
 *
 * The player is a test double (tests/support/fake-youtube.ts): ids starting with ERR150 / ERR101
 * answer with YouTube's "embedding not allowed" error. Whether real videos are refused on real
 * devices is a device check (docs/DEVICE_TESTS.md, D-M03-05).
 */

const LANTERN = {
  refused: 'Mossfield - Quartz Harbor (Karaoke Version)',
  refused2: 'Mossfield - Quartz Harbor (Karaoke Version) | Key +2',
  instrumental: 'Quartz Harbor - Mossfield | Instrumental with Lyrics',
  lyrics: 'Mossfield - Quartz Harbor (Lyrics)',
  official: 'Mossfield - Quartz Harbor (Official Video)',
};
const SIZES = [
  { name: 'PC', width: 1366, height: 800 },
  { name: 'phone', width: 390, height: 844 },
] as const;

/**
 * Two different visitors report that the player refused a video: one report is only a guess, two
 * make it a fact. The second visitor is another network address (the test server trusts the header).
 */
const refusedByTwo = async (page: Page, data: Record<string, unknown>) => {
  for (const from of ['203.0.113.1', '203.0.113.2']) {
    const response = await page.request.post('/api/playback', { data: { ...data, outcome: 'blocked', code: 'PLAYER_EMBED_BLOCKED' }, headers: { 'x-forwarded-for': from } });
    expect(response.status()).toBe(204);
  }
};
const titles = (page: Page) => page.getByTestId('search-result').getByTestId('song-title').allTextContents();
const input = (page: Page) => page.getByTestId('search-input');
const suggestions = (page: Page) => page.getByTestId('search-suggestion');
const choseong = (text: string) =>
  [...text.replace(/\s+/g, '')].map((ch) => (ch >= '가' && ch <= '힣' ? 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'[Math.floor((ch.charCodeAt(0) - 0xac00) / 588)]! : ch)).join('');

for (const size of SIZES) {
  test.describe(`videos that cannot be played here — ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('a refused video is explained, playable videos are offered at once and one tap switches [F-M03-08] [F-M02-14]', async ({ page, pageErrors }) => {
      const reports: Array<Record<string, unknown>> = [];
      page.on('request', (request) => {
        if (request.url().endsWith('/api/playback') && request.method() === 'POST') reports.push(request.postDataJSON() as Record<string, unknown>);
      });
      await page.goto('/en/');
      await search(page, 'quartz harbor');
      // Nothing is known yet: the provider calls every video embeddable, the backing video is first.
      expect((await titles(page))[0]).toBe(LANTERN.refused);
      await expect(page.getByTestId('song-blocked')).toHaveCount(0);

      await card(page, LANTERN.refused).getByTestId('play-now').click();
      await expect(page.getByTestId('player-error-reason')).toHaveAttribute('data-code', 'PLAYER_EMBED_BLOCKED');
      // Alternatives from other channels, best first; the page does not move on by itself.
      const alternatives = page.getByTestId('player-alternative');
      await expect(alternatives).toHaveCount(3);
      await expect(alternatives.nth(0)).toContainText('Quartz Harbor');
      await expect(page.getByTestId('player-alternatives')).not.toContainText('Key +2');
      await expect(page.getByTestId('player-error-countdown')).toHaveCount(0);
      await expect(page.getByTestId('player-error-open')).toHaveAttribute('href', /youtube\.com\/watch\?v=ERR150lantn/);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      // Every alternative button can really be pressed (nothing covers it).
      await alternatives.nth(0).getByTestId('player-alternative-play').click({ trial: true });

      // The list on screen already shows what was learned: marked, last; it can be sung on YouTube or reserved.
      const refused = card(page, LANTERN.refused);
      await expect(refused).toHaveAttribute('data-playback', 'blocked');
      await expect(refused.getByTestId('song-blocked')).toContainText("Can't be played here");
      await expect(refused.getByTestId('play-now')).toHaveCount(0);
      await expect(refused.getByTestId('reserve')).toBeVisible();
      await expect(refused.getByTestId('song-open-youtube')).toHaveAttribute('href', /youtube\.com\/watch\?v=ERR150lantn/);
      expect((await titles(page)).at(-1)).toBe(LANTERN.refused);

      // One tap replaces the refused video.
      await alternatives.nth(0).getByTestId('player-alternative-play').click();
      await expectPlaying(page, LANTERN.instrumental);
      await expect(page.getByTestId('player-error')).toHaveCount(0);

      // Both outcomes were reported with ids only.
      await expect.poll(() => reports.map((report) => `${String(report.videoId)}:${String(report.outcome)}`)).toEqual(['ERR150lantn:blocked', 'fxlanternk1:ok']);
      for (const report of reports) expect(Object.keys(report).every((key) => ['videoId', 'channelId', 'country', 'outcome', 'code'].includes(key))).toBe(true);

      // A later visit on this device starts from that knowledge: what played is known to the server, what this
      // device saw refused is remembered here (for the server one visitor's report is only a guess).
      await page.reload();
      await search(page, 'quartz harbor');
      const after = await titles(page);
      expect(after[0]).toBe(LANTERN.instrumental);
      expect(after.at(-1)).toBe(LANTERN.refused);
      await expect(card(page, LANTERN.instrumental).getByTestId('song-played-here')).toBeVisible();
      await expect(card(page, LANTERN.refused).getByTestId('song-blocked-note')).toContainText('YouTube');
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      expect(pageErrors).toEqual([]);
    });

    test('videos only guessed from their channel keep the play button; the real result settles the mark [F-M02-14] [F-M03-08]', async ({ page, pageErrors }) => {
      await page.goto('/en/');
      const listed = (await (await page.request.get('/api/search?q=quartz%20harbor&country=US')).json()) as { results: Array<{ videoId: string; channelId: string }> };
      const channelOf = (videoId: string) => listed.results.find((video) => video.videoId === videoId)!.channelId;
      // Two other videos of each channel were refused somewhere else; none of the listed videos was tried.
      for (const channelId of [channelOf('ERR150lantn'), channelOf('fxlanternk1')]) {
        for (const prefix of ['zzzz1', 'zzzz2']) {
          await refusedByTwo(page, { videoId: `${prefix}${channelId.slice(-6)}`, channelId, country: 'US' });
        }
      }
      await search(page, 'quartz harbor');
      const guess = card(page, LANTERN.refused);
      const guess2 = card(page, LANTERN.refused2);
      const playable = card(page, LANTERN.instrumental);
      for (const item of [guess, guess2, playable]) {
        await expect(item).toHaveAttribute('data-playback', 'suspect');
        await expect(item.getByTestId('song-suspect')).toContainText('May not play here');
        await expect(item.getByTestId('song-suspect-note')).toBeVisible();
        // Only a guess: the video can still be tried and reserved.
        await expect(item.getByTestId('play-now')).toBeVisible();
        // … or opened on YouTube straight away.
        await expect(item.getByTestId('song-open-youtube')).toHaveAttribute('href', /youtube\.com\/watch\?v=/);
        await expect(item.getByTestId('song-trusted')).toHaveCount(0);
      }
      await expect(page.getByTestId('song-blocked')).toHaveCount(0);
      // Guessed videos are listed after the ones nothing is known about.
      const order = await page.getByTestId('search-result').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-playback')));
      expect(order.slice(-3)).toEqual(['suspect', 'suspect', 'suspect']);
      expect(order.slice(0, -3)).not.toContain('suspect');
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

      // Tried and refused → now it is known: no play button any more. The other video of the channel stays a guess.
      await guess.getByTestId('play-now').click();
      await expect(page.getByTestId('player-error-reason')).toHaveAttribute('data-code', 'PLAYER_EMBED_BLOCKED');
      await expect(guess).toHaveAttribute('data-playback', 'blocked');
      await expect(guess.getByTestId('play-now')).toHaveCount(0);
      await expect(guess2).toHaveAttribute('data-playback', 'suspect');
      // Guessed videos are not offered as replacements.
      await expect(page.getByTestId('player-alternatives')).not.toContainText('Key +2');
      await expect(page.getByTestId('player-alternatives')).not.toContainText('Instrumental');

      // Tried and played → the mark is gone, also after a new search.
      await playable.getByTestId('play-now').click();
      await expectPlaying(page, LANTERN.instrumental);
      await expect(playable).toHaveAttribute('data-playback', 'ok');
      await expect(playable.getByTestId('song-suspect')).toHaveCount(0);
      await page.getByTestId('search-clear').click();
      await search(page, 'quartz harbor');
      await expect(card(page, LANTERN.instrumental)).toHaveAttribute('data-playback', 'ok');
      await expect(card(page, LANTERN.refused)).toHaveAttribute('data-playback', 'blocked');
      expect(pageErrors).toEqual([]);
    });

    test('two refused videos of one channel are both marked, and a refused link leads to a search for the song [F-M02-14] [F-M03-08]', async ({ page, pageErrors }) => {
      await page.goto('/en/');
      for (const videoId of ['ERR150lantn', 'ERR101lantn']) {
        // The channel is unknown to the server until it has listed the video once.
        await refusedByTwo(page, { videoId, country: 'US' });
      }
      await search(page, 'quartz harbor');
      expect((await titles(page)).slice(-2).sort()).toEqual([LANTERN.refused, LANTERN.refused2].sort());
      await expect(page.getByTestId('song-blocked')).toHaveCount(2);
      await expect(page.getByTestId('search-result').first().getByTestId('play-now')).toBeVisible();

      // A refused video added by link is not among the results on screen → one button searches for the song.
      await page.getByTestId('search-clear').click();
      await page.getByTestId('link-input').fill('https://youtu.be/ERR101lantn');
      await page.getByTestId('link-submit').click();
      const linked = page.getByTestId('link-video');
      await expect(linked.getByTestId('song-title')).toHaveText(LANTERN.refused2);
      if (await linked.getByTestId('play-now').count()) {
        await linked.getByTestId('play-now').click();
        await expect(page.getByTestId('player-error-reason')).toHaveAttribute('data-code', 'PLAYER_EMBED_BLOCKED');
        await expect(page.getByTestId('player-alternatives')).toHaveCount(0);
        await page.getByTestId('player-alt-find').click();
        await expect(card(page, LANTERN.instrumental)).toBeVisible();
        await card(page, LANTERN.instrumental).getByTestId('play-now').click();
        await expectPlaying(page, LANTERN.instrumental);
      } else {
        // Already known as refused: only the link to YouTube is offered.
        await expect(linked.getByTestId('song-open-youtube')).toBeVisible();
      }
      expect(pageErrors).toEqual([]);
    });

    test('with a song waiting, a refused video waits for the visitor and can be skipped [F-M03-03]', async ({ page }) => {
      await page.goto('/en/');
      await search(page, 'quartz harbor');
      await card(page, LANTERN.refused).getByTestId('play-now').click();
      await card(page, LANTERN.lyrics).getByTestId('reserve').click();
      await expect(page.getByTestId('player-error-reason')).toHaveAttribute('data-code', 'PLAYER_EMBED_BLOCKED');
      await expect(page.getByTestId('player-error-countdown')).toHaveCount(0);
      await page.getByTestId('player-error-skip').click();
      await expectPlaying(page, LANTERN.lyrics);
    });

    test('a refused video is sung on YouTube itself; the reserved songs continue here afterwards [F-M03-09]', async ({ page, pageErrors }) => {
      // YouTube itself is not opened by the tests: the new tab gets an empty page.
      await page.context().route('https://www.youtube.com/watch**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>YouTube</title>' }));
      // The test decides whether this page counts as "on screen".
      await page.addInitScript(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (localStorage.getItem('test.hidden') ? 'hidden' : 'visible') });
      });
      const openOnYouTube = async (link: ReturnType<Page['getByTestId']>) => {
        const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
        expect(tab.url()).toContain('youtube.com/watch?v=ERR150lantn');
        await tab.close();
      };
      /** Pretend the video was opened on YouTube this many seconds ago. */
      const opened = (secondsAgo: number) =>
        page.evaluate((ago) => {
          const saved = JSON.parse(localStorage.getItem('gk.external.v1')!) as { startedAt: number };
          localStorage.setItem('gk.external.v1', JSON.stringify({ ...saved, startedAt: Date.now() - ago * 1000 }));
        }, secondsAgo);
      const external = page.getByTestId('player-external');
      const left = async () => Number(await page.getByTestId('player-external-remaining').getAttribute('data-seconds'));

      await page.goto('/en/');
      await search(page, 'quartz harbor');
      await card(page, LANTERN.refused).getByTestId('play-now').click();
      await card(page, LANTERN.lyrics).getByTestId('reserve').click();
      await expect(page.getByTestId('player-error-reason')).toHaveAttribute('data-code', 'PLAYER_EMBED_BLOCKED');

      // The first button of the notice opens the video on YouTube; this page then waits for it.
      await openOnYouTube(page.getByTestId('player-error-open'));
      await expect(external).toContainText('Playing on YouTube');
      await expect(external).toContainText('your next reserved song continues here');
      await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'external');
      await expect(page.getByTestId('player-error')).toHaveCount(0);
      await expect(page.getByTestId('player-external-open')).toHaveAttribute('href', /watch\?v=ERR150lantn/);
      // The estimate is the length of the video (plus a little slack), counted down.
      const first = await left();
      expect(first).toBeGreaterThan(60);
      await expect.poll(left).toBeLessThan(first);
      // More time on request.
      await page.getByTestId('player-external-more').click();
      expect(await left()).toBeGreaterThan(first + 20);
      // Reservations go on meanwhile.
      await card(page, LANTERN.official).getByTestId('reserve').click();
      await expect(page.getByTestId('now-playing-title')).toHaveText(LANTERN.refused);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

      // Coming back after a reload (a phone may reload the page while YouTube is in front): still waiting.
      await page.reload();
      await expect(external).toBeVisible();
      await expect(page.getByTestId('now-playing-title')).toHaveText(LANTERN.refused);

      // The estimate ran out while this page was hidden behind YouTube: nothing starts yet …
      await page.evaluate(() => localStorage.setItem('test.hidden', '1'));
      await opened(3600);
      await page.reload();
      await expect(page.getByTestId('player-external-remaining')).toHaveAttribute('data-seconds', '0');
      await page.waitForTimeout(2500);
      await expect(page.getByTestId('now-playing-title')).toHaveText(LANTERN.refused);
      // … and the next reserved song plays as soon as the page is on screen again.
      await page.evaluate(() => {
        localStorage.removeItem('test.hidden');
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await expectPlaying(page, LANTERN.lyrics);
      await expect(external).toHaveCount(0);

      // From the list: a video known to be refused opens on YouTube and comes on screen as "sung on YouTube" at once.
      await search(page, 'quartz harbor');
      const refused = card(page, LANTERN.refused);
      await expect(refused).toHaveAttribute('data-playback', 'blocked');
      await openOnYouTube(refused.getByTestId('song-open-youtube'));
      await expect(page.getByTestId('now-playing-title')).toHaveText(LANTERN.refused);
      await expect(external).toBeVisible();
      await expect(page.getByTestId('player-error')).toHaveCount(0);
      // "Done" moves on at once — to the song that was on screen before, which waited first again.
      await page.getByTestId('player-external-done').click();
      await expectPlaying(page, LANTERN.lyrics);
      await expect(external).toHaveCount(0);
      expect(pageErrors).toEqual([]);
    });
  });

  test.describe(`search suggestions — ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('a few letters suggest songs; a tap or the keyboard searches; typing never asks the search provider [F-M02-13]', async ({ page, pageErrors }) => {
      const searches: string[] = [];
      page.on('request', (request) => {
        if (/\/api\/search\?/.test(request.url())) searches.push(request.url());
      });
      await page.goto('/en/');
      await (await searchBox(page)).click();
      await (await searchBox(page)).pressSequentially('neo', { delay: 40 });
      const list = page.getByTestId('search-suggestions');
      await expect(list).toBeVisible();
      await expect(suggestions(page).first()).toContainText(/neon skyline/i);
      await expect(input(page)).toHaveAttribute('aria-expanded', 'true');
      expect((await suggestions(page).count()) <= 8).toBe(true);
      expect(searches).toEqual([]);

      // The list stays inside the screen and does not widen the page.
      const box = (await list.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width + 0.5);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

      // Escape closes it; typing opens it again.
      await input(page).press('Escape');
      await expect(list).toBeHidden();
      await (await searchBox(page)).pressSequentially('n', { delay: 40 });
      await expect(list).toBeVisible();

      // Tap a suggestion: it is searched at once.
      const picked = (await suggestions(page).first().innerText()).trim();
      await suggestions(page).first().click();
      await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', picked);
      await expect(list).toBeHidden();
      await expect(input(page)).toHaveValue(picked);
      expect(searches).toHaveLength(1);
      await expect(page.getByTestId('search-result').first()).toBeVisible();

      // Keyboard: arrow down marks, Enter searches the marked one. The visitor's own search is now offered first.
      await page.getByTestId('search-clear').click();
      await (await searchBox(page)).pressSequentially(picked.slice(0, 2).toLowerCase(), { delay: 40 });
      await expect(suggestions(page).first()).toHaveText(picked);
      await input(page).press('ArrowDown');
      await expect(suggestions(page).first()).toHaveAttribute('aria-selected', 'true');
      await input(page).press('Enter');
      await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', picked);

      // Free text still works: Enter without a marked suggestion searches what was typed.
      await page.getByTestId('search-clear').click();
      await (await searchBox(page)).fill('amazing');
      await input(page).press('Enter');
      await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', 'amazing');
      // A pasted link is looked up, never "suggested".
      await (await searchBox(page)).fill('https://youtu.be/fxnolength1');
      await expect(suggestions(page)).toHaveCount(0);
      expect(pageErrors).toEqual([]);
    });

    test('Korean songs are suggested from the first syllables, from initial consonants and without spaces [F-M02-13]', async ({ page, pageErrors }) => {
      // Two earlier visitors searched this song: it is now offered to everybody (one search is not enough).
      const title = '별빛 정류장';
      await page.request.get(`/api/search?q=${encodeURIComponent('하늘소리')}&country=KR`);
      for (let i = 0; i < 2; i += 1) await page.request.get(`/api/search?q=${encodeURIComponent(title)}&country=KR`);
      const wanted = /별빛\s*정류장/;
      await page.goto('/ko/');

      await (await searchBox(page)).click();
      await (await searchBox(page)).pressSequentially(title.slice(0, 2), { delay: 40 });
      await expect(suggestions(page).filter({ hasText: wanted }).first()).toBeVisible();

      await page.getByTestId('search-clear').click();
      await (await searchBox(page)).pressSequentially(choseong(title).slice(0, 3), { delay: 40 });
      await expect(suggestions(page).filter({ hasText: wanted }).first()).toBeVisible();

      await page.getByTestId('search-clear').click();
      await (await searchBox(page)).pressSequentially(title.replace(/\s+/g, '').slice(0, 4), { delay: 40 });
      const match = suggestions(page).filter({ hasText: wanted }).first();
      await expect(match).toBeVisible();
      const text = (await match.innerText()).trim();
      await match.click();
      await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', text);
      await expect(page.getByTestId('search-result').first()).toBeVisible();
      // Searched only once by somebody else: not offered.
      await page.getByTestId('search-clear').click();
      const answered = page.waitForResponse((response) => response.url().includes('/api/search/suggest') && response.url().includes(encodeURIComponent('하늘소')));
      await (await searchBox(page)).pressSequentially('하늘소', { delay: 40 });
      await answered;
      await expect(suggestions(page).filter({ hasText: '하늘소리' })).toHaveCount(0);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      expect(pageErrors).toEqual([]);
    });
  });
}

test.describe('what failed is told apart [F-M02-15]', () => {
  for (const size of SIZES) {
    test(`a page that cannot reach its server says so on the start screen, in search and in the lyrics panel — ${size.name}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      // What a plain file server answers for /api/*: a page instead of data (found on a real PC).
      let down = true;
      await page.route('**/api/**', (route) => (down ? route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html><title>404</title>Not found' }) : route.fallback()));
      await page.goto('/en/');
      const banner = page.getByTestId('server-unreachable-banner');
      await expect(banner).toContainText("Can't reach the noraebang server");
      await (await searchBox(page)).fill('amazing grace');
      await input(page).press('Enter');
      await expect(page.getByTestId('search-error')).toHaveAttribute('data-code', 'NETWORK_ERROR');
      await expect(page.getByTestId('search-error')).toContainText("Can't reach the noraebang server");
      await expect(page.getByTestId('search-empty')).toHaveCount(0);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

      // The server is back: the retry button of the banner brings the page to life.
      down = false;
      await page.getByTestId('server-unreachable-retry').click();
      await expect(banner).toHaveCount(0);
      await page.getByTestId('search-retry').click();
      await expect(page.getByTestId('search-result').first()).toBeVisible();
    });
  }

  test('the lyrics panel names an unreachable server instead of "no lyrics"', async ({ page }) => {
    await page.goto('/en/');
    await search(page, 'arirang');
    await page.route('**/api/lyrics?**', (route) => route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html>Not found' }));
    await page.getByTestId('search-result').first().getByTestId('play-now').click();
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await expect(page.getByTestId('lyrics-panel')).toHaveAttribute('data-status', 'error');
    await expect(page.getByTestId('lyrics-error-reason')).toHaveAttribute('data-code', 'NETWORK_ERROR');
    await expect(page.getByTestId('lyrics-error-reason')).toContainText("Can't reach the noraebang server");
    await expect(page.getByTestId('lyrics-none')).toHaveCount(0);
  });
});

test.describe('operator view of playback knowledge [F-M02-14]', () => {
  test('the dashboard lists reports and remembered searches and can forget them; the "probably does not play" channels are editable', async ({ page, adminSession, pageErrors }) => {
    for (const videoId of ['ERR150lantn', 'ERR101lantn']) await refusedByTwo(page, { videoId, channelId: 'UCfxclosed', country: 'KR' });
    await page.request.post('/api/playback', { data: { videoId: 'fxlanternk1', channelId: 'UCfxopen', country: 'KR', outcome: 'ok' } });
    for (let i = 0; i < 2; i += 1) await page.request.get('/api/search?q=quartz%20harbor&country=US');

    await openAdmin(page, adminSession, '/admin/');
    await page.getByTestId('admin-nav-search').click();
    const reports = page.getByTestId('playback-reports');
    await expect(reports.getByTestId('playback-video-row')).toHaveCount(3);
    await expect(reports.getByTestId('playback-video-row').first()).toHaveAttribute('data-status', 'blocked');
    await expect(reports.getByTestId('playback-channel-row').filter({ hasText: 'UCfxclosed' })).toContainText('May not play (guess)');
    await expect(reports.getByTestId('playback-channel-row').filter({ hasText: 'UCfxopen' })).toContainText('Played');

    // Default "probably does not play" channels are listed and are no longer among the trusted ones.
    await expect(page.getByTestId('rules-blocked').getByTestId('rules-blocked-row')).toHaveCount(2);
    await expect(page.getByTestId('rules-blocked-value').first()).toHaveValue('TJ노래방');
    for (const value of await page.getByTestId('rules-trusted-value').evaluateAll((nodes) => nodes.map((node) => (node as HTMLInputElement).value))) expect(value).not.toMatch(/TJ|금영|KY/);
    await expect(page.getByTestId('rules-weight-verified')).toHaveValue('25');

    // Forget one video, then everything.
    await reports.getByTestId('playback-video-row').filter({ hasText: 'ERR150lantn' }).getByTestId('playback-video-clear').click();
    await expect(reports.getByTestId('playback-video-row')).toHaveCount(2);
    await reports.getByTestId('playback-clear').click();
    await reports.getByTestId('playback-clear-confirm').click();
    await expect(reports.getByTestId('playback-empty')).toBeVisible();

    const terms = page.getByTestId('search-terms');
    await expect(terms.getByTestId('search-term').filter({ hasText: 'quartz harbor' })).toHaveAttribute('data-offered', 'true');
    await terms.getByTestId('search-terms-clear').click();
    await terms.getByTestId('search-terms-clear-yes').click();
    await expect(terms.getByTestId('search-terms-total')).toContainText('0');
    await expect(terms.getByTestId('search-term')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});

/**
 * On a phone the video and its controls stay on screen and everything else scrolls. A real phone
 * showed the failure this guards against: a refused video with no other video to offer filled the
 * pinned block, and the page under it could not be scrolled at all.
 */
for (const size of [
  { width: 360, height: 640 },
  { width: 392, height: 650 },
  { width: 412, height: 915 },
]) {
  test.describe(`the page scrolls to its end whatever the player shows — phone ${size.width}×${size.height} [F-M03-08] [F-M03-09]`, () => {
    test.use({ viewport: size, hasTouch: true });

    /** Scroll down like a finger does, anywhere on the screen, and report where the page ends up. */
    const scrollToEnd = async (page: Page) => {
      await page.mouse.move(size.width / 2, size.height * 0.6);
      for (let i = 0; i < 30; i++) await page.mouse.wheel(0, 400);
      await expect.poll(() => page.evaluate(() => Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight - 1)).toBe(true);
      return page.evaluate(() => {
        const pin = document.querySelector('.gk-stage-sticky') as HTMLElement | null;
        const box = pin?.getBoundingClientRect();
        return { moved: window.scrollY, pinTop: box ? Math.round(box.top) : null, pinHeight: box ? Math.round(box.height) : 0, pinScrolls: pin ? pin.scrollHeight - pin.clientHeight : 0 };
      });
    };
    const expectScrollable = async (page: Page) => {
      const end = await scrollToEnd(page);
      expect(end.moved, 'the page moved').toBeGreaterThan(100);
      // The video is still on screen, and leaves at least a third of the screen for the page.
      expect(end.pinTop).toBe(0);
      expect(end.pinHeight).toBeLessThanOrEqual(size.height * 0.67);
      // The pinned block never scrolls by itself: that is what trapped the finger.
      expect(end.pinScrolls).toBeLessThanOrEqual(0);
      // The last thing on the page can be reached, above the bottom tabs.
      const last = page.getByTestId('search-result').last();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport();
      await page.evaluate(() => window.scrollTo(0, 0));
    };

    test('a refused video with nothing else to offer', async ({ page, pageErrors }) => {
      // The search finds this one video only: the notice has no list of other videos.
      await page.route('**/api/search?**', async (route) => {
        const response = await route.fetch();
        const body = (await response.json()) as { results: unknown[] };
        await route.fulfill({ response, json: { ...body, results: body.results.slice(0, 1) } });
      });
      await page.goto('/en/');
      await search(page, 'quartz harbor');
      await card(page, LANTERN.refused).getByTestId('play-now').click();
      await expect(page.getByTestId('player-error-reason')).toHaveAttribute('data-code', 'PLAYER_EMBED_BLOCKED');
      await expect(page.getByTestId('player-alternatives')).toHaveCount(0);
      await page.unroute('**/api/search?**');
      await search(page, 'quartz harbor');
      await expectScrollable(page);
      expect(pageErrors).toEqual([]);
    });

    test('a refused video with other videos offered, then sung on YouTube, then a video that plays', async ({ page, pageErrors }) => {
      await page.context().route('https://www.youtube.com/watch**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>YouTube</title>' }));
      await page.goto('/en/');
      await search(page, 'quartz harbor');
      await card(page, LANTERN.refused).getByTestId('play-now').click();
      await expect(page.getByTestId('player-alternative').first()).toBeVisible();
      await expectScrollable(page);

      const [tab] = await Promise.all([page.context().waitForEvent('page'), page.getByTestId('player-error-open').click()]);
      await tab.close();
      await expect(page.getByTestId('player-external')).toBeVisible();
      await expectScrollable(page);

      await card(page, LANTERN.lyrics).getByTestId('play-now').click();
      await expectPlaying(page, LANTERN.lyrics);
      await expectScrollable(page);
      expect(pageErrors).toEqual([]);
    });
  });
}
