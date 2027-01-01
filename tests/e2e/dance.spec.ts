import type { Page, Request } from '@playwright/test';
import { horizontalOverflow } from '../support/e2e';
import {
  DANCE_SONG,
  OTHER_SONG,
  SONG_SECONDS,
  cameraState,
  choreography,
  cleanDanceData,
  dancePanel,
  danceReady,
  danceStage,
  expect,
  installFakeCamera,
  installFakePoseEngine,
  openDance,
  panelNumber,
  learnedDocument,
  publishLearned,
  test,
  useLegacyDance,
} from '../support/dance';
import { fakePlayerState, installFakeYouTube, presetFakeYouTube, pressSecondary, secondaryPlayerState } from '../support/fake-youtube';
import { TV_VIEWPORT, joinByLink, startTvRoom, test as roomTest, type OpenDevice } from '../support/room-pages';
import { boxOf, card, expectPlaying, overlap, pauseSong, playSong, search, seekTo, videoIdOf } from '../support/stage';

/**
 * Dance Coach, characters and the optional camera analysis (work order §14, §15, §16).
 * The YouTube player and the camera are test doubles; the coach itself — the moves, the tempo,
 * the practice controls, the characters and the scoring — is the production build.
 */

const option = (page: Page, group: string, value: string) => page.getByTestId(group).locator(`[data-value="${value}"]`);
const moveOf = (page: Page) => dancePanel(page).getAttribute('data-move');

async function waitForBeat(page: Page, atLeast: number): Promise<void> {
  await expect.poll(() => panelNumber(page, 'data-beat'), { timeout: 10_000 }).toBeGreaterThanOrEqual(atLeast);
}

// One after another: without a graphics chip each page draws its dancers on the processor, and three
// of them at once leave no time for the buttons on a small computer (D-209).
test.describe.configure({ mode: 'default' });

