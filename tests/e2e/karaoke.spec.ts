import type { Locator, Page } from '@playwright/test';
import { expect, horizontalOverflow, test, searchBox } from '../support/e2e';
import { fakePlayerState, finishFakeVideo, installFakeYouTube, presetFakeYouTube } from '../support/fake-youtube';

/**
 * Karaoke core (work order §4–§6): search → play now / reserve → sing → next song.
 * Search runs against the built-in sample catalog and the YouTube player is a test double
 * (tests/support/fake-youtube.ts); the app code under test is the production build.
 */

const GRACE = {
  karaoke: 'Traditional - Amazing Grace (Karaoke Version)',
  instrumental: 'Amazing Grace - Traditional | Instrumental with Lyrics',
  lyrics: 'Traditional - Amazing Grace (Lyrics)',
  other: 'Amazing Grace - acoustic cover',
};
const PLAYER_TEST = {
  removed: 'Player Test - removed video (Karaoke)',
  embedBlocked: 'Player Test - playback on other sites disabled 150 (Karaoke)',
  autoplayBlocked: 'Player Test - autoplay blocked (Karaoke)',
  unknownLength: 'Player Test - unknown length (Karaoke)',
};

async function search(page: Page, query: string): Promise<void> {
  await (await searchBox(page)).fill(query);
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', query);
}

/** The list entry with exactly this title. */
function card(page: Page, title: string, list = 'search-result'): Locator {
  return page.getByTestId(list).filter({ has: page.getByTestId('song-title').getByText(title, { exact: true }) });
}

const titles = (page: Page, list = 'search-result') => page.getByTestId(list).getByTestId('song-title').allTextContents();
const queueTitles = (page: Page) => page.getByTestId('queue-item').getByTestId('queue-title').allTextContents();
const status = (page: Page) => page.getByTestId('player-status');
const nowPlaying = (page: Page) => page.getByTestId('now-playing-title');

async function expectPlaying(page: Page, title: string): Promise<void> {
  await expect(nowPlaying(page)).toHaveText(title);
  await expect(status(page)).toHaveAttribute('data-status', 'playing');
}

/** Search "amazing grace", play the karaoke version and reserve the other three versions. */
async function startSession(page: Page): Promise<void> {
  await page.goto('/en/');
  await search(page, 'amazing grace');
  await card(page, GRACE.karaoke).getByTestId('play-now').click();
  await expectPlaying(page, GRACE.karaoke);
  for (const title of [GRACE.instrumental, GRACE.lyrics, GRACE.other]) await card(page, title).getByTestId('reserve').click();
  await expect(page.getByTestId('queue-count')).toHaveAttribute('data-count', '3');
}

