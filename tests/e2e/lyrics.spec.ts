import type { Locator, Page } from '@playwright/test';
import { expect, horizontalOverflow } from '../support/e2e';
import { presetFakeYouTube } from '../support/fake-youtube';
import { test, timed } from '../support/lyrics';
import { boxOf, expectPlaying, overlap, pauseSong, playSong, search, seekTo, videoIdOf, card } from '../support/stage';

/**
 * Lyrics and pronunciation lyrics (work order §7, §8) in the production build.
 * Built-in songs are traditional songs in the public domain; timed lyrics are registered through
 * the operator API with words written for these tests. Converter output itself is checked in
 * packages/pronunciation and tests/integration/lyrics.test.ts — here the screens are.
 */

const SONG = {
  arirang: '아리랑 - 민요 (노래방 반주)',
  sakura: '【カラオケ】さくらさくら / 日本古謡',
  jasmine: '茉莉花 - 民歌 (伴奏)',
  grace: 'Traditional - Amazing Grace (Karaoke Version)',
  starlight: '별빛 정류장 - 하늘소리 (노래방 반주)',
  neon: 'Aurora Lane - Neon Skyline (Karaoke Version)',
  /** Another video of the same song: lyrics bound to the karaoke version do not apply to it. */
  neonInstrumental: 'Neon Skyline - Aurora Lane | Instrumental with Lyrics',
  /** Not a backing or lyric video: nothing in the picture shows the words. */
  neonOfficial: 'Aurora Lane - Neon Skyline (Official Video)',
};

/** Words written for these tests (the operator's own work), one line every three seconds. */
const STARLIGHT_LINES = [
  '별빛이 내리는 정류장에서',
  '마지막 버스를 기다려요',
  '주머니 속 작은 손난로처럼',
  '그대 이름을 꼭 쥐고서',
  '창밖으로 번지는 불빛들이',
  '우리 이야기를 싣고 가요',
  '내일은 조금 더 가까워질까',
  '같은 노래를 흥얼거리며',
  '천천히 달이 기울어도',
  '이 밤은 끝나지 않아요',
  '라라라 별빛 정류장',
  '라라라 그대와 나',
];
const NEON_LINES = ['Neon rivers on the avenue', 'Every window hums a different tune', 'I keep walking where the skyline glows', 'Counting satellites and radios'];

/** Requests for the lyrics of a song (not for their pronunciation). */
const LYRICS_API = /\/api\/lyrics\?/;

// The fake player's videos last 8 seconds unless told otherwise; these tests sing for longer.
test.beforeEach(async ({ page }) => {
  await presetFakeYouTube(page, { defaultDuration: 240 });
});

const panel = (page: Page): Locator => page.getByTestId('lyrics-panel');
const lines = (page: Page): Locator => page.getByTestId('lyrics-lines');
const originals = (page: Page): Locator => page.getByTestId('lyrics-line-original');
const pronunciations = (page: Page): Locator => page.getByTestId('lyrics-line-pron');
const mode = (page: Page, value: 'original' | 'pronunciation' | 'both' | 'hidden'): Locator => page.getByTestId('lyrics-mode').locator(`[data-value="${value}"]`);
const script = (page: Page, value: 'hangul' | 'latin' | 'katakana'): Locator => page.getByTestId('lyrics-target').locator(`[data-value="${value}"]`);
const activeLine = (page: Page): Locator => lines(page).locator('[data-active="true"]');

async function ready(page: Page, lyricsId?: string | RegExp): Promise<void> {
  await expect(panel(page)).toHaveAttribute('data-status', 'ready');
  if (lyricsId) await expect(panel(page)).toHaveAttribute('data-lyrics-id', lyricsId);
}

/** A computed style value of the first element a locator matches. */
const css = (locator: Locator, property: string): Promise<string> => locator.first().evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property);
const px = async (locator: Locator, property: string): Promise<number> => Number.parseFloat(await css(locator, property));

/** A color of the skin in use, as computed styles report colors ("rgb(r, g, b)"). */
async function skinColor(page: Page, token: string): Promise<string> {
  const triplet = await page.evaluate((name) => getComputedStyle(document.documentElement).getPropertyValue(`--gk-color-${name}`).trim(), token);
  return `rgb(${triplet.split(/\s+/).join(', ')})`;
}

/** Move a slider with the keyboard, as a singer would (also shows that sliders work without a pointer). */
async function nudge(slider: Locator, key: 'ArrowRight' | 'ArrowLeft', times: number): Promise<void> {
  await slider.focus();
  for (let step = 0; step < times; step += 1) await slider.press(key);
}