test.describe('Dance Coach [M12]', () => {
  // These tests are about the coach before D-104: practice routine and registered choreography.
  test.beforeEach(async ({ admin }) => useLegacyDance(admin));

  test('dance mode shows the video, the lyrics, the character and the practice controls side by side [S15][F-M12-01][F-M12-04][F-M12-08][F-M12-13]', async ({ page, pageErrors }) => {
    await installFakeCamera(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDance(page);
    const panel = dancePanel(page);
    // The character is drawn in 3D. Looked at first: a computer without a graphics chip rightly
    // changes to the 2D view after some seconds of dancing (D-209).
    await expect(danceStage(page)).toHaveAttribute('data-renderer', '3d');

    // The four areas of §14.1 are on screen together, and the character never covers the video.
    await expect(page.getByTestId('player-frame')).toBeVisible();
    await expect(page.getByTestId('lyrics-panel')).toBeVisible();
    await expect(danceStage(page)).toBeVisible();
    await expect(page.getByTestId('dance-controls')).toBeVisible();
    expect(overlap(await boxOf(page.getByTestId('player-frame')), await boxOf(panel))).toBe(false);
    expect(overlap(await boxOf(page.getByTestId('lyrics-panel')), await boxOf(panel))).toBe(false);

    // A song without registered choreography says so and gets practice moves — never a claim to be the original dance.
    await expect(page.getByTestId('dance-support')).toHaveAttribute('data-support', 'basic');
    await expect(page.getByTestId('dance-support')).toHaveText('Basic practice moves only');
    await expect(page.getByTestId('dance-basic-note')).toContainText('not the original choreography');
    await expect(panel).toHaveAttribute('data-source', 'practice');

    // The character moves with the song: the beat goes on, the move has a name and words.
    await expect(panel).toHaveAttribute('data-playing', 'true');
    await waitForBeat(page, 2);
    // Held in the first move: drawing the character for the first time can take a slow computer so
    // long that the song is already past it.
    await pauseSong(page);
    await seekTo(page, 1.5);
    await expect(page.getByTestId('dance-move-name')).toHaveText('Step and turn');
    await expect(page.getByTestId('dance-move-guide')).toContainText('turn all the way round');
    await expect(page.getByTestId('dance-next-move')).toContainText('Next:');
    const count = Number(await page.getByTestId('dance-count').getAttribute('data-count'));
    expect(count).toBeGreaterThanOrEqual(1);
    expect(count).toBeLessThanOrEqual(4);

    // Pausing the song pauses the coach.
    await expect(panel).toHaveAttribute('data-playing', 'false');
    // The jump to 1.5 s may still be on its way to the panel on a slow computer: tried again then.
    // A coach that went on would never stand still for 700 ms, which is longer than one beat.
    await expect(async () => {
      const beat = await panelNumber(page, 'data-beat');
      await page.waitForTimeout(700);
      expect(await panelNumber(page, 'data-beat')).toBe(beat);
    }).toPass({ timeout: 5_000 });

    // The coach works without a camera: it was never asked for.
    expect((await cameraState(page)).calls).toBe(0);
    await expect(page.getByTestId('dance-camera')).toHaveAttribute('data-state', 'off');

    // Closing dance mode gives the search back; the song is still there.
    await page.getByTestId('dance-close').click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId('now-playing-title')).toHaveText(DANCE_SONG.title);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(pageErrors).toEqual([]);
  });

  test('when the dance coach cannot be downloaded, only its area says so and retries; the song keeps playing [F-M18-09]', async ({ page, pageErrors }) => {
    await presetFakeYouTube(page, {});
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/en/');
    await playSong(page, DANCE_SONG.query, DANCE_SONG.title);
    // The connection drops (or a new release replaced the files) before dance mode is opened.
    await page.route('**/_next/static/chunks/**', (route) => route.abort());
    await page.getByTestId('dance-toggle').click();
    await expect(page.getByTestId('panel-error-dance')).toBeVisible();
    await expect(page.getByTestId('root-error')).toHaveCount(0);
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    await expect(page.getByTestId('queue-panel')).toBeVisible();
    // Back online: the retry downloads it again.
    await page.unroute('**/_next/static/chunks/**');
    await page.getByTestId('panel-error-dance').getByRole('button').click();
    await expect(dancePanel(page)).toHaveAttribute('data-status', /ready|offline/);
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    // The failed download is reported as an error of the page; nothing else went wrong.
    expect(pageErrors.filter((message) => !/chunk|Loading|dynamically imported|import/i.test(message))).toEqual([]);
  });

  test('on a phone the areas are switched with the bottom tabs and the controls fold away [F-M12-01]', async ({ page, pageErrors }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDance(page);
    // The video stays on top; the character and what to do are in view below it without scrolling.
    await expect(page.getByTestId('player-frame')).toBeInViewport();
    await expect(danceStage(page)).toBeInViewport();
    await expect(page.getByTestId('dance-move-name')).toBeInViewport();
    expect(overlap(await boxOf(page.getByTestId('player-frame')), await boxOf(danceStage(page)))).toBe(false);
    await expect(page.getByTestId('nav-dance')).toHaveAttribute('aria-current', 'page');

    // The controls can be folded away and opened again.
    await expect(page.getByTestId('dance-controls')).toBeVisible();
    await page.getByTestId('dance-controls-toggle').click();
    await expect(page.getByTestId('dance-controls')).toBeHidden();
    await expect(page.getByTestId('dance-controls-toggle')).toHaveAttribute('aria-expanded', 'false');
    await page.getByTestId('dance-controls-toggle').click();
    await expect(page.getByTestId('dance-character')).toBeVisible();

    // The lyrics are one tab away, and the coach comes back with its tab.
    await page.getByTestId('nav-lyrics').click();
    await expect(page.getByTestId('lyrics-panel')).toBeVisible();
    await expect(dancePanel(page)).toBeHidden();
    await page.getByTestId('nav-dance').click();
    await expect(danceStage(page)).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(pageErrors).toEqual([]);
  });

  test('a part of the song can be chosen to start from and repeated, and practice progress is shown [F-M12-03][F-M12-07]', async ({ page, pageErrors }) => {
    await openDance(page);
    const panel = dancePanel(page);
    // The practice routine has four parts; at 100 beats a minute each lasts 9.6 seconds.
    await expect(page.getByTestId('dance-sections').locator('li')).toHaveCount(4);
    await expect(page.getByTestId('dance-section-0')).toHaveAttribute('data-current', 'true');

    // Repeat the first part: at its end the song goes back to its start. Pressed while the song is held
    // in that part: once it is past it, the part is taken in the next round (38 s further on).
    await pauseSong(page);
    await seekTo(page, 1);
    await expect(page.getByTestId('dance-section-0')).toHaveAttribute('data-current', 'true');
    await page.getByTestId('dance-section-repeat-0').click();
    await expect(page.getByTestId('dance-section-0')).toHaveAttribute('data-repeat', 'true');
    expect((await fakePlayerState(page))!.time).toBeLessThan(5);
    await seekTo(page, 9.2);
    await expect.poll(async () => (await fakePlayerState(page))?.time ?? 99, { timeout: 6_000 }).toBeLessThan(3);
    await expect(panel).toHaveAttribute('data-section', '0');
    // Repeat off: the song goes on into the next part.
    await page.getByTestId('dance-section-repeat-0').click();
    await expect(page.getByTestId('dance-section-0')).toHaveAttribute('data-repeat', 'false');
    await seekTo(page, 9.2);
    await expect(panel).toHaveAttribute('data-section', '1');
    await expect(page.getByTestId('dance-section-1')).toHaveAttribute('data-current', 'true');

    // Start from the third part: the official player is asked to seek there, nothing else.
    await page.getByTestId('dance-section-start-2').click();
    await expect.poll(async () => (await fakePlayerState(page))?.time ?? 0).toBeGreaterThanOrEqual(19.2);
    expect((await fakePlayerState(page))!.time).toBeLessThan(22);
    await expect(panel).toHaveAttribute('data-section', '2');
    await expect(page.getByTestId('dance-section-2')).toHaveAttribute('data-current', 'true');

    // Progress: what was danced along counts per part and in total, and can be cleared.
    await expect.poll(async () => Number(await page.getByTestId('dance-section-0').getAttribute('data-progress'))).toBeGreaterThan(0);
    await expect.poll(async () => Number(await page.getByTestId('dance-progress').getAttribute('data-overall'))).toBeGreaterThan(0);
    await expect(page.getByTestId('dance-progress')).toHaveAttribute('data-total', '4');
    await pauseSong(page);
    await page.getByTestId('dance-progress-reset').click();
    await expect(page.getByTestId('dance-progress')).toHaveAttribute('data-overall', '0');
    await expect(page.getByTestId('dance-section-0')).toHaveAttribute('data-progress', '0');
    expect(pageErrors).toEqual([]);
  });

  test('mirror view flips the character, and the practice speed uses only speeds the player offers [F-M12-05][F-M12-06]', async ({ page, pageErrors }) => {
    await openDance(page);
    const stage = danceStage(page);
    await expect(stage).toHaveAttribute('data-mirror', 'true');
    await page.getByTestId('dance-mirror').click();
    await expect(stage).toHaveAttribute('data-mirror', 'false');
    await expect(page.getByTestId('dance-mirror')).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('dance-mirror').click();
    await expect(stage).toHaveAttribute('data-mirror', 'true');

    // Slower practice: the player's own speed setting, and the coach slows down with it.
    await expect(page.getByTestId('dance-speed').locator('[role="radio"]')).toHaveCount(4);
    await option(page, 'dance-speed', '0.5').click();
    await expect(dancePanel(page)).toHaveAttribute('data-speed', '0.5');
    await expect.poll(async () => (await fakePlayerState(page))?.rate).toBe(0.5);
    const before = await fakePlayerState(page);
    const beatBefore = await panelNumber(page, 'data-beat');
    await page.waitForTimeout(2400);
    const after = await fakePlayerState(page);
    // 2.4 seconds at half speed are about 1.2 seconds of the song — two beats at 100 beats a minute.
    expect(after!.time - before!.time).toBeLessThan(1.8);
    expect((await panelNumber(page, 'data-beat')) - beatBefore).toBeLessThanOrEqual(3);

    // Leaving dance mode gives the song its normal speed back.
    await page.getByTestId('dance-close').click();
    await expect.poll(async () => (await fakePlayerState(page))?.rate).toBe(1);
    expect(pageErrors).toEqual([]);
  });

  test('the tempo is set by tapping or by hand and kept for the song on this device [F-M12-09]', async ({ page, pageErrors }) => {
    test.slow(); // The coach is loaded twice.
    await openDance(page);
    const tempo = page.getByTestId('dance-tempo');
    await expect(tempo).toHaveAttribute('data-bpm', '100');
    await expect(page.getByTestId('dance-bpm')).toHaveText('100 BPM');
    await expect(page.getByTestId('dance-tap-hint')).toContainText('not read from the music');

    await page.getByTestId('dance-bpm-up').click();
    await page.getByTestId('dance-bpm-up').click();
    await expect(page.getByTestId('dance-bpm')).toHaveText('102 BPM');
    await page.getByTestId('dance-bpm-down').click();
    await expect(page.getByTestId('dance-bpm')).toHaveText('101 BPM');

    // Tap along: after a few taps the coach follows the tapped beat (here up to 170 a minute).
    await page.getByTestId('dance-tap').dispatchEvent('pointerdown');
    await expect(page.getByTestId('dance-tap-hint')).toContainText('Keep tapping');
    // The taps are sent from inside the page, so a slow test machine's round trips do not stretch the beat.
    // Its timers can still be late: what counts is how fast the taps really came (the middle distance).
    const tappedMs = await page.getByTestId('dance-tap').evaluate(async (button) => {
      const at: number[] = [];
      for (let i = 0; i < 9; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        at.push(performance.now());
        button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
      }
      const between = at.slice(1).map((time, i) => time - at[i]!).sort((a, b) => a - b);
      return between[between.length >> 1]!;
    });
    const expected = 60_000 / tappedMs;
    await expect.poll(async () => Math.abs(Number(await tempo.getAttribute('data-bpm')) / expected - 1)).toBeLessThan(0.12);
    const tapped = Number(await tempo.getAttribute('data-bpm'));
    expect(tapped, 'the tempo is no longer the one set by hand').not.toBe(101);

    // Shift the moves a quarter beat without changing the tempo.
    const first = Number(await tempo.getAttribute('data-first-beat'));
    await page.getByTestId('dance-nudge-later').click();
    await expect.poll(async () => Number(await tempo.getAttribute('data-first-beat'))).not.toBe(first);
    const nudged = Number(await tempo.getAttribute('data-first-beat'));
    expect(Number(await tempo.getAttribute('data-bpm'))).toBe(tapped);

    // Kept for this song: still there after a reload, gone after "reset tempo".
    await page.reload();
    await page.getByTestId('dance-toggle').click();
    await danceReady(page);
    await expect(page.getByTestId('dance-tempo')).toHaveAttribute('data-bpm', String(tapped));
    await expect(page.getByTestId('dance-tempo')).toHaveAttribute('data-first-beat', String(nudged));
    await page.getByTestId('dance-tempo-reset').click();
    await expect(page.getByTestId('dance-tempo')).toHaveAttribute('data-bpm', '100');
    await expect(page.getByTestId('dance-tempo-reset')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('each song says what it supports: full, part of the song, practice moves only, or not supported [F-M12-08]', async ({ page, admin, danceAdmin, pageErrors }) => {
    await presetFakeYouTube(page, { defaultDuration: 16 });
    await page.goto('/en/');
    const full = await videoIdOf(page, DANCE_SONG.query, DANCE_SONG.title);
    const partial = await videoIdOf(page, OTHER_SONG.query, OTHER_SONG.title);
    // 2 parts of 16 beats at 120 a minute = 16 seconds: all of a 16-second song, a quarter of a 64-second one.
    await danceAdmin.register({ title: 'Test song', videoIds: [full], document: choreography({ durationSec: 16 }) });
    await danceAdmin.register({ title: 'Long song', videoIds: [partial], document: choreography({ durationSec: 64 }) });

    await playSong(page, DANCE_SONG.query, DANCE_SONG.title);
    await page.getByTestId('dance-toggle').click();
    const panel = dancePanel(page);
    const support = page.getByTestId('dance-support');
    await expect(support).toHaveAttribute('data-support', 'full');
    await expect(support).toHaveText('Full choreography');
    await expect(panel).toHaveAttribute('data-source', 'choreography');
    // The parts and the tempo are the registered ones; the tempo is not the dancer's to change.
    await expect(page.getByTestId('dance-section-0')).toContainText('Verse 1');
    await expect(page.getByTestId('dance-section-1')).toContainText('Chorus 1');
    await expect(page.getByTestId('dance-tempo-fixed')).toContainText('120 BPM');
    await expect(page.getByTestId('dance-tempo')).toHaveCount(0);
    await expect(page.getByTestId('dance-basic-note')).toHaveCount(0);
    await expect(page.getByTestId('dance-move-name')).toHaveText(/Spin and point/);

    // Part of the song.
    await page.getByTestId('dance-close').click();
    await card(page, OTHER_SONG.title).getByTestId('play-now').click();
    await expectPlaying(page, OTHER_SONG.title);
    await page.getByTestId('dance-toggle').click();
    await expect(support).toHaveAttribute('data-support', 'partial');
    await expect(support).toHaveText('Some sections');

    // Switched off for one video by the operator: no character, and karaoke goes on as usual.
    await danceAdmin.block(partial);
    await page.reload();
    await page.getByTestId('dance-toggle').click();
    await expect(support).toHaveAttribute('data-support', 'none');
    await expect(page.getByTestId('dance-unsupported')).toContainText('Noraebang works as usual');
    await expect(danceStage(page)).toHaveCount(0);
    await expect(page.getByTestId('player-frame')).toBeVisible();
    await expect(page.getByTestId('lyrics-panel')).toBeVisible();

    // Practice moves switched off altogether: songs without choreography are "not supported".
    await page.getByTestId('dance-close').click();
    await admin.setSetting('dance.config', { learnedOnly: false, characters: { enabled: ['basic', 'idol', 'robot', 'ninja', 'animal'], defaultId: 'basic' }, basicPractice: false, defaultBpm: 100, prefer3d: true, cameraModelPath: '' });
    await page.reload();
    await search(page, 'amazing grace');
    await card(page, 'Amazing Grace - acoustic cover').getByTestId('play-now').click();
    await expectPlaying(page, 'Amazing Grace - acoustic cover');
    await page.getByTestId('dance-toggle').click();
    await expect(support).toHaveAttribute('data-support', 'none');
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    expect(pageErrors).toEqual([]);
  });

  test('when Dance Coach is switched off by the operator there is no dance button and karaoke is unchanged [F-M12-08]', async ({ page, admin, request, server }) => {
    const features = (await (await request.get(`${server.url}/api/config`)).json()) as { features: Record<string, boolean> };
    await admin.setSetting('features', { ...features.features, danceCoach: false, favorites: false });
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await page.goto('/en/');
    // Nothing offers it: no view switch entry, no tab, no button.
    await expect(page.getByTestId('search-input')).toBeVisible();
    await expect(page.getByTestId('browse-switch')).toHaveCount(0);
    await expect(page.getByTestId('nav-dance')).toHaveCount(0);
    await playSong(page, DANCE_SONG.query, DANCE_SONG.title);
    await expect(page.getByTestId('dance-toggle')).toHaveCount(0);
    expect((await request.get(`${server.url}/api/dance?videoId=dQw4w9WgXcQ`)).status()).toBe(403);
  });
});

test.describe('choreography video [M12 D-095]', () => {
  // These tests are about the coach before D-104: practice routine and registered choreography.
  test.beforeEach(async ({ admin }) => useLegacyDance(admin));

  const STARLIT = { query: 'starlit steps', title: 'Starlit Steps - Neon Comet (Karaoke Version)' };
  const near = (a: number, b: number, within = 0.6) => Math.abs(a - b) <= within;

  test('the song\'s dance video is shown muted in its own player, starts only when the visitor plays it, then follows the song [F-M12-14]', async ({ page, pageErrors }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDance(page, { song: STARLIT });
    await page.getByTestId('dance-video-toggle').click();
    const video = page.getByTestId('dance-video');

    // The most viewed dance video is refused by its owner: the next one is shown instead.
    await expect(video).toHaveAttribute('data-video-id', 'fxdancepr01');
    await expect(page.getByTestId('dance-guide')).toHaveCount(0);
    const frame = page.getByTestId('fake-youtube-player-secondary');
    await expect(frame).toHaveAttribute('data-video-id', 'fxdancepr01');
    // Its own player, at least 200 × 200 px, beside the karaoke video and never over it.
    const box = await boxOf(frame);
    expect(box.width).toBeGreaterThanOrEqual(200);
    expect(box.height).toBeGreaterThanOrEqual(200);
    expect(overlap(box, await boxOf(page.getByTestId('player-frame')))).toBe(false);
    // The karaoke video is still "the" player and plays; the dance video is muted and waits for the visitor.
    expect((await fakePlayerState(page))?.videoId).toBe('fxdancekar1');
    const waiting = await secondaryPlayerState(page);
    expect(waiting).toMatchObject({ videoId: 'fxdancepr01', muted: true, players: 1 });
    expect(waiting?.state).not.toBe(1);
    await page.waitForTimeout(600);
    expect((await secondaryPlayerState(page))?.state).not.toBe(1);
    // No explanatory text around the video: no hint lines, and no character support badge.
    await expect(page.getByTestId('dance-support')).toHaveCount(0);

    // The visitor presses play on the dance video: it jumps to where the song is and follows it.
    await pressSecondary(page, 'play');
    await expect(video).toHaveAttribute('data-following', 'true');
    await expect.poll(async () => near((await secondaryPlayerState(page))!.time, (await fakePlayerState(page))!.time), { timeout: 5000 }).toBe(true);

    // Pausing the song pauses the dance video; playing it plays the dance video again.
    await pauseSong(page);
    await expect.poll(async () => (await secondaryPlayerState(page))?.state, { timeout: 5000 }).toBe(2);
    await page.getByTestId('player-toggle').click();
    await expect.poll(async () => (await secondaryPlayerState(page))?.state, { timeout: 5000 }).toBe(1);

    // A jump in the song is followed.
    await seekTo(page, 60);
    await expect.poll(async () => near((await secondaryPlayerState(page))!.time, (await fakePlayerState(page))!.time), { timeout: 5000 }).toBe(true);
    expect((await secondaryPlayerState(page))!.time).toBeGreaterThan(55);

    // The visitor shifts the dance by one second (kept for this song on this device).
    await page.getByTestId('dance-video-later-1').click();
    await expect(page.getByTestId('dance-video-shift-value')).toHaveText('+1.0 s');
    await expect.poll(async () => near((await secondaryPlayerState(page))!.time, (await fakePlayerState(page))!.time + 1), { timeout: 5000 }).toBe(true);
    const saved = await page.evaluate(() => localStorage.getItem('gk.danceVideoOffsets.v1'));
    expect(JSON.parse(saved ?? '{}')).toEqual({ 'fxdancekar1>fxdancepr01': 1 });

    // Pausing the dance video itself stops the following; the song plays on.
    await pressSecondary(page, 'pause');
    await expect(video).toHaveAttribute('data-following', 'false');
    await page.waitForTimeout(600);
    expect((await secondaryPlayerState(page))?.state).toBe(2);
    await expectPlaying(page, STARLIT.title);
    expect(pageErrors).toEqual([]);
  });

  test('the dance videos the operator matched to the song can be chosen, each from its own start, also when its moves are not learned [F-M12-47]', async ({ page, admin, pageErrors }) => {
    await admin.post('/dance/finds/songs/fxdancekar1/videos', { text: 'https://youtu.be/fxdancecov1 https://youtu.be/fxdancemir1' });
    const put = (id: string, body: object) => admin.put(`/dance/finds/songs/fxdancekar1/videos/${id}`, body);
    await put('fxdancecov1', { verdict: 'use', offsetSec: 3 });
    await put('fxdancemir1', { verdict: 'use', offsetSec: -2 });
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openDance(page, { song: STARLIT });
      await page.getByTestId('dance-video-toggle').click();
      const video = page.getByTestId('dance-video');
      const choice = (id: string) => page.locator(`[data-testid="dance-video-choice"][data-video-id="${id}"]`);
      await expect(video).toHaveAttribute('data-video-id', 'fxdancecov1');
      await expect(page.getByTestId('dance-video-choice')).toHaveCount(2);
      await seekTo(page, 40);
      await pressSecondary(page, 'play');
      await expect.poll(async () => near((await secondaryPlayerState(page))!.time, (await fakePlayerState(page))!.time + 3), { timeout: 5000 }).toBe(true);
      await choice('fxdancemir1').click();
      await expect(video).toHaveAttribute('data-video-id', 'fxdancemir1');
      await expect(choice('fxdancemir1')).toHaveAttribute('aria-pressed', 'true');
      await pressSecondary(page, 'play');
      await expect.poll(async () => near((await secondaryPlayerState(page))!.time, (await fakePlayerState(page))!.time - 2), { timeout: 5000 }).toBe(true);

      // Only learned dances have a coach (D-104): the song has none, its dance videos are there all the same.
      await admin.setSetting('dance.config', { learnedOnly: true });
      await page.reload();
      await playSong(page, STARLIT.query, STARLIT.title);
      await page.getByTestId('dance-toggle').click();
      await expect(video).toBeVisible();
      await expect(page.getByTestId('dance-video-choice')).toHaveCount(2);
      await page.getByTestId('dance-video-toggle').click();
      await expect(video).toHaveCount(0);
      await expect(page.getByTestId('dance-unsupported')).toBeVisible();
      await expect(page.getByTestId('dance-video-toggle')).toBeVisible();
      expect(pageErrors).toEqual([]);
    } finally {
      for (const id of ['fxdancecov1', 'fxdancemir1']) await put(id, { verdict: '', offsetSec: 0 });
      await admin.delete('/dance/finds/songs/fxdancekar1');
    }
  });

  test('dance videos and the music video are chosen apart, each from its own start [F-M12-47]', async ({ page, admin, pageErrors }) => {
    const url = '/dance/finds/songs/fxdancekar1/videos';
    await admin.post(url, { text: 'https://youtu.be/fxdancecov1' });
    await admin.post(url, { text: 'https://youtu.be/fxdancemv01', kind: 'mv' });
    await admin.put(`${url}/fxdancecov1`, { verdict: 'use', offsetSec: 3 });
    await admin.put(`${url}/fxdancemv01`, { verdict: 'use', offsetSec: 6, sections: [{ fromSec: 0, offsetSec: 0 }, { fromSec: 60, offsetSec: 20 }], sound: 'parts' });
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await openDance(page, { song: STARLIT });
      await page.getByTestId('dance-video-toggle').click();
      const video = page.getByTestId('dance-video');
      await expect(video).toHaveAttribute('data-video-id', 'fxdancecov1');
      await expect(page.getByTestId('dance-video-kind-dance')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('dance-video-choices')).toHaveCount(0);
      expect(await horizontalOverflow(page)).toBe(0);
      await page.getByTestId('dance-video-kind-mv').click();
      await expect(video).toHaveAttribute('data-video-id', 'fxdancemv01');
      await expect(video).toHaveAttribute('data-start', '6');
      // D-147: another version of the song: from 60 s on it is 20 s further ahead.
      await pressSecondary(page, 'play');
      const ahead = async () => Math.round((await secondaryPlayerState(page))!.time - (await fakePlayerState(page))!.time);
      await seekTo(page, 20);
      await expect.poll(ahead, { timeout: 5000 }).toBe(6);
      await seekTo(page, 58);
      await expect.poll(ahead, { timeout: 8000 }).toBe(26);
      await seekTo(page, 20);
      await expect.poll(ahead, { timeout: 5000 }).toBe(6);
      await page.getByTestId('dance-video-kind-dance').click();
      await expect(video).toHaveAttribute('data-video-id', 'fxdancecov1');
      expect(pageErrors).toEqual([]);
    } finally {
      for (const id of ['fxdancecov1', 'fxdancemv01']) await admin.put(`${url}/${id}`, { verdict: '', offsetSec: 0, sections: [], sound: '' });
      await admin.delete('/dance/finds/songs/fxdancekar1');
    }
  });

  test('a song without a dance video keeps the character and says why; the operator can switch the video off [F-M12-14]', async ({ page, admin, request, server, pageErrors }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDance(page);
    await page.getByTestId('dance-video-toggle').click();
    await expect(page.getByTestId('dance-video-notice').locator('[data-reason]')).toHaveAttribute('data-reason', 'none');
    await expect(danceStage(page)).toBeVisible();
    await expect(page.getByTestId('dance-video')).toHaveCount(0);
    expect(await secondaryPlayerState(page)).toBeNull();

    const features = (await (await request.get(`${server.url}/api/config`)).json()) as { features: Record<string, boolean> };
    await admin.setSetting('features', { ...features.features, danceVideo: false });
    await page.reload();
    await playSong(page, DANCE_SONG.query, DANCE_SONG.title);
    await page.getByTestId('dance-toggle').click();
    await expect(dancePanel(page)).toHaveAttribute('data-status', /ready|offline/);
    await expect(page.getByTestId('dance-video-toggle')).toHaveCount(0);
    await expect(danceStage(page)).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('on a phone the dance video keeps YouTube\'s minimum size [F-M12-14]', async ({ page, pageErrors }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openDance(page, { song: STARLIT });
    await page.getByTestId('dance-video-toggle').click();
    const frame = page.getByTestId('fake-youtube-player-secondary');
    await expect(frame).toHaveAttribute('data-video-id', 'fxdancepr01');
    const box = await boxOf(frame);
    expect(box.width).toBeGreaterThanOrEqual(200);
    expect(box.height).toBeGreaterThanOrEqual(200);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(pageErrors).toEqual([]);
  });
});

test.describe('dance characters [M13]', () => {
  // These tests are about the coach before D-104: practice routine and registered choreography.
  test.beforeEach(async ({ admin }) => useLegacyDance(admin));

  test('twenty characters to choose from; the choice stays when the song changes and is reset in the settings [S17][F-M13-01][F-M13-03]', async ({ page, pageErrors }) => {
    test.slow(); // Twenty models are loaded.
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDance(page);
    const select = page.getByTestId('dance-character');
    const stage = danceStage(page);
    expect((await select.locator('option').allTextContents()).sort()).toEqual(['Bella', 'Cherry', 'Elia', 'Hangyeol', 'Haru', 'Kai', 'Leo', 'Luna', 'Ming', 'Momo', 'Mori', 'Neo', 'Nyra', 'Onel', 'Rena', 'Seya', 'Tavi', 'Teo', 'Veyr', 'Zara']);
    await expect(stage).toHaveAttribute('data-character', 'basic');

    // Every character is drawn by the same stage and dances the same move.
    // (Read once the song stands still: a playing song may go on to the next move in between.)
    await pauseSong(page);
    const move = await moveOf(page);
    const pictures = new Set<string>();
    for (const id of ['idol', 'haru', 'ninja', 'animal', 'bella', 'robot', 'mori', 'cherry', 'rena', 'luna', 'kai', 'teo', 'ming', 'elia', 'leo', 'zara', 'momo', 'neo', 'hangyeol', 'basic']) {
      await select.selectOption(id);
      await expect(stage).toHaveAttribute('data-character', id);
      await expect(stage).toHaveAttribute('data-renderer', '3d');
      await page.waitForTimeout(250);
      pictures.add((await stage.screenshot()).toString('base64'));
    }
    expect(pictures.size).toBe(20);
    expect(await moveOf(page)).toBe(move);
    await expect(page.getByTestId('dance-notice')).toHaveCount(0);

    // The choice is kept for the next song and after a reload.
    await select.selectOption('robot');
    await page.getByTestId('dance-close').click();
    await card(page, OTHER_SONG.title).getByTestId('play-now').click();
    await expectPlaying(page, OTHER_SONG.title);
    await page.getByTestId('dance-toggle').click();
    await expect(stage).toHaveAttribute('data-character', 'robot');
    await page.reload();
    await page.getByTestId('dance-toggle').click();
    await expect(stage).toHaveAttribute('data-character', 'robot');
    await expect(select).toHaveValue('robot');

    // Reset in the user settings.
    await page.getByTestId('open-settings').click();
    await page.getByTestId('settings-dance-reset').click();
    await expect(page.getByTestId('settings-dance-reset')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(stage).toHaveAttribute('data-character', 'basic');
    expect(pageErrors).toEqual([]);
  });

  test('other characters dance the same moves beside and behind the coach; 1, 2, 3 or 5, kept on this device [F-M13-06]', async ({ page, pageErrors }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDance(page);
    const crew = page.getByTestId('dance-crew');
    const backups = page.getByTestId('dance-stage-backup');
    const stage = danceStage(page);
    // Held still: a computer without a graphics chip changes to the 2D view after some seconds of dancing (D-209).
    await pauseSong(page);

    // A computer starts with three: two others, smaller, behind the coach and out of the screen reader's way.
    await expect(crew).toHaveAttribute('data-crew', '3');
    await expect(backups).toHaveCount(2);
    await expect(option(page, 'dance-crew-count', '3')).toHaveAttribute('aria-checked', 'true');
    const coachId = await stage.getAttribute('data-character');
    for (const backup of await backups.all()) {
      await expect(backup).toHaveAttribute('aria-hidden', 'true');
      await expect(backup).toHaveAttribute('data-renderer', '3d');
      expect(await backup.getAttribute('data-character')).not.toBe(coachId);
      const box = await boxOf(backup);
      const coach = await boxOf(stage);
      expect(box.height).toBeLessThan(coach.height);
      expect(box.x + box.width / 2).not.toBeCloseTo(coach.x + coach.width / 2, 0);
    }
    expect(await stage.evaluate((element) => Number(getComputedStyle(element).zIndex))).toBeGreaterThan(await backups.first().evaluate((element) => Number(getComputedStyle(element).zIndex)));

    // They dance with the coach: the picture moves while the song plays.
    await page.getByTestId('player-toggle').click();
    await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
    const before = (await backups.first().screenshot()).toString('base64');
    await page.waitForTimeout(600);
    expect((await backups.first().screenshot()).toString('base64')).not.toBe(before);

    // Five: four others, all different from the coach; one: the coach alone. The choice is kept.
    await option(page, 'dance-crew-count', '5').click();
    await expect(backups).toHaveCount(4);
    expect(new Set(await backups.evaluateAll((elements) => elements.map((element) => element.getAttribute('data-character')))).size).toBe(4);
    await option(page, 'dance-crew-count', '1').click();
    await expect(backups).toHaveCount(0);
    await expect(stage).toBeVisible();
    await page.reload();
    await page.getByTestId('dance-toggle').click();
    await expect(crew).toHaveAttribute('data-crew', '1');
    await expect(backups).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('two dance side by side at the same size [F-M13-07]', async ({ page, pageErrors }) => {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await openDance(page);
      // Held still: on a slow computer the canvas is replaced when the 2D view takes over (D-209).
      await pauseSong(page);
      await page.getByTestId('dance-character').selectOption('kai');
      await option(page, 'dance-crew-count', '2').click();
      const partner = page.getByTestId('dance-stage-backup');
      await expect(page.getByTestId('dance-crew')).toHaveAttribute('data-crew', '2');
      await expect(partner).toHaveCount(1);
      await expect(danceStage(page)).toHaveAttribute('data-character', 'kai');
      // Two canvases of one size, as far left of the middle as right of it.
      const stage = await boxOf(danceStage(page));
      const coach = await boxOf(danceStage(page).locator('canvas'));
      const other = await boxOf(partner.locator('canvas'));
      expect(other.height).toBeCloseTo(coach.height, 0);
      expect(other.width).toBeCloseTo(coach.width, 0);
      expect(other.x - coach.x).toBeGreaterThan(stage.width * 0.3);
      expect((coach.x + other.x) / 2).toBeCloseTo(stage.x, 0);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    }
    expect(pageErrors).toEqual([]);
  });

  test('the visitor chooses a stage; everybody dances on it in one picture, and it is kept on this device [F-M13-08][F-M13-09]', async ({ page, pageErrors }) => {
    test.slow(); // Each stage is drawn on the processor here.
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await openDance(page);
      const stage = danceStage(page);
      const place = page.getByTestId('dance-place');
      // Held still: a computer without a graphics chip loses the stage after some seconds of dancing.
      await pauseSong(page);
      await place.selectOption('classic');
      await expect(stage).toHaveAttribute('data-scenery', 'none');
      await option(page, 'dance-crew-count', '3').click();
      await expect(page.getByTestId('dance-stage-backup')).toHaveCount(2);
      const plain = (await stage.screenshot()).toString('base64');

      const pictures = new Set([plain]);
      for (const id of ['street', 'concert']) {
        await place.selectOption(id);
        await expect(stage).toHaveAttribute('data-scenery', id, { timeout: 20_000 });
        await expect(stage).toHaveAttribute('data-renderer', '3d');
        await expect(stage).toHaveAttribute('data-partners', '2');
        await expect(page.getByTestId('dance-stage-backup')).toHaveCount(0);
        await expect(page.getByTestId('dance-place-notice')).toHaveCount(0);
        await page.waitForTimeout(1500);
        pictures.add((await stage.screenshot({ path: process.env.STAGE_SHOTS ? `${process.env.STAGE_SHOTS}/${id}-${viewport.width}.png` : undefined })).toString('base64'));
      }
      expect(pictures.size).toBe(3);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      if (process.env.STAGE_SHOTS) await page.screenshot({ path: `${process.env.STAGE_SHOTS}/page-${viewport.width}.png` });
    }
    await page.reload();
    await page.getByTestId('dance-toggle').click();
    await expect(page.getByTestId('dance-place')).toHaveValue('concert');
    expect(pageErrors).toEqual([]);
  });

  test('a stage that is too slow for the device is taken away with a notice, and the dance goes on [F-M13-08][F-M13-09]', async ({ page, pageErrors }) => {
    test.slow();
    // Pictures that come only every 100 ms, whatever this computer can do.
    await page.addInitScript(() => {
      const next = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (run) => window.setTimeout(() => next(run), 100);
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDance(page);
    await page.getByTestId('dance-place').selectOption('street');
    await expect(page.getByTestId('dance-place-notice').or(page.getByTestId('dance-notice'))).toBeVisible({ timeout: 30_000 });
    const stage = danceStage(page);
    await expect(stage).toHaveAttribute('data-scenery', 'none');
    await expect(page.getByTestId('dance-stage-backup')).toHaveCount(2);
    const beat = await panelNumber(page, 'data-beat');
    await waitForBeat(page, beat + 2);
    expect(pageErrors).toEqual([]);
  });

  test('a phone starts with the coach alone and can add the others [F-M13-06]', async ({ page, pageErrors }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDance(page);
    await expect(page.getByTestId('dance-crew')).toHaveAttribute('data-crew', '1');
    await expect(page.getByTestId('dance-stage-backup')).toHaveCount(0);
    await option(page, 'dance-crew-count', '3').click();
    await expect(page.getByTestId('dance-stage-backup')).toHaveCount(2);
    // The others stay inside the coach's stage.
    const stage = await boxOf(danceStage(page));
    for (const backup of await page.getByTestId('dance-stage-backup').all()) {
      const box = await boxOf(backup);
      expect(box.x).toBeGreaterThanOrEqual(stage.x - 1);
      expect(box.x + box.width).toBeLessThanOrEqual(stage.x + stage.width + 1);
    }
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(pageErrors).toEqual([]);
  });

  test('a character that is no longer offered is replaced by the basic dancer, with a notice [F-M13-04]', async ({ page, admin, pageErrors }) => {
    await openDance(page);
    await page.getByTestId('dance-character').selectOption('ninja');
    await expect(danceStage(page)).toHaveAttribute('data-character', 'ninja');

    // The operator takes the ninja away.
    await admin.setSetting('dance.config', { learnedOnly: false, characters: { enabled: ['basic', 'idol'], defaultId: 'idol' }, basicPractice: true, defaultBpm: 100, prefer3d: true, cameraModelPath: '' });
    await page.reload();
    await page.getByTestId('dance-toggle').click();
    // The dancer's choice cannot be shown: the standard character dances instead and the coach says why.
    await expect(danceStage(page)).toHaveAttribute('data-character', 'idol');
    await expect(page.getByTestId('dance-notice').locator('[data-notice="unavailable"]')).toContainText('not available');
    await expect(page.getByTestId('dance-character').locator('option')).toHaveCount(2);
    await expect(dancePanel(page)).toHaveAttribute('data-status', 'ready');
    expect(pageErrors).toEqual([]);
  });

  test('a device without 3D gets the simple 2D view and the coach still works [F-M13-05]', async ({ page, pageErrors }) => {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        if (/webgl/i.test(type)) return null;
        return (original as (...args: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof original;
    });
    await openDance(page);
    const stage = danceStage(page);
    await expect(stage).toHaveAttribute('data-renderer', '2d');
    await expect(page.getByTestId('dance-notice').locator('[data-notice="engine"]')).toContainText('simplified view');
    await waitForBeat(page, 2);
    // Held in the first move, also on a slow computer.
    await pauseSong(page);
    await seekTo(page, 1.5);
    await expect(page.getByTestId('dance-move-name')).toHaveText('Step and turn');
    // Something is drawn: the 2D picture changes with the character.
    await page.waitForTimeout(200);
    const basic = (await stage.screenshot()).toString('base64');
    await page.getByTestId('dance-character').selectOption('robot');
    await expect(stage).toHaveAttribute('data-character', 'robot');
    await page.waitForTimeout(200);
    expect((await stage.screenshot()).toString('base64')).not.toBe(basic);
    expect(pageErrors).toEqual([]);
  });

  test('the operator can give every device the 2D view [F-M13-05]', async ({ page, admin }) => {
    await admin.setSetting('dance.config', { learnedOnly: false, characters: { enabled: ['basic', 'idol', 'robot', 'ninja', 'animal'], defaultId: 'robot' }, basicPractice: true, defaultBpm: 90, prefer3d: false, cameraModelPath: '' });
    await openDance(page);
    await expect(danceStage(page)).toHaveAttribute('data-renderer', '2d');
    // The operator's standard character and tempo apply until the dancer chooses.
    await expect(danceStage(page)).toHaveAttribute('data-character', 'robot');
    await expect(page.getByTestId('dance-tempo')).toHaveAttribute('data-bpm', '90');
    await expect(page.getByTestId('dance-notice')).toHaveCount(0);
  });
});

test.describe('camera motion analysis [M12 §16]', () => {
  // These tests are about the coach before D-104: practice routine and registered choreography.
  test.beforeEach(async ({ admin }) => useLegacyDance(admin));

  test('the camera is switched on only after the dancer agrees, the score is marked as a guide, and nothing is sent to the server [F-M12-10][F-M12-12]', async ({ page, pageErrors }) => {
    await installFakeCamera(page);
    const pose = await installFakePoseEngine(page);
    await openDance(page);
    const camera = page.getByTestId('dance-camera');
    await expect(camera).toHaveAttribute('data-state', 'off');
    await expect(camera).toContainText('Experimental');
    expect((await cameraState(page)).calls).toBe(0);
    expect(pose.loads()).toBe(0);

    // Asking is not agreeing: the dialog explains, and "cancel" leaves the camera untouched.
    await page.getByTestId('dance-camera-start').click();
    const consent = page.getByTestId('dance-camera-consent');
    await expect(consent).toContainText('analysed on this device only');
    await expect(consent).toContainText('Nothing is uploaded or saved');
    await expect(consent).toContainText('only a guide');
    expect((await cameraState(page)).calls).toBe(0);
    await page.getByTestId('dance-camera-decline').click();
    await expect(consent).toHaveCount(0);
    await expect(camera).toHaveAttribute('data-state', 'off');
    expect((await cameraState(page)).calls).toBe(0);
    expect(pose.loads()).toBe(0);

    // Agree: now — and only now — the camera is asked for and the estimator is loaded from this site.
    const sent: Request[] = [];
    page.on('request', (request) => sent.push(request));
    const sockets: string[] = [];
    page.on('websocket', (socket) => sockets.push(socket.url()));
    await page.getByTestId('dance-camera-start').click();
    await page.getByTestId('dance-camera-agree').click();
    await expect(camera).toHaveAttribute('data-state', 'on');
    expect((await cameraState(page)).calls).toBe(1);
    expect(pose.loads()).toBe(1);
    await expect(page.getByTestId('dance-camera-video')).toBeVisible();

    // The dancer is compared with the coach: arms, direction, timing and a score — marked as a guide.
    await expect.poll(async () => Number(await camera.getAttribute('data-frames')), { timeout: 15_000 }).toBeGreaterThan(5);
    await expect(camera).toHaveAttribute('data-person', 'true');
    const score = page.getByTestId('dance-camera-score');
    await expect(score).toHaveText(/^\d{1,3}$/);
    await expect(camera).toContainText('Arm similarity');
    await expect(camera).toContainText('Body direction');
    await expect(camera).toContainText('Timing');
    await expect(page.getByTestId('dance-camera-sound')).toContainText('Bluetooth');
    const value = Number(await camera.getAttribute('data-score'));
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(100);
    await expect(page.getByTestId('dance-camera-reference')).toContainText('for reference only');
    // The estimator ran on this device (its graphics chip, D-136) with one person.
    const options = await page.evaluate(() => (window as unknown as { __gkPose: { options: { baseOptions: { delegate: string }; numPoses: number } } }).__gkPose.options);
    expect(options.baseOptions.delegate).toBe('GPU');
    expect(options.numPoses).toBe(1);

    // Nothing left the browser while the camera was on: no upload, no socket — only the estimator file was fetched.
    await page.waitForTimeout(1200);
    const uploads = sent.filter((request) => request.method() !== 'GET' || request.postData() !== null);
    expect(uploads.map((request) => `${request.method()} ${request.url()}`)).toEqual([]);
    expect(sent.map((request) => new URL(request.url()).pathname).filter((path) => !path.startsWith('/pose/') && !path.startsWith('/api/dance'))).toEqual([]);
    expect(sockets).toEqual([]);

    // A paused song has nothing new to compare with: the score so far stays (D-136).
    await pauseSong(page);
    await expect(page.getByTestId('dance-camera-timing')).toHaveText('–');
    await expect(score).toHaveText(/^\d{1,3}$/);

    // Switching off releases the camera at once.
    await page.getByTestId('dance-camera-stop').click();
    await expect(camera).toHaveAttribute('data-state', 'off');
    expect((await cameraState(page)).stopped).toBeGreaterThanOrEqual(1);
    expect(await page.evaluate(() => (window as unknown as { __gkPose: { closed: boolean } }).__gkPose.closed)).toBe(true);
    await expect(page.getByTestId('dance-camera-video')).toBeHidden();
    // The agreement is not remembered: the next time the dialog comes again.
    await page.getByTestId('dance-camera-start').click();
    await expect(page.getByTestId('dance-camera-consent')).toBeVisible();
    expect((await cameraState(page)).calls).toBe(1);
    expect(pageErrors).toEqual([]);
  });

  test('every phone is scored on the same moments of the song: pictures are taken on a fixed grid, read in turn, and a slower phone reads fewer in between [F-M12-46]', async ({ page, browser, baseURL, pageErrors }) => {
    test.slow(); // Three phones one after the other, each with its own song and character.
    type Pose = { options: { baseOptions: { delegate: string } }; detections: number; kinds: Record<string, number>; stamps: number[] };
    const poseOf = (target: typeof page) => target.evaluate(() => (window as unknown as { __gkPose: Pose }).__gkPose);
    const number = async (target: typeof page, attribute: string) => Number(await target.getByTestId('dance-camera').getAttribute(attribute));
    const turnOn = async (target: typeof page) => {
      await target.getByTestId('dance-camera-start').click();
      await target.getByTestId('dance-camera-agree').click();
      await expect(target.getByTestId('dance-camera')).toHaveAttribute('data-state', 'on', { timeout: 20_000 });
    };
    // Both numbers of the same moment: read one after the other, a busy computer reads more in between.
    const counted = (target: typeof page) =>
      target.getByTestId('dance-camera').evaluate((el) => ({ exam: Number(el.getAttribute('data-exam')), frames: Number(el.getAttribute('data-frames')) }));
    // Counted against the time of the song that really went by: on a busy computer three seconds take longer.
    const expectTwoASecond = async (target: typeof page) => {
      const read = () =>
        target.evaluate(() => ({
          exam: Number(document.querySelector('[data-testid="dance-camera"]')!.getAttribute('data-exam')),
          atMs: performance.now(),
        }));
      const from = await read();
      await target.waitForTimeout(3000);
      const to = await read();
      const due = ((to.atMs - from.atMs) / 1000) * 2;
      expect(to.exam - from.exam).toBeGreaterThanOrEqual(due - 2);
      expect(to.exam - from.exam).toBeLessThanOrEqual(due + 2);
    };

    // A fast phone: the graphics chip, eight pictures a second, two of them test moments.
    await installFakeCamera(page);
    await installFakePoseEngine(page);
    await openDance(page);
    await turnOn(page);
    const camera = page.getByTestId('dance-camera');
    await expect(camera).toHaveAttribute('data-tier', 'fast');
    await expect(camera).toHaveAttribute('data-delegate', 'GPU');
    await expect.poll(() => number(page, 'data-exam'), { timeout: 15_000 }).toBeGreaterThanOrEqual(6);
    const { exam, frames } = await counted(page);
    // About four pictures read for every test picture (eight a second against two); a busy computer
    // leaves some of those in between out, a slow phone (below) all of them.
    expect(frames).toBeGreaterThanOrEqual(exam * 2);
    expect(frames).toBeLessThanOrEqual(exam * 4 + 12);
    // Pictures are taken first (a copy of the camera picture) and read in the order they were taken.
    const pose = await poseOf(page);
    expect(pose.kinds.CANVAS ?? 0).toBeGreaterThanOrEqual(frames - 1);
    expect(pose.kinds.VIDEO ?? 0).toBeLessThanOrEqual(4);
    expect([...pose.stamps].sort((a, b) => a - b)).toEqual(pose.stamps);
    // The score is the moves alone, the timing a word beside it — never a number of seconds.
    await expect(page.getByTestId('dance-camera-score')).toHaveText(/^\d{1,3}$/);
    await expect(page.getByTestId('dance-camera-timing')).toHaveAttribute('data-grade', /^(unsure|onBeat|slightlyLate|slightlyEarly|veryLate|veryEarly)$/);
    await expect(page.getByTestId('dance-camera-timing')).not.toContainText(/\d/);
    // Two test moments per second of the song: in three more seconds, about six more.
    await expectTwoASecond(page);
    // Paused: everything taken is read, and the score of the song so far stays on screen.
    await pauseSong(page);
    await expect(camera).toHaveAttribute('data-waiting', '0');
    await expect(page.getByTestId('dance-camera-score')).toHaveText(/^\d{1,3}$/);
    expect(pageErrors).toEqual([]);

    // A slow phone (each reading takes 0.2 s) and one without a usable graphics chip.
    for (const [engine, tier, delegate] of [
      ['slow', 'slow', 'GPU'],
      ['no-gpu', 'fast', 'CPU'],
    ] as const) {
      const context = await browser.newContext({ baseURL, locale: 'en-US' });
      const other = await context.newPage();
      await installFakeYouTube(other);
      await installFakeCamera(other);
      await installFakePoseEngine(other, engine);
      await openDance(other);
      await turnOn(other);
      const otherCamera = other.getByTestId('dance-camera');
      await expect(otherCamera).toHaveAttribute('data-tier', tier);
      await expect(otherCamera).toHaveAttribute('data-delegate', delegate);
      await expect.poll(() => number(other, 'data-exam'), { timeout: 20_000 }).toBeGreaterThanOrEqual(6);
      if (engine === 'slow') {
        // Only the test pictures are read — the same two a second as on the fast phone, none left out.
        const { exam: slowExam, frames: slowFrames } = await counted(other);
        expect(slowFrames).toBeLessThanOrEqual(slowExam + 2);
        await expectTwoASecond(other);
        await expect(other.getByTestId('dance-camera-score')).toHaveText(/^\d{1,3}$/);
      } else {
        expect(await other.evaluate(() => (window as unknown as { __gkPoseAsked: string[] }).__gkPoseAsked)).toEqual(['GPU', 'CPU']);
      }
      await context.close();
    }
  });

  test('a refused or missing camera, or an estimator that does not load, leaves the coach working [F-M12-13]', async ({ page, browser, baseURL }) => {
    // Permission refused.
    await installFakeCamera(page, 'deny');
    await installFakePoseEngine(page);
    await openDance(page);
    await page.getByTestId('dance-camera-start').click();
    await page.getByTestId('dance-camera-agree').click();
    await expect(page.getByTestId('dance-camera-error').locator('[data-code]')).toHaveAttribute('data-code', 'DANCE_CAMERA_DENIED');
    await expect(page.getByTestId('dance-camera-error')).toContainText('works without the camera');
    await expect(page.getByTestId('dance-camera')).toHaveAttribute('data-state', 'off');
    await expect(dancePanel(page)).toHaveAttribute('data-playing', 'true');
    await waitForBeat(page, 2);
    // Nobody looks at this one any more: it need not go on dancing beside the next ones.
    await page.close();

    // No camera at all, and an estimator that cannot be loaded.
    for (const [camera, engine, code] of [
      ['missing', 'person', 'DANCE_CAMERA_UNAVAILABLE'],
      ['allow', 'broken', 'DANCE_ANALYSIS_UNAVAILABLE'],
    ] as const) {
      const context = await browser.newContext({ baseURL, locale: 'en-US' });
      const other = await context.newPage();
      await installFakeYouTube(other);
      await installFakeCamera(other, camera);
      await installFakePoseEngine(other, engine);
      await openDance(other);
      await other.getByTestId('dance-camera-start').click();
      await other.getByTestId('dance-camera-agree').click();
      await expect(other.getByTestId('dance-camera-error').locator('[data-code]')).toHaveAttribute('data-code', code);
      await expect(other.getByTestId('dance-camera')).toHaveAttribute('data-state', 'off');
      if (camera === 'allow') expect((await cameraState(other)).stopped).toBeGreaterThanOrEqual(1);
      await expect(danceStage(other)).toBeVisible();
      await expect(dancePanel(other)).toHaveAttribute('data-playing', 'true');
      await context.close();
    }
  });

  test('the pose estimator is served by this site itself [F-M12-12]', async ({ request, server }) => {
    const bundle = await request.get(`${server.url}/pose/vision_bundle.mjs`);
    expect(bundle.status()).toBe(200);
    expect(bundle.headers()['content-type']).toMatch(/javascript/);
    const wasm = await request.head(`${server.url}/pose/wasm/vision_wasm_internal.wasm`);
    expect(wasm.status()).toBe(200);
    expect(wasm.headers()['content-type']).toBe('application/wasm');
    // The camera may be used by this site only, and the estimator's WebAssembly may run.
    const home = await request.get(`${server.url}/en/`);
    expect(home.headers()['permissions-policy']).toContain('camera=(self)');
    expect(home.headers()['content-security-policy']).toContain("'wasm-unsafe-eval'");
  });
});

test.describe('learned choreography [M12 D-104]', () => {
  test('only songs with learned choreography are danced; they are marked in lists, the coach follows the video time and shows its skill score; there is no difficulty to choose [S16][F-M12-02][F-M12-17][F-M12-32]', async ({ page, admin, danceAdmin, pageErrors }) => {
    void danceAdmin; // what this test learns is removed afterwards
    await installFakeCamera(page);
    await installFakePoseEngine(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await presetFakeYouTube(page, { defaultDuration: SONG_SECONDS });
    await page.goto('/en/');
    const learnedVideo = await videoIdOf(page, DANCE_SONG.query, DANCE_SONG.title);
    // Learned from the song's own video here; songs that found a dance video use it the same way (tests/integration).
    await admin.put(`/dance/learned/${learnedVideo}`, { document: learnedDocument(learnedVideo), title: 'Dance practice' });

    // Songs are marked in the lists: the learned one, not the other.
    await playSong(page, OTHER_SONG.query, OTHER_SONG.title);
    await expect(card(page, DANCE_SONG.title).getByTestId('song-dance-badge')).toContainText('Dance');
    await expect(card(page, OTHER_SONG.title).getByTestId('song-dance-badge')).toHaveCount(0);
    await card(page, DANCE_SONG.title).getByTestId('reserve').click();
    const waiting = page.locator(`[data-testid="queue-item"][data-video-id="${learnedVideo}"]`);
    await expect(waiting.getByTestId('song-dance-badge')).toHaveCount(1);

    // A song that was not learned: the coach says so; no practice moves.
    await page.getByTestId('dance-toggle').click();
    await expect(dancePanel(page)).toHaveAttribute('data-status', 'ready');
    await expect(page.getByTestId('dance-unsupported')).toContainText('No learned choreography yet');
    await expect(page.getByTestId('dance-unsupported')).toContainText('marked “Dance”');
    await expect(danceStage(page)).toHaveCount(0);

    // The learned song is next: the coach dances it.
    await page.getByTestId('player-next').click();
    await expectPlaying(page, DANCE_SONG.title);

    const panel = dancePanel(page);
    await expect(panel).toHaveAttribute('data-source', 'learned');
    await expect(page.getByTestId('dance-support')).toHaveAttribute('data-learned', 'true');
    await expect(page.getByTestId('dance-support')).toHaveText('Original choreography');
    await expect(page.getByTestId('dance-move-name')).toHaveText('Original choreography');
    // D-118: how accurately the coach learned it, out of 100 (this clean scan scores 100).
    await expect(page.getByTestId('dance-skill-score')).toHaveAttribute('data-score', '100');
    await expect(page.getByTestId('dance-skill-score')).toHaveText('Dance coach skill 100');
    await expect(danceStage(page)).toBeVisible();
    // D-151: the original choreography only, no easier versions.
    await expect(panel.getByRole('radio', { name: /easy|medium|hard/i })).toHaveCount(0);
    // No made-up parts, moves or tempo for learned choreography.
    await expect(page.getByTestId('dance-sections')).toHaveCount(0);
    await expect(page.getByTestId('dance-tempo')).toHaveCount(0);
    await expect(page.getByTestId('dance-basic-note')).toHaveCount(0);
    await expect(page.getByTestId('dance-count')).toHaveCount(0);
    // It follows the video's time.
    const before = await panelNumber(page, 'data-beat');
    await expect.poll(() => panelNumber(page, 'data-beat'), { timeout: 10_000 }).toBeGreaterThan(before);

    // Shifted by hand when the dance video starts earlier or later than the song; kept on this device.
    const shift = page.getByTestId('dance-learned-shift');
    await expect(shift).toHaveAttribute('data-offset', '0');
    await page.getByTestId('dance-learned-later-1').click();
    await page.getByTestId('dance-learned-earlier').click();
    await expect(shift).toHaveAttribute('data-offset', '0.9');
    await expect(page.getByTestId('dance-learned-shift-value')).toHaveText('+0.9 s');
    await page.reload();
    await playSong(page, DANCE_SONG.query, DANCE_SONG.title);
    await page.getByTestId('dance-toggle').click();
    await expect(page.getByTestId('dance-learned-shift')).toHaveAttribute('data-offset', '0.9');
    await page.getByTestId('dance-learned-shift-reset').click();
    await expect(page.getByTestId('dance-learned-shift')).toHaveAttribute('data-offset', '0');

    // The camera compares the dancer with the learned moves.
    await page.getByTestId('dance-camera-start').click();
    await page.getByTestId('dance-camera-agree').click();
    await expect(page.getByTestId('dance-camera')).toHaveAttribute('data-state', 'on');
    await expect(page.getByTestId('dance-camera-score')).toHaveText(/^\d{1,3}$/, { timeout: 15_000 });
    expect(pageErrors).toEqual([]);
  });
});

test.describe('songs the coach can dance [M12 D-105]', () => {
  test('a jump the scan read is danced: the character leaves the floor and lands again, on a computer and a phone [F-M12-67]', async ({ page, admin, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: SONG_SECONDS });
    for (const [name, width, height] of [['pc', 1440, 900], ['phone', 412, 915]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto('/ko/');
      const video = await videoIdOf(page, DANCE_SONG.query, DANCE_SONG.title);
      await admin.put(`/dance/learned/${video}`, { document: learnedDocument(video, { jumps: true }), title: 'Jumps' });
      await playSong(page, DANCE_SONG.query, DANCE_SONG.title);
      await page.getByTestId('dance-toggle').click();
      await expect(dancePanel(page)).toHaveAttribute('data-source', 'learned');
      const stage = danceStage(page);
      await expect(stage).toBeVisible();
      await stage.scrollIntoViewIfNeeded();
      // Off the floor and on it again, as the video goes on.
      const jumping = () => stage.getAttribute('data-off-floor');
      await expect.poll(jumping, { timeout: 20_000, intervals: [30] }).toBe('true');
      await page.screenshot({ path: `test-results/d173-jump-${name}.png` });
      await expect.poll(jumping, { timeout: 20_000, intervals: [30] }).toBe('false');
      expect(await horizontalOverflow(page), name).toBeLessThanOrEqual(0);
    }
    expect(pageErrors).toEqual([]);
  });

  test('a song learned from a dance for two is danced by two, unless the visitor chose otherwise [F-M13-07]', async ({ page, admin, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: SONG_SECONDS });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/en/');
    const video = await videoIdOf(page, DANCE_SONG.query, DANCE_SONG.title);
    await admin.put(`/dance/learned/${video}`, { document: learnedDocument(video), title: 'Amazing Grace 2인 안무' });
    await playSong(page, DANCE_SONG.query, DANCE_SONG.title);
    await page.getByTestId('dance-toggle').click();
    await expect(dancePanel(page)).toHaveAttribute('data-source', 'learned');
    await expect(page.getByTestId('dance-crew')).toHaveAttribute('data-crew', '2');
    await expect(danceStage(page)).toHaveAttribute('data-character', 'basic');
    await expect(page.getByTestId('dance-stage-backup')).toHaveCount(1);
    // A choice of the visitor comes first.
    await page.getByTestId('dance-character').selectOption('mori');
    await expect(danceStage(page)).toHaveAttribute('data-character', 'mori');
    await option(page, 'dance-crew-count', '1').click();
    await expect(page.getByTestId('dance-stage-backup')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('knees that open and close are kept by the server and danced, on a computer and a phone [F-M12-68]', async ({ page, admin, request, server, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: SONG_SECONDS });
    for (const [name, width, height] of [['pc', 1440, 900], ['phone', 412, 915]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto('/ko/');
      const video = await videoIdOf(page, DANCE_SONG.query, DANCE_SONG.title);
      const document = learnedDocument(video, { knees: true });
      await admin.put(`/dance/learned/${video}`, { document, title: 'Knees' });
      const kept = JSON.stringify(await (await request.get(`${server.url}/api/dance/learned?videoId=${video}`)).json());
      expect(kept).toContain('legTwistL');
      await playSong(page, DANCE_SONG.query, DANCE_SONG.title);
      await page.getByTestId('dance-toggle').click();
      await expect(dancePanel(page)).toHaveAttribute('data-source', 'learned');
      const stage = danceStage(page);
      await expect(stage).toBeVisible();
      await stage.scrollIntoViewIfNeeded();
      // The first quarter of the two seconds opens the knees, the third closes them.
      for (const shot of [1, 2, 3, 4]) {
        await page.waitForTimeout(450);
        await page.screenshot({ path: `test-results/d174-knees-${name}-${shot}.png` });
      }
      expect(await horizontalOverflow(page), name).toBeLessThanOrEqual(0);
    }
    expect(pageErrors).toEqual([]);
  });

  test('the dance tab lists the learned songs to play or reserve; while a song plays the list folds away [F-M12-19][F-M12-58]', async ({ page, admin, request, server, danceAdmin, pageErrors }) => {
    void danceAdmin; // what this test learns is removed afterwards
    // A reviewed noraebang channel's song found its dance video, and that dance video was learned.
    await admin.post('/review/channels', { channel: 'UCfxsamplekar', country: 'KR' });
    try {
      const found = await request.get(`${server.url}/api/dance/video?videoId=fxdancekar1`);
      const dance = ((await found.json()) as { candidates: Array<{ videoId: string }> }).candidates[0]!.videoId;
      await admin.put(`/dance/learned/${dance}`, { document: learnedDocument(dance) });
      // D-113: shown once the operator checked where the moves start against the song.
      await publishLearned(admin, dance, 'fxdancekar1');

      await page.setViewportSize({ width: 390, height: 844 });
      await presetFakeYouTube(page, { defaultDuration: SONG_SECONDS });
      await page.goto('/en/');
      await page.getByTestId('nav-dance').click();
      await expect(page.getByTestId('dance-idle')).toBeVisible();
      const list = page.getByTestId('dance-songs');
      await expect(list).toHaveAttribute('data-status', 'ready');
      await expect(list.getByRole('heading', { level: 3 }).first()).toContainText('Songs Dance Coach can dance');
      const songs = list.getByTestId('dance-song');
      await expect(songs).toHaveCount(1);
      await expect(songs.first()).toHaveAttribute('data-video-id', 'fxdancekar1');
      expect(await horizontalOverflow(page)).toBe(0);

      // D-159: pressing a word selects nothing, so Chrome on Android has no word to look up.
      const words = [songs.first().getByTestId('song-dance-badge'), songs.first().getByTestId('song-badges').locator('> *').first(), songs.first().getByTestId('song-title'), dancePanel(page).getByRole('heading', { level: 2 }), list.getByRole('heading', { level: 3 }).first()];
      for (const word of words) {
        await expect(word).toBeVisible();
        await word.dblclick();
        expect(await page.evaluate(() => getSelection()?.toString().trim() ?? '')).toBe('');
      }

      await songs.first().getByTestId('play-now').click();
      await expect.poll(async () => (await fakePlayerState(page))?.videoId).toBe('fxdancekar1');
      await page.getByTestId('nav-dance').click();
      await expect(dancePanel(page)).toHaveAttribute('data-source', 'learned');
      // Folded while the song plays; opened on demand.
      const toggle = page.getByTestId('dance-songs-toggle');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(page.getByTestId('dance-songs-list')).toHaveCount(0);
      await toggle.click();
      await expect(page.getByTestId('dance-song')).toHaveCount(1);
      expect(pageErrors).toEqual([]);
    } finally {
      await admin.delete('/review/channels/UCfxsamplekar').catch(() => undefined);
    }
  });
});

roomTest.describe('Dance Coach on the TV [M07]', () => {
  roomTest('a phone remote switches Dance Coach on for the TV and sets its character [F-M07-07]', async ({ page: tv, admin, openDevice, pageErrors, deviceErrors }) => {
    // The TV dances learned choreography too (D-104).
    const learnedVideo = await videoIdOf(tv, DANCE_SONG.query, DANCE_SONG.title);
    await admin.put(`/dance/learned/${learnedVideo}`, { document: learnedDocument(learnedVideo) });
    try {
      await tvRemoteDance(tv, openDevice, pageErrors, deviceErrors);
    } finally {
      await cleanDanceData(admin);
    }
  });

  roomTest('a TV draws the coach and the others in one 3D picture, and notes how fast it draws [F-M13-10]', async ({ page: tv, admin, openDevice, pageErrors }) => {
    roomTest.slow(); // Drawn on the processor here.
    const learnedVideo = await videoIdOf(tv, DANCE_SONG.query, DANCE_SONG.title);
    await admin.put(`/dance/learned/${learnedVideo}`, { document: learnedDocument(learnedVideo) });
    try {
      const notes: string[] = [];
      tv.on('request', (request) => {
        if (request.url().endsWith('/api/errors')) notes.push(request.postData() ?? '');
      });
      await tv.setViewportSize(TV_VIEWPORT);
      const invite = await startTvRoom(tv);
      const phone = await openDevice('phone');
      await joinByLink(phone, invite.link, 'Mina');
      await search(phone, DANCE_SONG.query);
      await card(phone, DANCE_SONG.title).getByTestId('reserve').click();
      await expectPlaying(tv, DANCE_SONG.title);
      await tv.getByTestId('dance-toggle').click();
      const stage = tv.getByTestId('dance-stage');
      await expect(stage).toHaveAttribute('data-renderer', '3d');
      await expect(stage).toHaveAttribute('data-partners', '2');
      await expect(tv.getByTestId('dance-crew')).toHaveAttribute('data-crew', '3');
      await expect(tv.getByTestId('dance-stage-backup')).toHaveCount(0);
      await expect(tv.getByTestId('dance-crew').locator('canvas')).toHaveCount(1);
      if (process.env.STAGE_SHOTS) for (const second of [3, 6, 9, 20]) {
        await tv.waitForTimeout(second === 20 ? 11_000 : 3000);
        await tv.screenshot({ path: `${process.env.STAGE_SHOTS}/tv-${second}.png` });
      }
      await expect.poll(() => notes.some((note) => note.includes('DANCE_SPEED') && note.includes('ms a picture')), { timeout: 60_000 }).toBe(true);
      if (process.env.STAGE_SHOTS) console.log(notes.join('\n'));
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanDanceData(admin);
    }
  });
});

async function tvRemoteDance(tv: Page, openDevice: OpenDevice, pageErrors: string[], deviceErrors: string[]): Promise<void> {
  await tv.setViewportSize(TV_VIEWPORT);
  await presetFakeYouTube(tv, { defaultDuration: 240 });
  const invite = await startTvRoom(tv);
  const phone = await openDevice('phone');
  await joinByLink(phone, invite.link, 'Mina');
  await search(phone, DANCE_SONG.query);
  await card(phone, DANCE_SONG.title).getByTestId('reserve').click();
  await expectPlaying(tv, DANCE_SONG.title);
  await expect(tv.getByTestId('dance-panel')).toHaveCount(0);
  await expect(tv.getByTestId('tv-invite')).toBeVisible();

  // The remote has no character of its own: it sets the screen.
  await phone.getByTestId('open-screen-settings').click();
  await expect(phone.getByTestId('screen-dance')).toHaveAttribute('aria-checked', 'false');
  await expect(phone.getByTestId('screen-dance-character')).toHaveCount(0);
  await phone.getByTestId('screen-dance').click();
  const panel = tv.getByTestId('dance-panel');
  await expect(panel).toHaveAttribute('data-status', 'ready');
  await expect(tv.getByTestId('dance-stage')).toBeVisible();
  await expect(panel).toHaveAttribute('data-source', 'learned');
  await expect(tv.getByTestId('dance-move-name')).not.toBeEmpty();
  // On the TV the character has the side column: the video and the lyrics stay where they are.
  expect(overlap(await boxOf(tv.getByTestId('player-frame')), await boxOf(panel))).toBe(false);
  await expect(tv.getByTestId('tv-invite')).toHaveCount(0);
  await expect(tv.getByTestId('tv-queue')).toBeVisible();
  expect(await tv.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);

  await phone.getByTestId('screen-dance-character').selectOption('robot');
  await expect(tv.getByTestId('dance-stage')).toHaveAttribute('data-character', 'robot');
  await phone.getByTestId('screen-skin').selectOption({ index: 1 });
  await expect.poll(() => tv.evaluate(() => document.documentElement.getAttribute('data-skin'))).not.toBeNull();

  // Changed on the TV itself, the remote follows.
  await tv.getByTestId('dance-character').selectOption('ninja');
  await expect(phone.getByTestId('screen-dance-character')).toHaveValue('ninja');
  // D-215: the stage is chosen on the TV.
  await expect(tv.getByTestId('dance-place')).toBeVisible();
  expect(await tv.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);

  // And off again.
  await phone.getByTestId('screen-dance').click();
  await expect(panel).toHaveCount(0);
  await expect(tv.getByTestId('tv-invite')).toBeVisible();
  await expect(tv.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
  expect([...pageErrors, ...deviceErrors]).toEqual([]);
}