test.describe('song search [M02]', () => {
  test('finds songs by title, artist or both and lists them with their details [F-M02-01][S03][S04]', async ({ page, pageErrors }) => {
    await page.goto('/en/');
    await search(page, 'amazing grace');
    const first = page.getByTestId('search-result').first();
    await expect(first.getByTestId('song-title')).toHaveText(GRACE.karaoke);
    await expect(first.getByTestId('song-channel')).toHaveText('Sample Karaoke Studio');
    await expect(first.getByTestId('song-duration')).toHaveText('3:48');
    await expect(first.locator('img')).toHaveAttribute('src', /^https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/mqdefault\.jpg$/);
    expect(await first.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await expect(first.getByTestId('play-now')).toBeVisible();
    await expect(first.getByTestId('reserve')).toBeVisible();
    await expect(page.getByTestId('search-count')).toContainText(String(await page.getByTestId('search-result').count()));

    // By artist: every listed song is by that performer.
    await search(page, 'Aurora Lane');
    const byArtist = await titles(page);
    expect(byArtist.length).toBeGreaterThan(0);
    for (const title of byArtist) expect(title).toContain('Aurora Lane');

    // Title and artist together.
    await search(page, '별빛 정류장 달무리 밴드');
    await expect(page.getByTestId('search-result').first().getByTestId('song-title')).toHaveText('별빛 정류장 - 달무리 밴드 (노래방 반주)');
    expect(pageErrors).toEqual([]);
  });

  test('songs of any country are found whatever language the user types in [F-M02-02]', async ({ page }) => {
    await page.goto('/ko/');
    // A Korean spelling of an English song, an English spelling of a Korean and of a Japanese song.
    await search(page, '어메이징 그레이스');
    await expect(card(page, GRACE.karaoke)).toBeVisible();
    await search(page, 'arirang');
    await expect(card(page, '아리랑 - 민요 (노래방 반주)')).toBeVisible();
    await search(page, 'sakura sakura');
    await expect(card(page, '【カラオケ】さくらさくら / 日本古謡')).toBeVisible();
  });

  test('the versions of one song share one card: standard first, another one can be chosen and played [F-M02-17]', async ({ page, pageErrors }) => {
    for (const [locale, noMelody] of [['en', 'No melody'], ['ko', '멜로디 제거']] as const) {
      await page.goto(`/${locale}/`);
      await search(page, 'cobalt meadow lumen');
      const cards = page.getByTestId('search-result').filter({ has: page.getByTestId('song-versions') });
      await expect(cards).toHaveCount(1);
      const versions = cards.getByTestId('song-version');
      await expect(versions).toHaveCount(4);
      expect(await versions.evaluateAll((items) => items.map((item) => item.getAttribute('data-version')))).toEqual(['standard', 'no_melody', 'chorus', 'male_key']);
      // The standard version is on the card; the other versions are not listed as cards of their own.
      await expect(cards).toHaveAttribute('data-video-id', 'fxversion01');
      await expect(versions.first()).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('[data-testid="search-result"][data-video-id="fxversion02"]')).toHaveCount(0);
      // Choose "no melody" and reserve it.
      await versions.nth(1).click();
      await expect(versions.nth(1)).toHaveText(noMelody);
      await expect(versions.nth(1)).toHaveAttribute('aria-pressed', 'true');
      await expect(cards).toHaveAttribute('data-video-id', 'fxversion02');
      await expect(cards.getByTestId('song-title')).toContainText('[멜로디제거]');
      expect(await horizontalOverflow(page)).toBe(0);
    }
    // The chosen version is the one that plays.
    await page.getByTestId('search-result').filter({ has: page.getByTestId('song-versions') }).getByTestId('play-now').click();
    await expect(nowPlaying(page)).toContainText('[멜로디제거] Cobalt Meadow');
    expect(pageErrors).toEqual([]);
  });

  test('the version chosen in the settings is shown first on cards that have it, and kept after reload [F-M02-18][F-M17-01]', async ({ page, pageErrors }) => {
    await page.goto('/ko/');
    await page.getByTestId('open-settings').click();
    const setting = page.getByTestId('settings-preferred-version');
    await expect(setting).toHaveValue('standard');
    await setting.selectOption('no_melody');
    await page.keyboard.press('Escape');
    await search(page, 'cobalt meadow lumen');
    const card = page.getByTestId('search-result').filter({ has: page.getByTestId('song-versions') });
    const versions = card.getByTestId('song-version');
    expect(await versions.evaluateAll((items) => items.map((item) => item.getAttribute('data-version')))).toEqual(['no_melody', 'standard', 'chorus', 'male_key']);
    await expect(card).toHaveAttribute('data-video-id', 'fxversion02');
    await expect(versions.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(versions.first()).toHaveText('멜로디 제거');
    // Another version can still be chosen on the card.
    await versions.nth(1).click();
    await expect(card).toHaveAttribute('data-video-id', 'fxversion01');
    // Kept on this device: after a reload the same version comes first.
    await page.reload();
    await search(page, 'cobalt meadow lumen');
    await expect(page.getByTestId('search-result').filter({ has: page.getByTestId('song-versions') })).toHaveAttribute('data-video-id', 'fxversion02');
    // A version the song does not have ("female key"): the card stays as before.
    await page.getByTestId('open-settings').click();
    await page.getByTestId('settings-preferred-version').selectOption('female_key');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('search-result').filter({ has: page.getByTestId('song-versions') })).toHaveAttribute('data-video-id', 'fxversion01');
    expect(pageErrors).toEqual([]);
  });

  test('an announcement of a karaoke channel is not listed among the songs [F-M02-22]', async ({ page, pageErrors }) => {
    await page.goto('/ko/');
    // The search finds the song and "[노래방 이벤트] Maple Harvest 당첨자 발표" of the same channel.
    await search(page, 'maple harvest');
    const results = page.getByTestId('search-result');
    await expect(results).toHaveCount(1);
    await expect(results.first()).toHaveAttribute('data-video-id', 'fxnotice001');
    expect(pageErrors).toEqual([]);
  });

  // Both register and remove the same reviewed channel, so they run one after the other.
  test.describe.serial('reviewed songs of a singer', () => {
    test('a search for a singer alone lists their reviewed karaoke songs before videos about them [F-M02-19]', async ({ page, admin, pageErrors }) => {
      // The search finds only videos about the singer; their karaoke songs are in a reviewed channel's uploads.
      await admin.post('/review/channels', { channel: 'UCfxsingerlab', country: 'KR' });
      try {
        await page.goto('/ko/');
        await search(page, 'velvet orbit');
        const results = page.getByTestId('search-result');
        await expect(results.first()).toBeVisible();
        const listed = await results.evaluateAll((items) => items.map((item) => [item.getAttribute('data-video-id'), item.getAttribute('data-kind')]));
        expect(listed.slice(0, 2).map(([, kind]) => kind)).toEqual(['karaoke', 'karaoke']);
        expect(listed.slice(0, 2).map(([id]) => id).sort()).toEqual(['fxsinger001', 'fxsinger002']);
        expect(listed.map(([id]) => id)).toEqual(expect.arrayContaining(['fxsingerNw1', 'fxsingerNw2']));
        await expect(results.first().getByTestId('play-now')).toBeVisible();
        expect(pageErrors).toEqual([]);
      } finally {
        await admin.delete('/review/channels/UCfxsingerlab').catch(() => undefined);
      }
    });

    test("a search for a singer in Hangul also lists their reviewed karaoke songs titled in Latin letters [F-M02-20]", async ({ page, admin, pageErrors }) => {
      // The reviewed songs say "Velvet Orbit" only; two lyrics videos found by the search write "벨벳 오빗(Velvet Orbit)".
      await admin.post('/review/channels', { channel: 'UCfxsingerlab', country: 'KR' });
      try {
        await page.goto('/ko/');
        await search(page, '벨벳 오빗');
        const results = page.getByTestId('search-result');
        await expect(results.first()).toBeVisible();
        const listed = await results.evaluateAll((items) => items.map((item) => [item.getAttribute('data-video-id'), item.getAttribute('data-kind')]));
        expect(listed.slice(0, 2).map(([, kind]) => kind)).toEqual(['karaoke', 'karaoke']);
        expect(listed.slice(0, 2).map(([id]) => id).sort()).toEqual(['fxsinger001', 'fxsinger002']);
        expect(listed.map(([id]) => id)).toEqual(expect.arrayContaining(['fxsingerLy1', 'fxsingerLy2']));
        expect(pageErrors).toEqual([]);
      } finally {
        await admin.delete('/review/channels/UCfxsingerlab').catch(() => undefined);
      }
    });
  });

  test('a version refused here is marked on its chip and can still be chosen: the card says why and offers YouTube [F-M02-17][F-M03-08]', async ({ page, pageErrors }) => {
    // Two visitors report that the player refused the "male key" version here.
    for (const from of ['203.0.113.7', '203.0.113.8']) {
      const response = await page.request.post('/api/playback', { data: { videoId: 'fxversion04', channelId: 'UCfxversionlab', country: 'US', outcome: 'blocked', code: 'PLAYER_EMBED_BLOCKED' }, headers: { 'x-forwarded-for': from } });
      expect(response.status()).toBe(204);
    }
    await page.goto('/en/');
    await search(page, 'cobalt meadow lumen');
    const card = page.getByTestId('search-result').filter({ has: page.getByTestId('song-versions') });
    const refused = card.locator('[data-testid="song-version"][data-version="male_key"]');
    await expect(refused).toHaveAttribute('data-playback', 'blocked');
    await expect(refused).toBeEnabled();
    await expect(refused).toHaveAccessibleName(/Male key — /);
    await expect(card.getByTestId('song-versions')).toContainText('Choose the version to sing');
    await refused.click();
    await expect(card).toHaveAttribute('data-video-id', 'fxversion04');
    await expect(card.getByTestId('song-blocked')).toBeVisible();
    await expect(card.getByTestId('song-open-youtube')).toBeVisible();
    // The chosen version is named once, on its chip (no second badge).
    await expect(card.getByTestId('song-version-badge')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('karaoke videos come first, then lyrics videos, official videos and the rest [F-M02-05]', async ({ page }) => {
    await page.goto('/en/');
    await search(page, 'neon skyline');
    const kinds = await page.getByTestId('search-result').evaluateAll((items) => items.map((item) => item.getAttribute('data-kind')));
    const order = ['karaoke', 'lyrics', 'official_mv', 'other'];
    expect(new Set(kinds)).toEqual(new Set(order));
    expect(kinds).toEqual([...kinds].sort((a, b) => order.indexOf(a!) - order.indexOf(b!)));
    await expect(page.getByTestId('search-result').first()).toContainText('Karaoke');
  });

  test('operator rules change what users see [F-M02-06]', async ({ page, admin }) => {
    await page.goto('/en/');
    await search(page, 'amazing grace');
    await expect(card(page, GRACE.other)).toBeVisible();
    expect((await titles(page))[0]).toBe(GRACE.karaoke);

    await admin.setSetting('search.rules', { excludeKeywords: ['acoustic'], excludeChannels: ['Sample Karaoke Studio'], kindWeights: { karaoke: 5, lyrics: 300 } });
    await page.getByTestId('search-submit').click();
    await expect(card(page, GRACE.lyrics)).toBeVisible();
    await expect(card(page, GRACE.other)).toHaveCount(0);
    await expect(card(page, GRACE.karaoke)).toHaveCount(0);
    expect((await titles(page))[0]).toBe(GRACE.lyrics);
  });

  test('a missing provider is reported truthfully and songs can still be added by link [F-M02-07]', async ({ page }) => {
    const notConfigured = { error: { code: 'SEARCH_PROVIDER_NOT_CONFIGURED', message: 'Song search is not connected to a provider', module: 'M02', status: 503, retryable: false } };
    await page.route('**/api/search/home**', (route) => route.fulfill({ json: { country: 'US', quickSearches: [], popular: [], search: { state: 'not_configured', sample: false } } }));
    await page.route('**/api/search?**', (route) => route.fulfill({ status: 503, json: notConfigured }));
    await page.goto('/en/');
    await expect(page.getByTestId('search-not-configured')).toContainText('Search is not connected yet');
    await expect(page.getByTestId('search-sample')).toHaveCount(0);

    await (await searchBox(page)).fill('amazing grace');
    await page.getByTestId('search-input').press('Enter');
    await expect(page.getByTestId('search-error')).toHaveAttribute('data-code', 'SEARCH_PROVIDER_NOT_CONFIGURED');
    await expect(page.getByTestId('search-not-configured')).toBeVisible();
    await expect(page.getByTestId('search-result')).toHaveCount(0);

    // The alternative that is offered really works.
    await page.getByTestId('open-add-by-link').click();
    await expect(page.getByTestId('link-input')).toBeFocused();
    await page.getByTestId('link-input').fill('https://youtu.be/BLOCKEDauto');
    await page.getByTestId('link-submit').click();
    await expect(page.getByTestId('link-video').getByTestId('song-title')).toHaveText(PLAYER_TEST.autoplayBlocked);
  });

  test('while YouTube cannot be asked, an answer from the reviewed lists is shown with a note that some songs may be missing [F-M02-16]', async ({ page }) => {
    await page.goto('/en/');
    // The server answers from its reviewed lists: the real answer, marked partial as the server does
    // then (the server side is covered by the integration test of the same requirement).
    await page.route('**/api/search?**', async (route) => {
      const answer = (await (await route.fetch()).json()) as Record<string, unknown>;
      await route.fulfill({ json: { ...answer, partial: true } });
    });
    await (await searchBox(page)).fill('amazing grace');
    await page.getByTestId('search-input').press('Enter');
    await expect(page.getByTestId('search-partial')).toContainText('Some results may be missing');
    await expect(card(page, GRACE.karaoke)).toBeVisible();
    await expect(page.getByTestId('search-error')).toHaveCount(0);
    // A complete answer takes the note away.
    await page.unroute('**/api/search?**');
    await page.getByTestId('search-submit').click();
    await expect(card(page, GRACE.karaoke)).toBeVisible();
    await expect(page.getByTestId('search-partial')).toHaveCount(0);
  });

  test('an exhausted quota and a network failure are explained, and a retry works [F-M02-07][S20]', async ({ page }) => {
    await page.goto('/en/');
    const quota = { error: { code: 'SEARCH_QUOTA_EXCEEDED', message: 'The daily search quota is used up', module: 'M02', status: 503, retryable: false } };
    await page.route('**/api/search?**', (route) => route.fulfill({ status: 503, json: quota }));
    await (await searchBox(page)).fill('amazing grace');
    await page.getByTestId('search-input').press('Enter');
    await expect(page.getByTestId('search-quota')).toContainText('daily search limit');
    await page.unroute('**/api/search?**');

    await page.route('**/api/search?**', (route) => route.abort('connectionrefused'));
    await page.getByTestId('search-submit').click();
    await expect(page.getByTestId('search-error')).toHaveAttribute('data-code', 'NETWORK_ERROR');
    // The cause is named: the server could not be reached (not "no results") [F-M02-15].
    await expect(page.getByTestId('search-error')).toContainText("Can't reach the noraebang server");
    await page.unroute('**/api/search?**');
    await page.getByTestId('search-retry').click();
    await expect(card(page, GRACE.karaoke)).toBeVisible();
    await expect(page.getByTestId('search-quota')).toHaveCount(0);
  });

  test('a start screen answer that arrives after a failed search does not hide why it failed [F-M02-07][F-M02-15]', async ({ page, pageErrors }) => {
    // The start screen (asked for when the page opens) is held back until the search has failed.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/search/home**', async (route) => {
      await held;
      await route.continue();
    });
    const homeAnswered = page.waitForResponse('**/api/search/home**');
    const quota = { error: { code: 'SEARCH_QUOTA_EXCEEDED', message: 'The daily search quota is used up', module: 'M02', status: 503, retryable: false } };
    await page.route('**/api/search?**', (route) => route.fulfill({ status: 503, json: quota }));
    await page.goto('/en/');
    await (await searchBox(page)).fill('amazing grace');
    await page.getByTestId('search-input').press('Enter');
    await expect(page.getByTestId('search-quota')).toContainText('daily search limit');
    // The older answer ("search works") arrives now: the quota notice stays.
    release();
    await homeAnswered;
    // Back to the start screen: its suggestions arrived, and the notice is still there.
    await page.getByTestId('search-clear').click();
    await expect(page.getByTestId('quick-search').first()).toBeVisible();
    await expect(page.getByTestId('search-quota')).toContainText('daily search limit');
    expect(pageErrors).toEqual([]);
  });

  test('a song can be added by YouTube link or video id [F-M02-08]', async ({ page }) => {
    await page.goto('/en/');
    // Not a link: explained next to the field, nothing is looked up.
    await page.getByTestId('link-input').fill('definitely not a link');
    await page.getByTestId('link-submit').click();
    await expect(page.getByTestId('add-by-link').getByRole('alert')).toContainText("doesn't look like a YouTube link");
    await expect(page.getByTestId('link-result')).toHaveCount(0);

    // A bare id in the "add by link" field.
    await page.getByTestId('link-input').fill('fxnolength1');
    await page.getByTestId('link-submit').click();
    await expect(page.getByTestId('link-video').getByTestId('song-title')).toHaveText(PLAYER_TEST.unknownLength);
    await page.getByTestId('link-video').getByTestId('reserve').click();
    await expectPlaying(page, PLAYER_TEST.unknownLength);

    // A pasted address in the main search box is looked up as a link, not searched as text.
    await (await searchBox(page)).fill('https://www.youtube.com/watch?v=BLOCKEDauto&t=10s');
    await page.getByTestId('search-submit').click();
    await expect(page.getByTestId('link-video').getByTestId('song-title')).toHaveText(PLAYER_TEST.autoplayBlocked);
    await page.getByTestId('link-video').getByTestId('reserve').click();
    await expect(queueTitles(page)).resolves.toEqual([PLAYER_TEST.autoplayBlocked]);

    // Videos that cannot be played here are refused with the reason; unknown ids are reported.
    await page.getByTestId('link-input').fill('https://youtu.be/fxnoembed01');
    await page.getByTestId('link-submit').click();
    await expect(page.getByTestId('link-unplayable')).toContainText("doesn't allow this video to be played outside YouTube");
    await expect(page.getByTestId('link-video')).toHaveCount(0);
    await page.getByTestId('link-input').fill('https://youtu.be/zzzzzzzzzzz');
    await page.getByTestId('link-submit').click();
    await expect(page.getByTestId('link-error')).toContainText("doesn't exist or is private");
  });

  test('a link still works when the server cannot check it; the player supplies the title [F-M02-08][S20]', async ({ page }) => {
    await page.goto('/en/');
    await page.route('**/api/videos/**', (route) => route.abort('connectionrefused'));
    await page.getByTestId('link-input').fill('https://youtu.be/abcdefghijk');
    await page.getByTestId('link-submit').click();
    const found = page.getByTestId('link-video');
    await expect(found.getByTestId('song-title')).toHaveText('YouTube video (abcdefghijk)');
    await expect(page.getByTestId('link-unverified')).toBeVisible();
    await found.getByTestId('play-now').click();
    // Once it plays, the title reported by the player replaces the placeholder — also after a reload.
    await expectPlaying(page, 'Fake video abcdefghijk');
    await page.reload();
    await expect(nowPlaying(page)).toHaveText('Fake video abcdefghijk');
  });

  test('the start screen offers quick searches and popular songs [F-M02-09]', async ({ page }) => {
    await page.goto('/en/');
    await expect(page.getByTestId('quick-search').first()).toBeVisible();
    expect(await page.getByTestId('popular-song').count()).toBeGreaterThan(2);

    const quick = (await page.getByTestId('quick-search').first().textContent())!.trim();
    await page.getByTestId('quick-search').first().click();
    await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', quick);
    await expect(page.getByTestId('search-input')).toHaveValue(quick);

    // Back to the recommendations, then look for the karaoke version of a popular song.
    await page.getByTestId('search-back').click();
    const popular = page.getByTestId('popular-song').filter({ hasText: 'Aurora Lane - Neon Skyline (Official Video)' });
    await popular.getByTestId('find-karaoke').click();
    await expect(page.getByTestId('search-result').first()).toHaveAttribute('data-kind', 'karaoke');
    await expect(page.getByTestId('search-result').first().getByTestId('song-title')).toContainText('Neon Skyline');
  });

  test('brand names are disclosed as search keywords only, and sample data is labelled [F-M02-11]', async ({ page }) => {
    await page.goto('/ko/');
    await expect(page.getByTestId('keywords-notice')).toContainText('브랜드명은 검색어로만 사용됩니다');
    await expect(page.getByTestId('keywords-notice')).toContainText('데이터베이스와 연결되어 있지 않습니다');
    // The automated tests run on the sample catalog, and the screen says so.
    await expect(page.getByTestId('search-sample')).toContainText('실제 YouTube 검색 결과가 아닙니다');
  });

  test('the search country can be changed next to the results and only re-orders them [F-M01-02]', async ({ page }) => {
    await page.goto('/en/');
    const requests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/search?')) requests.push(new URL(request.url()).searchParams.get('country') ?? '');
    });
    await search(page, 'arirang');
    await expect(card(page, '아리랑 - 민요 (노래방 반주)')).toBeVisible();
    await page.getByTestId('search-country').selectOption('KR');
    await expect.poll(() => requests).toEqual(['US', 'KR']);
    // Still the Korean song — the country is a preference, never a filter.
    await expect(card(page, '아리랑 - 민요 (노래방 반주)')).toBeVisible();
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('settings-country')).toHaveValue('KR');
  });

  test('search can be switched off by the operator without breaking the rest [F-M14-03]', async ({ page, admin }) => {
    await admin.setSetting('features', { search: false });
    await page.goto('/en/');
    await expect(page.getByTestId('search-off')).toBeVisible();
    await expect(page.getByTestId('quick-search')).toHaveCount(0);
    await expect(page.getByTestId('search-input')).toHaveAttribute('placeholder', 'Paste a YouTube link');
    await (await searchBox(page)).fill('fxnolength1');
    await page.getByTestId('search-submit').click();
    await page.getByTestId('link-video').getByTestId('play-now').click();
    await expectPlaying(page, PLAYER_TEST.unknownLength);
  });
});