test.describe('lyrics panel [M05]', () => {
  test('the lyrics of the song on screen appear in a panel of their own, in four display modes [F-M05-01][F-M05-04]', async ({ page, pageErrors }) => {
    await page.goto('/en/');
    // Nothing is playing: a wide screen shows no empty lyrics box.
    await expect(panel(page)).toBeHidden();

    await playSong(page, 'arirang', SONG.arirang);
    await ready(page, 'builtin:arirang');
    // A block of its own under the video — never drawn over it.
    expect(overlap(await boxOf(page.getByTestId('player-frame')), await boxOf(panel(page)))).toBe(false);

    // Original words with their pronunciation (the default).
    await expect(panel(page)).toHaveAttribute('data-mode', 'both');
    await expect(originals(page).first()).toHaveText('아리랑 아리랑 아라리요');
    await expect(pronunciations(page).first()).toHaveText('arirang arirang arariyo');

    // No timing data for this song: plain lyrics, and the panel says so.
    await expect(panel(page)).toHaveAttribute('data-synced', 'false');
    await expect(page.getByTestId('lyrics-unsynced')).toBeVisible();
    await expect(page.getByTestId('lyrics-unsynced')).toContainText('No sync');
    await expect(activeLine(page)).toHaveCount(0);
    await expect(page.getByTestId('lyrics-offset')).toHaveCount(0);
    // Where the words come from, and why they may be shown.
    await expect(page.getByTestId('lyrics-source')).toHaveAttribute('data-rights', 'public-domain');
    await expect(page.getByTestId('lyrics-source')).toContainText('Public domain');
    await expect(page.getByTestId('lyrics-by-title')).toBeVisible();

    await mode(page, 'original').click();
    await expect(panel(page)).toHaveAttribute('data-mode', 'original');
    await expect(pronunciations(page)).toHaveCount(0);
    expect(await originals(page).count()).toBeGreaterThan(5);

    await mode(page, 'pronunciation').click();
    await expect(lines(page)).toHaveAttribute('data-mode', 'pronunciation');
    await expect(originals(page)).toHaveCount(0);
    await expect(pronunciations(page).first()).toHaveText('arirang arirang arariyo');

    // Hidden: the words go, the video keeps playing and the panel stays to bring them back.
    await mode(page, 'hidden').click();
    await expect(page.getByTestId('lyrics-hidden')).toBeVisible();
    await expect(lines(page)).toHaveCount(0);
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');

    // The choice belongs to this browser and is kept.
    await page.reload();
    await expect(panel(page)).toHaveAttribute('data-mode', 'hidden');
    await mode(page, 'both').click();
    await expect(originals(page).first()).toHaveText('아리랑 아리랑 아라리요');
    await expect(pronunciations(page).first()).toHaveText('arirang arirang arariyo');
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(pageErrors).toEqual([]);
  });

  test('with timing data the line being sung is marked and kept in view, together with its pronunciation [F-M05-03][F-M06-08]', async ({ page, lyricsAdmin, pageErrors }) => {
    await page.goto('/ko/');
    const video = await videoIdOf(page, '별빛 정류장', SONG.starlight);
    await lyricsAdmin.register({ title: '별빛 정류장', artist: '하늘소리', language: 'ko', lrc: timed(STARLIGHT_LINES), videoIds: [video] });

    await playSong(page, '별빛 정류장', SONG.starlight);
    await ready(page, /^lyr_[0-9a-f]{16}$/);
    await expect(panel(page)).toHaveAttribute('data-synced', 'true');
    await expect(page.getByTestId('lyrics-synced')).toBeVisible();
    await expect(page.getByTestId('lyrics-unsynced')).toHaveCount(0);
    // Korean words for a Korean reader need no pronunciation; a friend can ask for Latin letters.
    await expect(page.getByTestId('lyrics-support')).toHaveAttribute('data-level', 'same');
    await script(page, 'latin').click();
    await expect(pronunciations(page).first()).toHaveText('byeolbichi naerineun jeongnyujangeseo');

    await pauseSong(page);
    // Before the first line nothing is marked.
    await seekTo(page, 0.5);
    await expect(lines(page)).toHaveAttribute('data-active-index', '-1');
    await expect(activeLine(page)).toHaveCount(0);

    // Line 3 starts at 8 s and lasts until 11 s.
    await seekTo(page, 8.4);
    await expect(lines(page)).toHaveAttribute('data-active-index', '2');
    await expect(activeLine(page)).toHaveCount(1);
    await expect(activeLine(page)).toHaveAttribute('aria-current', 'true');
    // The pronunciation moves with its line: both are inside the marked line.
    await expect(activeLine(page).getByTestId('lyrics-line-original')).toHaveText('주머니 속 작은 손난로처럼');
    await expect(activeLine(page).getByTestId('lyrics-line-pron')).toHaveText('jumeoni sok jageun sonnallocheoreom');
    // The marked line stands out: bold, on its own background, in the skin's highlight color.
    expect(Number(await css(activeLine(page), 'font-weight'))).toBeGreaterThanOrEqual(700);
    const waiting = lines(page).locator('[data-line="5"]');
    await expect.poll(() => css(activeLine(page), 'color')).toBe(await skinColor(page, 'lyric-active'));
    await expect.poll(() => css(waiting, 'color')).toBe(await skinColor(page, 'lyric-inactive'));
    await expect.poll(() => css(activeLine(page), 'background-color')).toBe(await skinColor(page, 'surface-alt'));
    expect(await css(waiting, 'background-color')).not.toBe(await skinColor(page, 'surface-alt'));
    // Lines already sung are told apart from lines to come.
    await expect(lines(page).locator('[data-line="0"]')).toHaveAttribute('data-past', 'true');
    await expect(waiting).toHaveAttribute('data-past', 'false');

    // Late in the song the list has scrolled by itself: the line is inside the visible part of
    // the list, and the page (with the video) has not moved.
    await seekTo(page, 33.2);
    await expect(lines(page)).toHaveAttribute('data-active-index', '10');
    await expect(activeLine(page).getByTestId('lyrics-line-original')).toHaveText('라라라 별빛 정류장');
    const list = page.getByTestId('lyrics-lines-scroll');
    await expect
      .poll(async () => {
        const [line, frame] = [await boxOf(activeLine(page)), await boxOf(list)];
        return line.y >= frame.y - 1 && line.y + line.height <= frame.y + frame.height + 1;
      })
      .toBe(true);
    expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // Playing again, the mark moves on by itself.
    await seekTo(page, 10.2);
    await expect(lines(page)).toHaveAttribute('data-active-index', '2');
    await page.getByTestId('player-toggle').click();
    await expect(lines(page)).toHaveAttribute('data-active-index', '3');
    await expect(activeLine(page).getByTestId('lyrics-line-original')).toHaveText('그대 이름을 꼭 쥐고서');
    expect(pageErrors).toEqual([]);
  });

  test('the sync correction of a video is adjusted with two buttons and saved for that video only [F-M05-05]', async ({ page, lyricsAdmin, pageErrors }) => {
    await page.goto('/en/');
    const starlight = await videoIdOf(page, '별빛 정류장', SONG.starlight);
    const neon = await videoIdOf(page, 'neon skyline', SONG.neon);
    await lyricsAdmin.register({ title: '별빛 정류장', artist: '하늘소리', language: 'ko', lrc: timed(STARLIGHT_LINES), videoIds: [starlight] });
    await lyricsAdmin.register({ title: 'Neon Skyline', artist: 'Aurora Lane', language: 'en', lrc: timed(NEON_LINES), videoIds: [neon] });

    await playSong(page, '별빛 정류장', SONG.starlight);
    await ready(page);
    await pauseSong(page);
    const value = page.getByTestId('lyrics-offset-value');
    await expect(value).toHaveAttribute('data-seconds', '0');
    await expect(value).toHaveText('0.0s');

    // 8.4 s is line 3 (8 s). Showing the lyrics 0.5 s later puts line 2 back on.
    await seekTo(page, 8.4);
    await expect(lines(page)).toHaveAttribute('data-active-index', '2');
    await page.getByTestId('lyrics-offset-later').click();
    await expect(value).toHaveAttribute('data-seconds', '0.5');
    await expect(value).toHaveText('+0.5s');
    await expect(lines(page)).toHaveAttribute('data-active-index', '1');
    // Three steps earlier: −1.0 s in all, so line 3 already shows at 7.2 s.
    for (let step = 0; step < 3; step += 1) await page.getByTestId('lyrics-offset-earlier').click();
    await expect(value).toHaveAttribute('data-seconds', '-1');
    await expect(value).toHaveText('−1.0s');
    await seekTo(page, 7.2);
    await expect(lines(page)).toHaveAttribute('data-active-index', '2');

    // Another video starts without a correction …
    await playSong(page, 'neon skyline', SONG.neon);
    await ready(page);
    await expect(panel(page)).toHaveAttribute('data-synced', 'true');
    await expect(value).toHaveAttribute('data-seconds', '0');
    await page.getByTestId('lyrics-offset-later').click();
    await expect(value).toHaveAttribute('data-seconds', '0.5');

    // … and each video keeps its own, also after the page is loaded again.
    await page.reload();
    await ready(page);
    await expect(page.getByTestId('now-playing-title')).toHaveText(SONG.neon);
    await expect(value).toHaveAttribute('data-seconds', '0.5');
    await playSong(page, '별빛 정류장', SONG.starlight);
    await ready(page);
    await expect(value).toHaveAttribute('data-seconds', '-1');

    // The settings offer the full range and a reset.
    await page.getByTestId('lyrics-settings-open').click();
    const slider = page.getByTestId('lyrics-settings-offset');
    await expect(slider).toHaveValue('-1');
    await expect(slider).toHaveAttribute('min', '-30');
    await expect(slider).toHaveAttribute('max', '30');
    await nudge(slider, 'ArrowRight', 3);
    await expect(value).toHaveAttribute('data-seconds', '-0.7');
    await page.getByTestId('lyrics-settings-offset-reset').click();
    await expect(value).toHaveAttribute('data-seconds', '0');
    await expect(page.getByTestId('lyrics-settings-offset-reset')).toBeDisabled();
    expect(pageErrors).toEqual([]);
  });

  test('text size, line spacing, background and highlight color follow the singer’s settings [F-M05-02][S09]', async ({ page, lyricsAdmin, pageErrors }) => {
    await page.goto('/ko/');
    const video = await videoIdOf(page, '별빛 정류장', SONG.starlight);
    await lyricsAdmin.register({ title: '별빛 정류장', artist: '하늘소리', language: 'ko', lrc: timed(STARLIGHT_LINES), videoIds: [video] });
    await playSong(page, '별빛 정류장', SONG.starlight);
    await ready(page);
    await pauseSong(page);
    await seekTo(page, 5.5);
    await expect(lines(page)).toHaveAttribute('data-active-index', '1');

    const fontSize = await px(lines(page), 'font-size');
    const ownColor = await skinColor(page, 'lyric-active');
    await expect.poll(() => css(activeLine(page), 'color')).toBe(ownColor);
    expect(await px(lines(page), 'line-height')).toBeCloseTo(fontSize * 1.5, 1);
    expect(await css(panel(page), 'background-color')).toMatch(/^rgba\(\d+, \d+, \d+, 0\.85\)$/);

    await page.getByTestId('lyrics-settings-open').click();
    const dialog = page.getByTestId('lyrics-settings');
    await expect(dialog).toBeVisible();
    const preview = page.getByTestId('lyrics-preview');
    // The preview shows words of the song on screen.
    await expect(preview).toContainText(STARLIGHT_LINES[0]!);

    // Every change applies at once — to the preview and to the panel behind the dialog.
    await nudge(page.getByTestId('lyrics-settings-font'), 'ArrowRight', 4); // 100% → 120%
    await expect.poll(() => px(lines(page), 'font-size')).toBeCloseTo(fontSize * 1.2, 1);
    expect(await px(preview.locator('.gk-lyrics'), 'font-size')).toBeCloseTo(fontSize * 1.2, 1);

    await nudge(page.getByTestId('lyrics-settings-leading'), 'ArrowRight', 4); // 1.5 → 1.7
    await expect.poll(async () => (await px(lines(page), 'line-height')) / (await px(lines(page), 'font-size'))).toBeCloseTo(1.7, 2);

    await nudge(page.getByTestId('lyrics-settings-bg'), 'ArrowLeft', 7); // 85% → 50%
    await expect.poll(() => css(panel(page), 'background-color')).toMatch(/^rgba\(\d+, \d+, \d+, 0\.5\)$/);

    // A highlight color that is readable on this skin colors the words of the line being sung.
    const colors = page.getByTestId('lyrics-settings-highlight');
    await expect(colors.locator('[data-value="auto"]')).toHaveAttribute('aria-checked', 'true');
    await colors.locator('[data-value="#22d3ee"]').click();
    await expect(colors.locator('[data-value="#22d3ee"]')).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => css(activeLine(page), 'color')).toBe('rgb(34, 211, 238)');
    expect(await css(preview.locator('[data-active="true"]'), 'color')).toBe('rgb(34, 211, 238)');
    await expect(page.getByTestId('lyrics-highlight-low-contrast')).toHaveCount(0);

    // A color that cannot be read on this skin only marks the line; the words keep the skin's color.
    await page.getByTestId('lyrics-settings-highlight-custom').fill('#101018');
    await expect(page.getByTestId('lyrics-highlight-low-contrast')).toBeVisible();
    await expect.poll(() => css(activeLine(page), 'color')).toBe(ownColor);
    expect(await css(activeLine(page), 'border-inline-start-color')).toBe('rgb(16, 16, 24)');

    // Saved in this browser: still there after the page is loaded again.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.reload();
    await ready(page);
    expect(await px(lines(page), 'font-size')).toBeCloseTo(fontSize * 1.2, 1);
    expect(await css(panel(page), 'background-color')).toMatch(/^rgba\(\d+, \d+, \d+, 0\.5\)$/);

    // One button brings the defaults back.
    await page.getByTestId('lyrics-settings-open').click();
    await page.getByTestId('lyrics-settings-reset').click();
    await expect.poll(() => px(lines(page), 'font-size')).toBeCloseTo(fontSize, 1);
    expect(await css(panel(page), 'background-color')).toMatch(/^rgba\(\d+, \d+, \d+, 0\.85\)$/);
    await expect(colors.locator('[data-value="auto"]')).toHaveAttribute('aria-checked', 'true');
    expect(pageErrors).toEqual([]);
  });

  test('a song without lyrics, a failing lyrics service or lyrics switched off never stop playback or reservations [F-M05-07]', async ({ page, admin, pageErrors }) => {
    await page.goto('/en/');
    // No lyrics the service may show: the panel says so, everything else works.
    await playSong(page, 'neon skyline', SONG.neonOfficial);
    await expect(panel(page)).toHaveAttribute('data-status', 'none');
    await expect(page.getByTestId('lyrics-none')).toBeVisible();
    await expect(page.getByTestId('lyrics-none')).toContainText('rights are cleared');
    await expect(lines(page)).toHaveCount(0);
    await card(page, SONG.neon).getByTestId('reserve').click();
    await expect(page.getByTestId('queue-count')).toHaveAttribute('data-count', '1');
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');

    // The lyrics service fails: a notice with a retry, and the song goes on.
    let failing = true;
    await page.route(LYRICS_API, (route) => (failing ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"INTERNAL","message":"test","status":500,"retryable":true}}' }) : route.fallback()));
    await playSong(page, 'arirang', SONG.arirang);
    await expect(panel(page)).toHaveAttribute('data-status', 'error');
    await expect(page.getByTestId('lyrics-error')).toContainText('Playback continues');
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await search(page, 'amazing grace');
    await card(page, SONG.grace).getByTestId('reserve').click();
    // The song that was playing when arirang started waits first again.
    await expect(page.getByTestId('queue-count')).toHaveAttribute('data-count', '3');
    failing = false;
    await page.getByTestId('lyrics-retry').click();
    await ready(page, 'builtin:arirang');
    await expect(originals(page).first()).toHaveText('아리랑 아리랑 아라리요');

    // An answer the page cannot use is treated the same way, not shown half-way.
    await page.unroute(LYRICS_API);
    await page.route(LYRICS_API, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"lyrics":{"id":"x","lines":[{"text":"no rights stated"}]}}' }));
    await page.getByTestId('player-next').click();
    await expectPlaying(page, SONG.neonOfficial);
    await expect(panel(page)).toHaveAttribute('data-status', 'error');
    await expect(page.getByText('no rights stated')).toHaveCount(0);
    await page.unroute(LYRICS_API);

    // The operator switches lyrics off: no panel at all, the song still plays.
    await admin.setSetting('features', { lyrics: false });
    await page.reload();
    await expect(page.getByTestId('now-playing-title')).toHaveText(SONG.neonOfficial);
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByTestId('player-panel')).toBeVisible();
    await search(page, 'arirang');
    await card(page, SONG.arirang).getByTestId('play-now').click();
    await expectPlaying(page, SONG.arirang);
    expect(pageErrors).toEqual([]);
  });

  test('a backing or lyric video without registered lyrics says that the lyrics are in the video [F-M05-09]', async ({ page, pageErrors }) => {
    for (const viewport of [{ width: 1366, height: 800 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.goto('/en/');
      await playSong(page, 'neon skyline', SONG.neonInstrumental);
      if (viewport.width < 768) await page.getByTestId('nav-lyrics').click();
      await expect(panel(page)).toHaveAttribute('data-status', 'in-video');
      await expect(page.getByTestId('lyrics-in-video')).toContainText('The lyrics are shown in the video');
      await expect(page.getByTestId('lyrics-none')).toHaveCount(0);
      await expect(lines(page)).toHaveCount(0);
      await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    }
    // Registered lyrics still win over the notice.
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/en/');
    await playSong(page, 'arirang', SONG.arirang);
    await ready(page, 'builtin:arirang');
    await expect(page.getByTestId('lyrics-in-video')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('lyrics answered by a licensed provider are shown with the credit line of its contract [F-M05-06]', async ({ page, pageErrors }) => {
    // No provider can be connected to the test server (that needs a contract), so the page gets the
    // answer a server with a connected provider gives. The server side is covered by the integration tests.
    await page.route(LYRICS_API, (route) =>
      route.fulfill({
        json: {
          lyrics: {
            id: 'prov_0123456789abcdef',
            title: 'Neon Skyline',
            artist: 'Aurora Lane',
            language: 'en',
            synced: true,
            lines: NEON_LINES.map((text, index) => ({ timeMs: 2000 + index * 3000, text })),
            source: { kind: 'provider', rights: 'licensed', attribution: 'Lyrics licensed from Stand-in Lyrics' },
          },
          matchedBy: 'provider',
          pronunciation: null,
        },
      }),
    );
    await page.goto('/en/');
    await playSong(page, 'neon skyline', SONG.neon);
    await ready(page, 'prov_0123456789abcdef');
    await expect(panel(page)).toHaveAttribute('data-synced', 'true');
    await expect(originals(page)).toHaveText(NEON_LINES);
    await expect(page.getByTestId('lyrics-source')).toHaveAttribute('data-rights', 'licensed');
    await expect(page.getByTestId('lyrics-source')).toContainText('Source: Lyrics licensed from Stand-in Lyrics');
    // Not a guess by the title, so no such note.
    await expect(page.getByTestId('lyrics-by-title')).toHaveCount(0);
    await pauseSong(page);
    await seekTo(page, 6);
    await expect(lines(page)).toHaveAttribute('data-active-index', '1');
    await expect(activeLine(page).getByTestId('lyrics-line-original')).toHaveText(NEON_LINES[1]!);
    expect(pageErrors).toEqual([]);
  });
});

test.describe('pronunciation lyrics [M06]', () => {
  test('foreign lyrics are written in a script the singer reads, chosen by the app language and changeable at any time [F-M06-07][F-M06-08][F-M06-12][F-M06-13][S10]', async ({ page, pageErrors }) => {
    // Korean app → Hangul, without asking and whatever the location.
    await page.goto('/ko/');
    await playSong(page, 'さくらさくら', SONG.sakura);
    await ready(page, 'builtin:sakura-sakura');
    await expect(panel(page)).toHaveAttribute('data-target', 'hangul');
    await expect(script(page, 'hangul')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('lyrics-support')).toHaveAttribute('data-level', 'supported');
    await expect(originals(page).first()).toHaveText('さくら さくら');
    await expect(pronunciations(page).first()).toHaveText('사쿠라 사쿠라');
    await expect(pronunciations(page).nth(1)).toHaveText('야요이노 소라와');
    // Readings the lyrics state are drawn above the words.
    await expect(originals(page).nth(1).locator('rt').first()).toHaveText('やよい');
    // Pronunciation is a transliteration for reading along — marked as such, never as exact.
    await expect(page.getByTestId('pron-disclaimer')).toHaveText('발음 표기는 자동 생성된 참고용이며 실제 노래의 발성과 다를 수 있습니다.');
    await expect(page.getByTestId('pron-limits').locator('li')).toHaveCount(2);
    for (const promise of ['정확한 발음', '100%', '보장']) await expect(panel(page)).not.toContainText(promise);

    // Another script, one tap away — and remembered.
    await script(page, 'latin').click();
    await expect(panel(page)).toHaveAttribute('data-target', 'latin');
    await expect(pronunciations(page).first()).toHaveText('sakura sakura');
    await expect(pronunciations(page).first()).toHaveAttribute('lang', 'ja-Latn');
    // Japanese words in Japanese letters need no conversion: the panel says so and shows the words once.
    await script(page, 'katakana').click();
    await expect(page.getByTestId('lyrics-support')).toHaveAttribute('data-level', 'same');
    await expect(pronunciations(page)).toHaveCount(0);
    await expect(originals(page).first()).toHaveText('さくら さくら');
    await page.reload();
    await ready(page);
    await expect(panel(page)).toHaveAttribute('data-target', 'katakana');

    // A pair without a converter: the original words stay, with the state and a way out.
    await playSong(page, '茉莉花', SONG.jasmine);
    await ready(page, 'builtin:molihua');
    await script(page, 'hangul').click();
    await expect(page.getByTestId('lyrics-support')).toHaveAttribute('data-level', 'unsupported');
    await expect(page.getByTestId('lyrics-support')).toHaveText('미지원');
    await expect(page.getByTestId('pron-unsupported')).toContainText('아직 지원하지 않습니다');
    await expect(originals(page).first()).toHaveText('好一朵茉莉花');
    await expect(pronunciations(page)).toHaveCount(0);
    await page.getByTestId('pron-switch-latin').click();
    await expect(page.getByTestId('pron-unsupported')).toHaveCount(0);
    await expect(pronunciations(page).first()).toHaveText(/^hǎo y[īì] duǒ mò lì huā$/);

    // Size of the pronunciation, and back to the automatic choice, in the settings.
    const before = await px(pronunciations(page), 'font-size');
    await page.getByTestId('lyrics-settings-open').click();
    await nudge(page.getByTestId('lyrics-settings-pron-scale'), 'ArrowRight', 4); // 80% → 100%
    await expect.poll(() => px(pronunciations(page), 'font-size')).toBeCloseTo(before * 1.25, 1);
    await expect(page.getByTestId('lyrics-settings-target')).toHaveValue('latin');
    await page.getByTestId('lyrics-settings-target').selectOption('auto');
    await expect(panel(page)).toHaveAttribute('data-target', 'hangul');
    await page.keyboard.press('Escape');

    // Pronunciation off / on again.
    await mode(page, 'original').click();
    await expect(page.getByTestId('lyrics-target')).toHaveCount(0);
    await expect(pronunciations(page)).toHaveCount(0);
    await mode(page, 'both').click();

    // The same browser in English: Latin letters now, because the app language decides.
    await page.goto('/en/');
    await playSong(page, 'sakura sakura', SONG.sakura);
    await ready(page, 'builtin:sakura-sakura');
    await expect(panel(page)).toHaveAttribute('data-target', 'latin');
    await expect(pronunciations(page).first()).toHaveText('sakura sakura');
    await expect(page.getByTestId('pron-disclaimer')).toHaveText('Pronunciation is an automatic guide and may differ from how the song is actually sung.');
    // English words for an English reader: nothing to convert …
    await playSong(page, 'amazing grace', SONG.grace);
    await ready(page, 'builtin:amazing-grace');
    await expect(page.getByTestId('lyrics-support')).toHaveAttribute('data-level', 'same');
    await expect(pronunciations(page)).toHaveCount(0);
    // … but a Korean friend can read along in Hangul (dictionary pronunciation, not spelling).
    await script(page, 'hangul').click();
    await expect(pronunciations(page).first()).toHaveText('어메이징 그레이스! 하우 스위트 더 사운드');
    expect(pageErrors).toEqual([]);
  });

  test('the operator can switch pronunciation lyrics off; original lyrics stay [F-M06-08]', async ({ page, admin, pageErrors }) => {
    await admin.setSetting('features', { pronunciation: false });
    await page.goto('/ko/');
    await playSong(page, 'さくらさくら', SONG.sakura);
    await ready(page, 'builtin:sakura-sakura');
    // Only "show" and "hide" are left to choose from.
    await expect(page.getByTestId('lyrics-mode').locator('button')).toHaveCount(2);
    await expect(page.getByTestId('lyrics-target')).toHaveCount(0);
    await expect(originals(page).first()).toHaveText('さくら さくら');
    await expect(pronunciations(page)).toHaveCount(0);
    await expect(page.getByTestId('pron-disclaimer')).toHaveCount(0);
    await page.getByTestId('lyrics-settings-open').click();
    await expect(page.getByTestId('lyrics-settings-mode').locator('button')).toHaveCount(2);
    await expect(page.getByTestId('lyrics-settings-target')).toHaveCount(0);
    await expect(page.getByTestId('lyrics-settings-font')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('a singer suggests a better pronunciation; it is used once the operator accepts it [F-M06-11]', async ({ page, admin, lyricsAdmin, pageErrors }) => {
    void lyricsAdmin; // corrections and suggestions of this test are removed afterwards
    await page.goto('/ko/');
    await playSong(page, 'amazing grace', SONG.grace);
    await ready(page, 'builtin:amazing-grace');
    await expect(pronunciations(page).first()).toHaveText('어메이징 그레이스! 하우 스위트 더 사운드');

    await page.getByTestId('pron-suggest-open').click();
    const dialog = page.getByTestId('suggest-dialog');
    await expect(dialog).toBeVisible();
    // The dialog shows the line as written and as displayed, and starts from what is displayed.
    await expect(page.getByTestId('suggest-original')).toHaveText('Amazing grace! How sweet the sound');
    await expect(page.getByTestId('suggest-shown')).toHaveText('어메이징 그레이스! 하우 스위트 더 사운드');
    await expect(page.getByTestId('suggest-text')).toHaveValue('어메이징 그레이스! 하우 스위트 더 사운드');
    // Nothing to send while it says the same as the screen.
    await expect(page.getByTestId('suggest-send')).toBeDisabled();
    // Another line can be picked.
    await page.getByTestId('suggest-line').selectOption({ index: 1 });
    await expect(page.getByTestId('suggest-original')).toHaveText('That saved a wretch like me!');
    await page.getByTestId('suggest-line').selectOption({ index: 0 });
    await page.getByTestId('suggest-text').fill('어메이징 그레이스 하우 스윗 더 사운드');
    await page.getByTestId('suggest-send').click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('toast').last()).toContainText('검토 대기열');
    // Nothing changes on screen until the operator has looked at it.
    await expect(pronunciations(page).first()).toHaveText('어메이징 그레이스! 하우 스위트 더 사운드');

    // The same suggestion again is not stored twice.
    await page.getByTestId('pron-suggest-open').click();
    await page.getByTestId('suggest-text').fill('어메이징 그레이스 하우 스윗 더 사운드');
    await page.getByTestId('suggest-send').click();
    await expect(page.getByTestId('toast').last()).toContainText('이미 접수');

    const { suggestions } = await admin.get<{ suggestions: Array<{ id: number; lyricsId: string; lineIndex: number; target: string; original: string; shown: string; suggestion: string }> }>('/pronunciation/suggestions?status=pending');
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({
      lyricsId: 'builtin:amazing-grace',
      lineIndex: 0,
      target: 'hangul',
      original: 'Amazing grace! How sweet the sound',
      shown: '어메이징 그레이스! 하우 스위트 더 사운드',
      suggestion: '어메이징 그레이스 하우 스윗 더 사운드',
    });

    // Accepted by the operator: every singer now gets the corrected line, marked as reviewed.
    await admin.post(`/pronunciation/suggestions/${suggestions[0]!.id}/review`, { decision: 'accept' });
    await page.reload();
    await ready(page, 'builtin:amazing-grace');
    await expect(pronunciations(page).first()).toContainText('어메이징 그레이스 하우 스윗 더 사운드');
    await expect(pronunciations(page).first().getByTestId('lyrics-corrected')).toHaveCount(1);
    await expect(pronunciations(page).nth(1).getByTestId('lyrics-corrected')).toHaveCount(0);

    // The operator can switch suggestions off; pronunciation lyrics stay.
    await admin.setSetting('features', { pronunciationSuggestions: false });
    await page.reload();
    await ready(page, 'builtin:amazing-grace');
    await expect(pronunciations(page).first()).toContainText('어메이징 그레이스 하우 스윗 더 사운드');
    await expect(page.getByTestId('pron-suggest-open')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});

test.describe('lyrics on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the lyrics tab is a singing view: the video and the words fill the screen [F-M05-01]', async ({ page, lyricsAdmin, pageErrors }) => {
    await page.goto('/ko/');
    const video = await videoIdOf(page, '별빛 정류장', SONG.starlight);
    await lyricsAdmin.register({ title: '별빛 정류장', artist: '하늘소리', language: 'ko', lrc: timed(STARLIGHT_LINES), videoIds: [video] });

    // Nothing is playing: the tab explains what will appear, the page header stays.
    await page.getByTestId('nav-lyrics').click();
    await expect(page.getByTestId('lyrics-idle')).toBeVisible();
    await expect(page.getByTestId('app-header')).toBeVisible();
    await page.getByTestId('nav-search').click();

    await playSong(page, '별빛 정류장', SONG.starlight);
    // Lyrics are never forced open; a dot on the tab says they exist.
    await expect(page.getByTestId('nav-lyrics-dot')).toBeVisible();
    await expect(panel(page)).toBeHidden();
    await page.getByTestId('nav-lyrics').click();
    await ready(page);
    await expect(page.getByTestId('nav-lyrics-dot')).toHaveCount(0);
    await expect(page.getByTestId('stage')).toHaveAttribute('data-focus', 'lyrics');

    // The video on top, the lyrics below it down to the tabs — nothing else, and nothing to scroll but the lines.
    await expect(page.getByTestId('app-header')).toBeHidden();
    const [frame, words, tabs] = [await boxOf(page.getByTestId('player-frame')), await boxOf(panel(page)), await boxOf(page.getByTestId('bottom-nav'))];
    expect(frame.y).toBeLessThanOrEqual(1);
    expect(overlap(frame, words)).toBe(false);
    expect(Math.abs(words.y + words.height - tabs.y)).toBeLessThanOrEqual(2);
    expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(1);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    // Enough room for several lines at once.
    expect((await boxOf(page.getByTestId('lyrics-lines-scroll'))).height).toBeGreaterThan(250);

    // The line being sung is followed inside the list while the video stays where it is.
    await pauseSong(page);
    await seekTo(page, 33.2);
    await expect(lines(page)).toHaveAttribute('data-active-index', '10');
    await expect
      .poll(async () => {
        const [line, list] = [await boxOf(activeLine(page)), await boxOf(page.getByTestId('lyrics-lines-scroll'))];
        return line.y >= list.y - 1 && line.y + line.height <= list.y + list.height + 1;
      })
      .toBe(true);
    expect((await boxOf(page.getByTestId('player-frame'))).y).toBeLessThanOrEqual(1);

    // Controls keep their touch size and stay inside the screen.
    for (const id of ['lyrics-settings-open', 'lyrics-offset-earlier', 'lyrics-offset-later']) {
      const box = await boxOf(page.getByTestId(id));
      expect(box.height, id).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width, id).toBeLessThanOrEqual(390);
    }
    // The settings button keeps its corner in the first row of controls.
    expect(Math.abs((await boxOf(page.getByTestId('lyrics-settings-open'))).y - (await boxOf(page.getByTestId('lyrics-mode'))).y)).toBeLessThanOrEqual(2);

    // The other tabs bring the page header back.
    await page.getByTestId('nav-queue').click();
    await expect(page.getByTestId('app-header')).toBeVisible();
    await expect(panel(page)).toBeHidden();
    expect(pageErrors).toEqual([]);
  });
});

test.describe('lyrics on a tablet', () => {
  test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true });

  test('the lyrics are one of the views next to the video [F-M05-01]', async ({ page, pageErrors }) => {
    await page.goto('/en/');
    await playSong(page, 'arirang', SONG.arirang);
    // Search stays in the side column until the singer asks for the lyrics.
    await expect(page.getByTestId('search-results')).toBeVisible();
    await expect(panel(page)).toBeHidden();
    await page.getByTestId('side-switch').locator('[data-value="lyrics"]').click();
    await ready(page, 'builtin:arirang');
    await expect(page.getByTestId('search-results')).toBeHidden();
    const [frame, words, queue] = [await boxOf(page.getByTestId('player-frame')), await boxOf(panel(page)), await boxOf(page.getByTestId('queue-count'))];
    expect(overlap(frame, words)).toBe(false);
    // Next to the video, with the queue still in sight.
    expect(words.x).toBeGreaterThanOrEqual(frame.x + frame.width - 1);
    expect(queue.y).toBeLessThan(1180);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    // Back to searching with the same switch.
    await page.getByTestId('lyrics-side-switch').locator('[data-value="search"]').click();
    await expect(page.getByTestId('search-results')).toBeVisible();
    await expect(panel(page)).toBeHidden();
    expect(pageErrors).toEqual([]);
  });
});