test.describe('playback [M03]', () => {
  test('plays and pauses with the official player [F-M03-01][S07]', async ({ page, pageErrors }) => {
    await page.goto('/en/');
    const scripts: string[] = [];
    page.on('request', (request) => {
      if (request.resourceType() === 'script' && /youtube/.test(request.url())) scripts.push(request.url());
    });
    await expect(page.getByTestId('player-empty')).toBeVisible();
    await search(page, 'amazing grace');
    await card(page, GRACE.karaoke).getByTestId('play-now').click();
    await expectPlaying(page, GRACE.karaoke);
    // The official IFrame Player API script, loaded only once a song is played.
    expect(scripts).toEqual(['https://www.youtube.com/iframe_api']);
    await expect(page.getByTestId('fake-youtube-player')).toHaveAttribute('data-state', '1');
    const videoId = await card(page, GRACE.karaoke).getAttribute('data-video-id');
    expect((await fakePlayerState(page))?.videoId).toBe(videoId);

    await page.getByTestId('player-toggle').click();
    await expect(status(page)).toHaveAttribute('data-status', 'paused');
    await expect(page.getByTestId('fake-youtube-player')).toHaveAttribute('data-state', '2');
    await expect(page.getByTestId('player-toggle')).toHaveAccessibleName('Play');
    await page.getByTestId('player-toggle').click();
    await expect(status(page)).toHaveAttribute('data-status', 'playing');
    await expect(page.getByTestId('player-toggle')).toHaveAccessibleName('Pause');

    // "Restart" goes back to the beginning.
    await page.evaluate(() => (window as unknown as { __gkFakeYT: { seek: (s: number) => void } }).__gkFakeYT.seek(6));
    await page.getByTestId('player-restart').click();
    expect((await fakePlayerState(page))!.time).toBeLessThan(3);
    expect(pageErrors).toEqual([]);
  });

  test('when a song ends the next reserved song starts by itself [F-M03-02][S08]', async ({ page }) => {
    await startSession(page);
    await expect(page.getByTestId('up-next')).toContainText(GRACE.instrumental);
    await finishFakeVideo(page);
    await expectPlaying(page, GRACE.instrumental);
    await expect(queueTitles(page)).resolves.toEqual([GRACE.lyrics, GRACE.other]);
    // The fake video is 8 seconds long: this time it ends on its own.
    await expect(nowPlaying(page)).toHaveText(GRACE.lyrics, { timeout: 15_000 });
    await expect(status(page)).toHaveAttribute('data-status', 'playing');
    // One player is reused from song to song.
    expect((await fakePlayerState(page))!.players).toBe(1);
  });

  test('a video that cannot be played is explained and skipped [F-M03-03][S20]', async ({ page }) => {
    await page.goto('/en/');
    await search(page, 'player test');
    await card(page, PLAYER_TEST.removed).getByTestId('play-now').click();
    await card(page, PLAYER_TEST.embedBlocked).getByTestId('reserve').click();
    await card(page, PLAYER_TEST.unknownLength).getByTestId('reserve').click();

    // Removed video: reason, countdown, a link to YouTube and a manual skip.
    await expect(page.getByTestId('player-error-reason')).toHaveAttribute('data-code', 'PLAYER_VIDEO_NOT_FOUND');
    await expect(page.getByTestId('player-error')).toContainText('The video was removed or is private.');
    await expect(page.getByTestId('player-error-countdown')).toContainText('Skipping to the next song');
    await expect(page.getByTestId('player-error-open')).toHaveAttribute('href', 'https://www.youtube.com/watch?v=ERR100notfd');
    await expect(status(page)).toHaveAttribute('data-status', 'error');
    await page.getByTestId('player-error-skip').click();

    // Embedding not allowed / not available in this region: the video still plays on YouTube itself, so
    // nothing moves on by itself — the visitor opens it there or skips it.
    await expect(nowPlaying(page)).toHaveText(PLAYER_TEST.embedBlocked);
    await expect(page.getByTestId('player-error-reason')).toHaveAttribute('data-code', 'PLAYER_EMBED_BLOCKED');
    await expect(page.getByTestId('player-error')).toContainText("isn't available in your region");
    await expect(page.getByTestId('player-external-offer')).toContainText('open it on YouTube');
    await expect(page.getByTestId('player-error-open')).toHaveAttribute('href', 'https://www.youtube.com/watch?v=ERR150embed');
    await expect(page.getByTestId('player-error-countdown')).toHaveCount(0);
    await page.waitForTimeout(6000);
    await expect(nowPlaying(page)).toHaveText(PLAYER_TEST.embedBlocked);
    await page.getByTestId('player-error-skip').click();
    await expectPlaying(page, PLAYER_TEST.unknownLength);
    await expect(page.getByTestId('player-error')).toHaveCount(0);
  });

  test('the countdown can be stopped, and an unplayable last song ends on the finished screen [F-M03-03]', async ({ page }) => {
    await page.goto('/en/');
    await search(page, 'player test');
    await card(page, PLAYER_TEST.removed).getByTestId('play-now').click();
    await page.getByTestId('player-error-stay').click();
    await expect(page.getByTestId('player-error-countdown')).toHaveCount(0);
    await page.waitForTimeout(6000);
    await expect(nowPlaying(page)).toHaveText(PLAYER_TEST.removed);
    await page.getByTestId('player-error-skip').click();
    await expect(page.getByTestId('player-finished')).toBeVisible();
  });

  test('when autoplay is blocked a clear play button starts the song [F-M03-04]', async ({ page }) => {
    await page.goto('/en/');
    await search(page, 'player test');
    await card(page, PLAYER_TEST.autoplayBlocked).getByTestId('play-now').click();
    await expect(status(page)).toHaveAttribute('data-status', 'loading');
    await expect(page.getByTestId('autoplay-blocked')).toContainText('blocked automatic playback');
    await expect(status(page)).toHaveAttribute('data-status', 'blocked');
    // The button is outside the video: nothing is drawn over the player.
    const frame = (await page.getByTestId('player-frame').boundingBox())!;
    const button = (await page.getByTestId('tap-to-play').boundingBox())!;
    expect(button.y).toBeGreaterThanOrEqual(frame.y + frame.height - 1);
    await page.getByTestId('tap-to-play').click();
    await expectPlaying(page, PLAYER_TEST.autoplayBlocked);
    await expect(page.getByTestId('autoplay-blocked')).toHaveCount(0);
  });

  test('the player fits the screen and nothing covers it [F-M03-05]', async ({ page }) => {
    for (const viewport of [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      { width: 844, height: 390 },
      { width: 820, height: 1180 },
      { width: 1366, height: 800 },
      { width: 1920, height: 1080 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto('/en/');
      await page.evaluate(() => localStorage.clear());
      await page.reload();
      await search(page, 'amazing grace');
      await card(page, GRACE.karaoke).getByTestId('play-now').click();
      await expectPlaying(page, GRACE.karaoke);
      await card(page, GRACE.lyrics).getByTestId('reserve').click();
      await expect(page.getByTestId('toast').first()).toBeVisible();
      const label = `${viewport.width}×${viewport.height}`;
      const check = await page.evaluate(() => {
        window.scrollTo(0, 0);
        const frame = document.querySelector('[data-testid="player-frame"]')!;
        frame.scrollIntoView({ block: 'nearest' });
        const rect = frame.getBoundingClientRect();
        const host = document.querySelector('[data-player-host]')!;
        // Sample a grid of points: every one must belong to the player itself.
        const covered: string[] = [];
        for (const fx of [0.05, 0.5, 0.95]) {
          for (const fy of [0.05, 0.5, 0.95]) {
            const top = document.elementFromPoint(rect.left + rect.width * fx, rect.top + rect.height * fy);
            if (!top || !host.contains(top)) covered.push(`${fx},${fy}:${top?.getAttribute('data-testid') ?? top?.tagName}`);
          }
        }
        return { width: rect.width, height: rect.height, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, covered, vw: window.innerWidth, vh: window.innerHeight };
      });
      // YouTube requires at least 200 × 200 px for an embedded player.
      expect(check.width, label).toBeGreaterThanOrEqual(200);
      expect(check.height, label).toBeGreaterThanOrEqual(200);
      expect(check.left, label).toBeGreaterThanOrEqual(0);
      expect(check.right, label).toBeLessThanOrEqual(check.vw);
      expect(check.top, label).toBeGreaterThanOrEqual(0);
      expect(check.bottom, label).toBeLessThanOrEqual(check.vh);
      expect(check.covered, label).toEqual([]);
      expect(await horizontalOverflow(page), label).toBeLessThanOrEqual(0);
    }
  });

  test('on a phone the video stays on screen while the lists scroll [F-M03-05]', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await startSession(page);
    await page.evaluate(() => window.scrollTo(0, 2000));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
    const frame = (await page.getByTestId('player-frame').boundingBox())!;
    expect(Math.abs(frame.y)).toBeLessThan(1);
    // The controls stay reachable too, and the tabs switch the panel below the video.
    await expect(page.getByTestId('player-next')).toBeInViewport();
    await page.getByTestId('nav-queue').click();
    await expect(page.getByTestId('queue-item').first()).toBeVisible();
    await expect(page.getByTestId('search-panel')).toBeHidden();
    await expect(page.getByTestId('nav-queue-badge')).toHaveText('3');
    await expect(page.getByTestId('player-frame')).toBeInViewport();
  });

  test('notices and their buttons stay reachable on a small phone [F-M03-05]', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/en/');
    await search(page, 'player test');
    await card(page, PLAYER_TEST.removed).getByTestId('play-now').click();
    await expect(page.getByTestId('player-error')).toBeVisible();
    await page.getByTestId('player-error-stay').click();
    // A trial click scrolls to the button and fails if something (e.g. the bottom tabs) covers it.
    for (const id of ['player-next', 'player-error-skip', 'player-error-open']) await page.getByTestId(id).click({ trial: true });
    await page.getByTestId('player-error-skip').click();
    await expect(page.getByTestId('player-finished')).toBeVisible();

    await card(page, PLAYER_TEST.autoplayBlocked).getByTestId('play-now').click();
    await expect(page.getByTestId('autoplay-blocked')).toBeVisible();
    await page.getByTestId('tap-to-play').click();
    await expectPlaying(page, PLAYER_TEST.autoplayBlocked);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });

  test('a player that cannot be loaded is explained and can be retried [F-M03-06][S20]', async ({ page, admin }) => {
    await page.goto('/en/');
    await page.route(/youtube\.com\/iframe_api/, (route) => route.abort('connectionrefused'));
    await search(page, 'amazing grace');
    await card(page, GRACE.karaoke).getByTestId('play-now').click();
    await card(page, GRACE.lyrics).getByTestId('reserve').click();
    await expect(page.getByTestId('player-error-reason')).toHaveAttribute('data-code', 'PLAYER_API_LOAD_FAILED');
    await expect(page.getByTestId('player-error')).toContainText('The YouTube player could not be loaded');
    // Not this video's fault: the song is kept, not skipped.
    await expect(page.getByTestId('player-error-countdown')).toHaveCount(0);
    await page.getByTestId('player-retry').click();
    await expect(page.getByTestId('player-error')).toBeVisible();
    await expect(nowPlaying(page)).toHaveText(GRACE.karaoke);

    await page.unroute(/youtube\.com\/iframe_api/);
    await page.getByTestId('player-retry').click();
    await expectPlaying(page, GRACE.karaoke);
    await expect(page.getByTestId('player-error')).toHaveCount(0);
    await expect(queueTitles(page)).resolves.toEqual([GRACE.lyrics]);
    // The operator sees that browsers could not load the player.
    await expect
      .poll(async () => {
        const { entries } = await admin.get<{ entries: Array<{ code: string; module: string }> }>('/errors?limit=20');
        return entries.some((entry) => entry.code === 'PLAYER_API_LOAD_FAILED' && entry.module === 'M03');
      })
      .toBe(true);
  });
});

test.describe('reservation queue [M04]', () => {
  test('songs are reserved and reservations cancelled [F-M04-01][S05]', async ({ page }) => {
    await page.goto('/en/');
    await expect(page.getByTestId('queue-empty')).toBeVisible();
    await search(page, 'amazing grace');
    // The first reservation starts right away because nothing is playing.
    await card(page, GRACE.karaoke).getByTestId('reserve').click();
    await expectPlaying(page, GRACE.karaoke);
    await expect(page.getByTestId('queue-count')).toHaveAttribute('data-count', '0');

    await card(page, GRACE.lyrics).getByTestId('reserve').click();
    await expect(page.getByTestId('toast').filter({ hasText: 'Reserved' })).toContainText(GRACE.lyrics);
    await card(page, GRACE.other).getByTestId('reserve').click();
    await expect(queueTitles(page)).resolves.toEqual([GRACE.lyrics, GRACE.other]);
    await expect(page.getByTestId('queue-count')).toHaveAttribute('data-count', '2');

    await page.getByTestId('queue-item').first().getByTestId('queue-remove').click();
    await expect(queueTitles(page)).resolves.toEqual([GRACE.other]);
    await expect(page.getByTestId('toast').filter({ hasText: 'Reservation cancelled' })).toContainText(GRACE.lyrics);
    // Undo puts the song back where it was.
    await page.getByTestId('toast').filter({ hasText: 'Reservation cancelled' }).getByTestId('toast-action').click();
    await expect.poll(() => queueTitles(page)).toEqual([GRACE.lyrics, GRACE.other]);
    await page.getByTestId('queue-item').first().getByTestId('queue-remove').click();
    await expect.poll(() => queueTitles(page)).toEqual([GRACE.other]);
    // The song on screen is not affected.
    await expectPlaying(page, GRACE.karaoke);
  });

  test('the order can be changed, a song moved to the front or played at once [F-M04-02][F-M04-10][S06]', async ({ page }) => {
    await startSession(page);
    const item = (title: string) => page.getByTestId('queue-item').filter({ has: page.getByTestId('queue-title').getByText(title, { exact: true }) });
    await expect(queueTitles(page)).resolves.toEqual([GRACE.instrumental, GRACE.lyrics, GRACE.other]);
    await expect(item(GRACE.instrumental).getByTestId('queue-up')).toBeDisabled();
    await expect(item(GRACE.other).getByTestId('queue-down')).toBeDisabled();

    await item(GRACE.instrumental).getByTestId('queue-down').click();
    await expect(queueTitles(page)).resolves.toEqual([GRACE.lyrics, GRACE.instrumental, GRACE.other]);
    await item(GRACE.other).getByTestId('queue-up').click();
    await expect(queueTitles(page)).resolves.toEqual([GRACE.lyrics, GRACE.other, GRACE.instrumental]);
    await item(GRACE.instrumental).getByTestId('queue-play-next').click();
    await expect(queueTitles(page)).resolves.toEqual([GRACE.instrumental, GRACE.lyrics, GRACE.other]);
    await expect(page.getByTestId('queue-order')).toHaveText(['1', '2', '3']);

    // "Play this song now" takes it out of the line; the song that was on screen waits first
    // again (a mistaken tap loses nothing) and the page says so; the rest keeps its order.
    await item(GRACE.other).getByTestId('queue-jump').click();
    await expectPlaying(page, GRACE.other);
    await expect(queueTitles(page)).resolves.toEqual([GRACE.karaoke, GRACE.instrumental, GRACE.lyrics]);
    await expect(page.getByTestId('toast').filter({ hasText: GRACE.karaoke })).toBeVisible();

    // "Next" pressed by mistake: the message offers to sing the skipped song again, and nothing is lost.
    await page.getByTestId('player-next').click();
    await expectPlaying(page, GRACE.karaoke);
    const skipped = page.getByTestId('toast').filter({ hasText: `Skipped: ${GRACE.other}` });
    await skipped.getByTestId('toast-action').click();
    await expectPlaying(page, GRACE.other);
    await expect(queueTitles(page)).resolves.toEqual([GRACE.karaoke, GRACE.instrumental, GRACE.lyrics]);
  });

  test('all reservations can be removed after a confirmation [F-M04-03]', async ({ page }) => {
    await startSession(page);
    await page.getByTestId('queue-clear').click();
    await expect(page.getByTestId('queue-clear-confirm')).toBeVisible();
    await expect(page.getByTestId('queue-item')).toHaveCount(3);
    await page.getByTestId('queue-clear-yes').click();
    await expect(page.getByTestId('queue-item')).toHaveCount(0);
    await expect(page.getByTestId('queue-empty')).toBeVisible();
    await expect(page.getByTestId('queue-clear')).toHaveCount(0);
    // The current song keeps playing.
    await expectPlaying(page, GRACE.karaoke);
  });

  test('the current song is shown apart from the waiting songs, each with its details [F-M04-04]', async ({ page }) => {
    await page.goto('/en/');
    await page.getByTestId('open-settings').click();
    await page.getByTestId('settings-nickname').fill('Minjun');
    await page.getByTestId('settings-nickname').blur();
    await page.keyboard.press('Escape');
    await search(page, 'amazing grace');
    await card(page, GRACE.karaoke).getByTestId('play-now').click();
    await card(page, GRACE.lyrics).getByTestId('reserve').click();
    await card(page, GRACE.other).getByTestId('reserve').click();

    const current = page.getByTestId('queue-current');
    await expect(current).toContainText('Playing');
    await expect(current).toContainText(GRACE.karaoke);
    await expect(current).toContainText('by Minjun');
    await expect(page.getByTestId('queue-list').getByTestId('queue-item')).toHaveCount(2);
    await expect(page.getByTestId('queue-list')).not.toContainText(GRACE.karaoke);

    const first = page.getByTestId('queue-item').first();
    await expect(first.getByTestId('queue-order')).toHaveText('1');
    await expect(first.getByTestId('queue-title')).toHaveText(GRACE.lyrics);
    // Artist, length and who reserved it.
    await expect(first.getByTestId('queue-byline')).toHaveText('Traditional · 3:44 · by Minjun');
    await expect(first).toHaveAttribute('data-video-id', /^[\w-]{11}$/);
    await expect(page.getByTestId('queue-total')).toHaveText('Total 7:59');
    await expect(page.getByTestId('now-playing')).toContainText('by Minjun');
  });

  test('duplicate reservations follow the queue setting [F-M04-05]', async ({ page }) => {
    await page.goto('/en/');
    await search(page, 'amazing grace');
    await card(page, GRACE.karaoke).getByTestId('play-now').click();
    await card(page, GRACE.lyrics).getByTestId('reserve').click();
    await expect(page.getByTestId('queue-item')).toHaveCount(1);

    // Not allowed by default: neither the waiting song nor the one on screen can be reserved again.
    await card(page, GRACE.lyrics).getByTestId('reserve').click();
    await expect(page.getByTestId('toast').filter({ hasText: 'already reserved' })).toBeVisible();
    await card(page, GRACE.karaoke).getByTestId('reserve').click();
    await expect(page.getByTestId('queue-item')).toHaveCount(1);

    await page.getByTestId('queue-allow-duplicates').click();
    await expect(page.getByTestId('queue-allow-duplicates')).toHaveAttribute('aria-checked', 'true');
    await card(page, GRACE.lyrics).getByTestId('reserve').click();
    await expect(queueTitles(page)).resolves.toEqual([GRACE.lyrics, GRACE.lyrics]);
    // The setting is part of the saved session.
    await page.reload();
    await expect(page.getByTestId('queue-allow-duplicates')).toHaveAttribute('aria-checked', 'true');
  });

  test('the queue and the playback position survive a reload [F-M04-06]', async ({ page }) => {
    await page.clock.install();
    // The sample song is 3:48 long; the test double plays 8 seconds unless told otherwise.
    await presetFakeYouTube(page, { defaultDuration: 228 });
    await startSession(page);
    await page.getByTestId('queue-item').first().getByTestId('queue-down').click();
    const before = await queueTitles(page);
    expect(before).toEqual([GRACE.lyrics, GRACE.instrumental, GRACE.other]);
    // Let the song play for a while (every timer fires in order, like real time passing).
    await page.clock.runFor(27_000);
    await expect.poll(async () => (await fakePlayerState(page))!.time).toBeGreaterThan(20);

    await page.reload();
    await expect(nowPlaying(page)).toHaveText(GRACE.karaoke);
    await expect(queueTitles(page)).resolves.toEqual(before);
    await expect(status(page)).toHaveAttribute('data-status', 'playing');
    // It continues where it was (saved every 5 seconds), not from the beginning.
    expect((await fakePlayerState(page))!.time).toBeGreaterThanOrEqual(20);
    await expect(page.getByTestId('queue-order')).toHaveText(['1', '2', '3']);
  });

  test('opening the app again starts on home: the last song waits first in line, one tap plays it [F-M04-06]', async ({ page, context }) => {
    await startSession(page);
    const waiting = await queueTitles(page);
    const stored = (tab: Page) => tab.evaluate(() => [localStorage.getItem('gk.session.v1'), localStorage.getItem('gk.session.pos.v1')]);
    const saved = await stored(page);
    await page.close();
    const errors: string[] = [];

    // A new launch of the app from its icon: a new tab of the same browser, starting at the language landing page.
    const app = await context.newPage();
    app.on('pageerror', (error) => errors.push(error.message));
    await installFakeYouTube(app);
    await app.goto('/');
    await expect(app).toHaveURL(/\/en\/$/);
    await expect(app.getByTestId('home-continue')).toContainText(GRACE.karaoke);
    await expect(app.getByTestId('player-panel')).toHaveCount(0);
    await expect(app.getByTestId('now-playing-title')).toHaveCount(0);
    // Waiting on home changed nothing saved: the queue and the place in the song are as they were.
    expect(await stored(app)).toEqual(saved);

    await app.getByTestId('home-continue-play').click();
    await expect(app.getByTestId('now-playing-title')).toHaveText(GRACE.karaoke);
    await expect(app.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await expect(queueTitles(app)).resolves.toEqual(waiting);
    await expect(app.getByTestId('home-continue-play')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('damaged saved data starts an empty queue instead of breaking the page [F-M17-05]', async ({ page, pageErrors }) => {
    await page.goto('/en/');
    await page.evaluate(() => {
      localStorage.setItem('gk.session.v1', '{"v":1,"savedAt":' + Date.now() + ',"queue":{"current":{"id":"<script>","video":42},"items":"nope","phase":"playing"}}');
      localStorage.setItem('gk.session.pos.v1', '[1,2');
      localStorage.setItem('gk.favorites.v1', '{"not":"a list"}');
      localStorage.setItem('gk.history.v1', '[{"videoId":"../../etc","title":"x"}]');
    });
    await page.reload();
    await expect(page.getByTestId('player-empty')).toBeVisible();
    await expect(page.getByTestId('queue-empty')).toBeVisible();
    await search(page, 'amazing grace');
    await card(page, GRACE.karaoke).getByTestId('play-now').click();
    await expectPlaying(page, GRACE.karaoke);
    expect(pageErrors).toEqual([]);
  });

  test('a session left for a long time starts fresh [F-M04-06]', async ({ page }) => {
    await startSession(page);
    await page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('gk.session.v1')!);
      stored.savedAt = Date.now() - 13 * 60 * 60 * 1000;
      localStorage.setItem('gk.session.v1', JSON.stringify(stored));
    });
    await page.reload();
    await expect(page.getByTestId('player-empty')).toBeVisible();
    await expect(page.getByTestId('queue-item')).toHaveCount(0);
  });

  test('after the last song the finished screen leads back to search [F-M04-07]', async ({ page }) => {
    await page.goto('/en/');
    await search(page, 'amazing grace');
    await card(page, GRACE.karaoke).getByTestId('play-now').click();
    await expectPlaying(page, GRACE.karaoke);
    await finishFakeVideo(page);
    await expect(page.getByTestId('player-finished')).toContainText('All songs finished');
    await expect(page.getByTestId('player-finished')).toContainText('Search for the next song');
    await expect(page.getByTestId('stage')).toHaveAttribute('data-phase', 'finished');
    // The player is gone — nothing keeps playing in the background.
    await expect(page.getByTestId('player-frame')).toHaveCount(0);
    expect(await fakePlayerState(page)).toBeNull();

    await page.getByTestId('finished-search').click();
    await expect(page.getByTestId('search-input')).toBeFocused();
    await card(page, GRACE.lyrics).getByTestId('reserve').click();
    await expectPlaying(page, GRACE.lyrics);
    await expect(page.getByTestId('player-finished')).toHaveCount(0);
  });

  test('"next song" skips the current song [F-M04-09][S08]', async ({ page }) => {
    await startSession(page);
    await page.getByTestId('player-next').click();
    await expectPlaying(page, GRACE.instrumental);
    await expect(queueTitles(page)).resolves.toEqual([GRACE.lyrics, GRACE.other]);
    await page.getByTestId('player-next').click();
    await page.getByTestId('player-next').click();
    await expectPlaying(page, GRACE.other);
    // Skipping the last song ends the session.
    await page.getByTestId('player-next').click();
    await expect(page.getByTestId('player-finished')).toBeVisible();
  });

  test('two tabs of the same browser share one queue [F-M04-06]', async ({ page, context }) => {
    await startSession(page);
    const second = await context.newPage();
    await installFakeYouTube(second);
    await second.goto('/en/');
    // Opened afresh, the second tab starts on home with the song first in line (D-097); the first keeps playing.
    await expect(second.getByTestId('home-continue')).toContainText(GRACE.karaoke);
    await expect(second.getByTestId('queue-item')).toHaveCount(3);
    await expectPlaying(page, GRACE.karaoke);
    // A change made in one tab appears in the other.
    await second.getByTestId('queue-item').first().getByTestId('queue-remove').click();
    await expect(page.getByTestId('queue-item')).toHaveCount(2);
    await expect(queueTitles(page)).resolves.toEqual([GRACE.lyrics, GRACE.other]);
    await second.close();
  });
});

test.describe('favorites and history [M17]', () => {
  test('favorites are kept in the browser and can be played or removed [F-M17-02]', async ({ page }) => {
    await page.goto('/en/');
    await search(page, 'amazing grace');
    await card(page, GRACE.lyrics).getByTestId('favorite-toggle').click();
    await expect(card(page, GRACE.lyrics).getByTestId('favorite-toggle')).toHaveAttribute('aria-pressed', 'true');
    await card(page, GRACE.karaoke).getByTestId('favorite-toggle').click();

    await page.reload();
    await page.getByTestId('browse-switch').locator('[data-value="library"]').click();
    await expect(titles(page, 'library-song')).resolves.toEqual([GRACE.karaoke, GRACE.lyrics]);
    await card(page, GRACE.lyrics, 'library-song').getByTestId('play-now').click();
    await expectPlaying(page, GRACE.lyrics);
    // The star of the current song shows the same state.
    await expect(page.getByTestId('now-playing').getByTestId('favorite-toggle')).toHaveAttribute('aria-pressed', 'true');

    await card(page, GRACE.lyrics, 'library-song').getByTestId('favorite-toggle').click();
    await expect(titles(page, 'library-song')).resolves.toEqual([GRACE.karaoke]);
    await page.getByTestId('library-clear-favorites').click();
    await page.getByTestId('library-clear-favorites-yes').click();
    await expect(page.getByTestId('library-empty')).toContainText('No favorites yet');
    expect(await page.evaluate(() => localStorage.getItem('gk.favorites.v1'))).toBeNull();
  });

  test('played songs and searches are remembered and can be cleared [F-M17-03]', async ({ page }) => {
    await page.goto('/en/');
    await search(page, 'amazing grace');
    await search(page, 'neon skyline');
    await card(page, 'Aurora Lane - Neon Skyline (Karaoke Version)').getByTestId('play-now').click();
    await expectPlaying(page, 'Aurora Lane - Neon Skyline (Karaoke Version)');
    await search(page, 'amazing grace');
    await card(page, GRACE.karaoke).getByTestId('play-now').click();
    await expectPlaying(page, GRACE.karaoke);

    // Recently played: newest first, also after a reload.
    await page.reload();
    await page.getByTestId('browse-switch').locator('[data-value="library"]').click();
    await page.getByTestId('library-view').locator('[data-value="history"]').click();
    await expect(titles(page, 'library-song')).resolves.toEqual([GRACE.karaoke, 'Aurora Lane - Neon Skyline (Karaoke Version)']);

    // Recent searches on the start screen: newest first, without repeats; one tap searches again.
    await page.getByTestId('browse-switch').locator('[data-value="search"]').click();
    await expect(page.getByTestId('recent-search')).toHaveText(['amazing grace', 'neon skyline']);
    // Clearing them can be undone.
    await page.getByTestId('recent-searches-clear').click();
    await expect(page.getByTestId('recent-search')).toHaveCount(0);
    await page.getByTestId('toast').filter({ hasText: 'Cleared.' }).getByTestId('toast-action').click();
    await expect(page.getByTestId('recent-search')).toHaveText(['amazing grace', 'neon skyline']);
    await page.getByTestId('recent-search').nth(1).click();
    await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', 'neon skyline');

    // Everything can be deleted from the settings.
    await page.getByTestId('open-settings').click();
    await page.getByTestId('settings-clear-history').click();
    await page.getByTestId('settings-clear-history-yes').click();
    await expect(page.getByTestId('settings-clear-history')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByTestId('search-back').click();
    await expect(page.getByTestId('recent-search')).toHaveCount(0);
    expect(await page.evaluate(() => [localStorage.getItem('gk.history.v1'), localStorage.getItem('gk.searches.v1')])).toEqual([null, null]);
  });

  test('favorites and history can be switched off by the operator [F-M14-03]', async ({ page, admin }) => {
    await admin.setSetting('features', { favorites: false });
    await page.goto('/en/');
    await search(page, 'amazing grace');
    await expect(page.getByTestId('favorite-toggle')).toHaveCount(0);
    // The view switch no longer offers the saved songs (it stays for the other views, such as Dance Coach).
    await expect(page.getByTestId('browse-switch').locator('[data-value="search"]')).toBeVisible();
    await expect(page.getByTestId('browse-switch').locator('[data-value="library"]')).toHaveCount(0);
    await card(page, GRACE.karaoke).getByTestId('play-now').click();
    await expectPlaying(page, GRACE.karaoke);
    expect(await page.evaluate(() => [localStorage.getItem('gk.history.v1'), localStorage.getItem('gk.searches.v1')])).toEqual([null, null]);
  });
});
