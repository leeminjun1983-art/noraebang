import type { Page } from '@playwright/test';
import { STANCE, landmarksFromRig, solvePose } from '@gk/dance-coach';
import { openAdmin } from '../support/e2e';
import { expect, learnedDocument, test } from '../support/dance';
import { presetFakeYouTube } from '../support/fake-youtube';

/**
 * D-100 (trial): the coach learns a song's choreography from its dance video on the operator's
 * screen. The test browser has no real screen sharing and no model download, so a drawn stream
 * stands in for the shared tab and a stand-in reports three dancers; what is checked is the path
 * from the shared picture to the stored choreography that every visitor's coach reads.
 */

const SONG = 'LEARNsong01';
const DANCE = 'LEARNdance1';

/** `cutEveryMs`: the shared picture cuts between two very different shots this often (D-109). */
async function installFakes(page: Page, detectMs = 0, nobody = false, cutEveryMs = 0): Promise<void> {
  const shift = (points: ReturnType<typeof landmarksFromRig>, dx: number) => points.map((p) => ({ ...p, x: p.x + dx }));
  const stance = landmarksFromRig(solvePose(STANCE), { aspect: 16 / 9, scale: 0.4 });
  const armsUp = landmarksFromRig(solvePose({ ...STANCE, armRaiseL: 170, armRaiseR: 170 }), { aspect: 16 / 9, scale: 0.4 });
  await page.addInitScript(
    ({ stance, armsUp, left, right, detectMs, nobody, cutEveryMs }) => {
      const w = window as unknown as Record<string, unknown>;
      w.__gkLearnStats = { shares: 0, detections: 0 };
      const stats = w.__gkLearnStats as { shares: number; detections: number };
      navigator.mediaDevices.getDisplayMedia = async () => {
        stats.shares += 1;
        const canvas = document.createElement('canvas');
        canvas.width = 1280;
        canvas.height = 720;
        const context = canvas.getContext('2d')!;
        setInterval(() => {
          // A picture that changes slowly, as a dance practice room does (D-109: a fast change is a camera cut) ...
          const shot = cutEveryMs > 0 ? Math.floor(Date.now() / cutEveryMs) % 2 : 0;
          context.fillStyle = shot ? 'hsl(200 80% 70%)' : `hsl(${Math.floor(Date.now() / 1000) % 360} 40% 30%)`;
          context.fillRect(0, 0, canvas.width, canvas.height);
          // ... or another shot every so often.
          if (shot) {
            context.fillStyle = 'hsl(30 90% 50%)';
            context.fillRect(0, canvas.height / 2, canvas.width, canvas.height / 2);
          }
        }, 50);
        return canvas.captureStream(15);
      };
      w.__gkLearnEngine = async () => ({
        // Three dancers; the one in the centre raises the arms every other half second.
        detect: () => {
          stats.detections += 1;
          const until = performance.now() + detectMs;
          while (performance.now() < until) {
            // a slow computer
          }
          if (nobody) return [];
          const centre = Math.floor(performance.now() / 500) % 2 ? armsUp : stance;
          // D-107: the cover shows one person dancing.
          type FakePlayer = { videoId: string; state: number; destroyed?: boolean };
          const registry = w.__gkFakeYT as { players?: FakePlayer[]; secondary?: FakePlayer[] } | undefined;
          const players = [...(registry?.players ?? []), ...(registry?.secondary ?? [])];
          const cover = players.some((player) => !player.destroyed && player.state === 1 && player.videoId === 'fxdancecov1');
          return cover ? [centre] : [left, centre, right];
        },
        close: () => undefined,
      });
    },
    { stance, armsUp, left: shift(stance, -0.3), right: shift(stance, 0.3), detectMs, nobody, cutEveryMs },
  );
}

test.describe('Choreography learned from a dance video [M12]', () => {
  test('the operator shares this tab, the centre dancer is read while the video plays, and the stored moves are served for the song [F-M12-15]', async ({ page, request, server, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin; // what this test stores is removed afterwards
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { [DANCE]: 4 } });
    await installFakes(page);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    const learn = page.getByTestId('dance-learn');
    await expect(learn).toBeVisible();
    // The screen is in tabs: add videos, pending review, done, settings.
    await learn.getByTestId('dance-tab-done').click();
    await expect(learn.getByTestId('learn-list')).toContainText('None yet');
    // Saving needs the dance video only; the noraebang video is there to find it.

    await learn.getByTestId('dance-tab-add').click();
    await learn.getByTestId('learn-song').fill(SONG);
    await learn.getByTestId('learn-dance').fill(DANCE);
    await expect(learn.getByTestId('learn-start')).toBeDisabled();
    await learn.getByTestId('learn-share').click();
    await expect(learn.getByTestId('learn-share')).toBeDisabled();
    await learn.getByTestId('learn-start').click();

    // Read while the video plays, then finished when it ends.
    await expect(learn.getByTestId('learn-progress')).toContainText('3 dancers in view');
    await expect(learn.getByTestId('learn-result')).toBeVisible({ timeout: 15_000 });
    expect(Number(await learn.getByTestId('learn-result').getAttribute('data-coverage'))).toBeGreaterThanOrEqual(60);
    expect(await page.evaluate(() => (window as unknown as { __gkLearnStats: { shares: number } }).__gkLearnStats.shares)).toBe(1);

    // The three difficulties can be watched before saving.
    await learn.getByTestId('learn-difficulty-easy').click();
    await expect(learn.getByTestId('learn-difficulty-easy')).toHaveAttribute('aria-pressed', 'true');
    // Watched again from the start, the stick figure dances what was learned.
    await learn.getByTestId('learn-replay').click();
    await expect
      .poll(() => learn.getByTestId('learn-preview').evaluate((canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 && value > 0)))
      .toBe(true);

    await learn.getByTestId('learn-save').click();
    await expect(learn.getByTestId('learn-message')).toContainText('Saved');
    // Kept for the dance video, so every noraebang video that finds it uses it (D-101).
    await learn.getByTestId('dance-tab-done').click();
    await expect(learn.getByTestId('dance-tab-done')).toContainText('1');
    await expect(learn.locator(`[data-testid="learn-item"][data-video-id="${DANCE}"]`)).toBeVisible();
    // A row opens to show its details.
    await learn.locator(`[data-testid="learn-item"][data-video-id="${DANCE}"]`).getByTestId('learn-item-toggle').click();
    // How steady the learning was is recorded and shown (D-105): one clear dancer, no switches.
    await expect(learn.locator(`[data-testid="learn-item"][data-video-id="${DANCE}"]`).getByTestId('learn-item-quality')).toHaveAttribute('data-ok', 'true');
    // Why the visitors' list shows the song or not (D-105): the noraebang video entered is linked
    // to it (D-110), and that video is not in the review catalogue here.
    await expect(learn.locator(`[data-testid="learn-item"][data-video-id="${DANCE}"]`).getByTestId('learn-item-listing')).toContainText('Not in the review catalogue');
    expect(((await (await request.get(`${server.url}/api/dance/learned?videoId=${SONG}`)).json()) as { sourceVideoId: string }).sourceVideoId).toBe(DANCE);

    // What every visitor's coach reads: the centre dancer's arms go up and down.
    const served = await request.get(`${server.url}/api/dance/learned?videoId=${DANCE}`);
    expect(served.status()).toBe(200);
    const stored = (await served.json()) as { sourceVideoId: string; fps: number; dofs: string[]; frames: number[][] };
    expect(stored.sourceVideoId).toBe(DANCE);
    const raise = stored.dofs.indexOf('armRaiseL');
    const raised = stored.frames.filter((frame) => frame && (frame[raise] ?? 0) > 120).length;
    const lowered = stored.frames.filter((frame) => frame && (frame[raise] ?? 0) < 40).length;
    expect(raised).toBeGreaterThan(0);
    expect(lowered).toBeGreaterThan(0);

    // Removed from the dashboard, it is no longer served.
    await learn.getByTestId('learn-remove').click();
    await learn.getByTestId('learn-remove-yes').click();
    await expect(learn.locator('[data-testid="learn-item"]')).toHaveCount(0);
    expect((await request.get(`${server.url}/api/dance/learned?videoId=${DANCE}`)).status()).toBe(404);
    expect(pageErrors).toEqual([]);
  });

  test('on a slow computer the dance video plays slower, so no move is missed [F-M12-15]', async ({ page, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { [DANCE]: 30 } });
    await installFakes(page, 150);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    const learn = page.getByTestId('dance-learn');
    await learn.getByTestId('dance-tab-add').click();
    await learn.getByTestId('learn-song').fill(SONG);
    await learn.getByTestId('learn-dance').fill(DANCE);
    await learn.getByTestId('learn-share').click();
    await learn.getByTestId('learn-start').click();
    await expect(learn.getByTestId('learn-progress')).toHaveAttribute('data-rate', '0.5', { timeout: 10_000 });
    await expect(learn.getByTestId('learn-progress')).toContainText('playing at 0.5×');
    await learn.getByTestId('learn-stop').click();
    await expect(learn.getByTestId('learn-result')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('automatic learning goes through the most sung songs: a video that does not play waits for the operator, the next dance video is learned and saved [F-M12-16]', async ({ page, request, server, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(90_000);
    // Someone sang the song (the player's report), so it is in the list; its dance video is not looked up yet.
    const played = await request.post(`${server.url}/api/playback`, { headers: { origin: server.url }, data: { videoId: 'fxdancekar1', country: 'KR', outcome: 'ok' } });
    expect(played.ok()).toBe(true);
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await installFakes(page);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    const learn = page.getByTestId('dance-learn');
    await expect(learn.getByTestId('learn-queue')).toContainText('1 sung songs have no dance video looked up yet');

    await learn.getByTestId('learn-auto-start').click();
    const status = learn.getByTestId('learn-auto-status');
    await expect(status).toHaveAttribute('data-running', 'true');
    // D-107: one person dancing the song is looked for too, and the dancers of each video are
    // counted. The first does not play (the fake player refuses it): kept for the operator. The
    // practice video shows three dancers, the cover one: the cover is learned and saved.
    await expect(status).toHaveAttribute('data-dancers', '1', { timeout: 60_000 });
    await expect(status).toContainText('(1 dancer)');
    await expect(status).toHaveAttribute('data-running', 'false', { timeout: 60_000 });
    await expect(status).toHaveAttribute('data-kept', '1');
    await expect(status).toHaveAttribute('data-review', '1');
    await expect(status).toContainText('Nothing more to learn for now');
    // What was saved is under "done"; what was not stays under "pending review".
    await learn.getByTestId('dance-tab-done').click();
    await expect(learn.locator('[data-testid="learn-item"][data-video-id="fxdancecov1"]')).toBeVisible();
    await expect(learn.locator('[data-testid="learn-item"][data-video-id="fxdancepr01"]')).toHaveCount(0);
    // The song that found it is not in the review catalogue here, so the visitors' list cannot show it.
    await learn.locator('[data-testid="learn-item"][data-video-id="fxdancecov1"]').getByTestId('learn-item-toggle').click();
    await expect(learn.locator('[data-testid="learn-item"][data-video-id="fxdancecov1"] [data-testid="learn-listing-check"]')).toHaveAttribute('data-reason', 'not_in_catalogue');
    await learn.getByTestId('dance-tab-pending').click();
    const review = learn.locator('[data-testid="learn-review-item"][data-video-id="ERR150dance"]');
    await expect(review).toHaveAttribute('data-reason', 'unplayable');
    await expect(review).toContainText('Did not play');
    // The song's noraebang video now gets what was learned.
    const served = await request.get(`${server.url}/api/dance/learned?videoId=fxdancekar1`);
    expect(served.status()).toBe(200);
    expect(((await served.json()) as { sourceVideoId: string }).sourceVideoId).toBe('fxdancecov1');

    // The operator skips the video that did not play: it leaves "To check".
    await review.getByTestId('learn-review-skip').click();
    await expect(review).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('a dance video where no dancer is seen waits for the operator, who can learn it by hand [F-M12-16]', async ({ page, request, server, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(90_000);
    await request.post(`${server.url}/api/playback`, { headers: { origin: server.url }, data: { videoId: 'fxdancekar1', country: 'KR', outcome: 'ok' } });
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await installFakes(page, 0, true);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    const learn = page.getByTestId('dance-learn');
    await learn.getByTestId('learn-auto-start').click();
    const status = learn.getByTestId('learn-auto-status');
    await expect(status).toHaveAttribute('data-running', 'true');
    // Nobody is seen in any of them (the cover is tried first, then the practice video).
    await expect(status).toHaveAttribute('data-running', 'false', { timeout: 60_000 });
    await expect(status).toHaveAttribute('data-kept', '0');
    await expect(learn.locator('[data-testid="learn-review-item"][data-video-id="fxdancecov1"]')).toHaveAttribute('data-reason', 'no_dancer');
    const review = learn.locator('[data-testid="learn-review-item"][data-video-id="fxdancepr01"]');
    await expect(review).toHaveAttribute('data-reason', 'no_dancer');
    await review.getByTestId('learn-review-manual').click();
    await expect(learn.getByTestId('learn-dance')).toHaveValue('fxdancepr01');
    await expect(learn.getByTestId('learn-song')).toHaveValue('fxdancekar1');
    expect(pageErrors).toEqual([]);
  });

  test('a video that cuts between camera angles too often waits for the operator, with that reason [F-M12-21]', async ({ page, request, server, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(90_000);
    await request.post(`${server.url}/api/playback`, { headers: { origin: server.url }, data: { videoId: 'fxdancekar1', country: 'KR', outcome: 'ok' } });
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await installFakes(page, 0, false, 700);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    const learn = page.getByTestId('dance-learn');
    await learn.getByTestId('learn-auto-start').click();
    const status = learn.getByTestId('learn-auto-status');
    await expect(status).toHaveAttribute('data-running', 'true');
    await expect(status).toHaveAttribute('data-running', 'false', { timeout: 60_000 });
    await expect(status).toHaveAttribute('data-kept', '0');
    // The one-dancer cover is learned first (D-107), and it cuts between shots every 0.7 s.
    const review = learn.locator('[data-testid="learn-review-item"][data-video-id="fxdancecov1"]');
    await expect(review).toHaveAttribute('data-reason', 'camera_cuts');
    await expect(review).toContainText('Camera angle changes too often');
    expect(pageErrors).toEqual([]);
  });

  test('searching for a dance video keeps one the operator entered; found ones are offered below [F-M12-16]', async ({ page, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await installFakes(page);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    const learn = page.getByTestId('dance-learn');
    await learn.getByTestId('dance-tab-add').click();
    await learn.getByTestId('learn-song').fill('fxdancekar1');
    await learn.getByTestId('learn-dance').fill('https://youtu.be/OWNdance001');
    await learn.getByTestId('learn-find').click();
    await expect(learn.getByTestId('learn-candidates')).toBeVisible();
    await expect(learn.getByTestId('learn-dance')).toHaveValue('https://youtu.be/OWNdance001');
    await expect(learn.getByTestId('learn-message')).toContainText('The dance video you entered is kept');
    // With nothing entered, the first one found is put in.
    await learn.getByTestId('learn-dance').fill('');
    await learn.getByTestId('learn-find').click();
    await expect(learn.getByTestId('learn-dance')).not.toHaveValue('');
    expect(pageErrors).toEqual([]);
  });

  test('a pasted dance video names its song: the operator confirms it and saving links the song (D-110) [F-M12-22]', async ({ page, request, server, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { [DANCE]: 4 } });
    await installFakes(page);
    // The catalogue of this test server is empty: the server's matching is checked in tests/integration.
    const asked: string[] = [];
    await page.route('**/api/admin/dance/song-match?*', async (route) => {
      asked.push(new URL(route.request().url()).searchParams.get('danceVideoId') ?? '');
      await route.fulfill({
        json: {
          danceVideoId: DANCE,
          title: 'Neon Comet - Starlit Steps Dance Cover',
          known: true,
          songs: [
            { songTitle: 'Starlit Steps', artist: 'Neon Comet', score: 22, artistFound: true, videos: [{ videoId: 'LINKsongKY1', title: 'Starlit Steps - Neon Comet', channelTitle: 'KY' }, { videoId: 'LINKsongTJ1', title: 'Starlit Steps - Neon Comet', channelTitle: 'TJ' }] },
            { songTitle: 'Starlit', artist: 'Someone', score: 7, artistFound: false, videos: [{ videoId: 'LINKother01', title: 'Starlit - Someone', channelTitle: 'KY' }] },
          ],
        },
      });
    });
    let sent: { songVideoIds?: string[] } | null = null;
    await page.route(`**/api/admin/dance/learned/${DANCE}`, async (route) => {
      if (route.request().method() === 'PUT') sent = route.request().postDataJSON() as { songVideoIds?: string[] };
      await route.continue();
    });
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    const learn = page.getByTestId('dance-learn');
    // Only the dance video is pasted.
    await learn.getByTestId('dance-tab-add').click();
    await learn.getByTestId('learn-dance').fill(`https://www.youtube.com/watch?v=${DANCE}`);
    await expect(learn.getByTestId('learn-song-match')).toHaveAttribute('data-state', 'done');
    expect(asked).toEqual([DANCE]);
    await expect(learn.getByTestId('learn-song-match')).toContainText('Is it this song?');
    const options = learn.getByTestId('learn-song-option');
    await expect(options).toHaveCount(2);
    await expect(options.nth(1)).toContainText('singer not in the title');
    await options.first().click();
    await expect(options.first()).toHaveAttribute('aria-checked', 'true');
    await expect(learn.getByTestId('learn-song')).toHaveValue('LINKsongKY1');

    await learn.getByTestId('learn-share').click();
    await learn.getByTestId('learn-start').click();
    await expect(learn.getByTestId('learn-result')).toBeVisible({ timeout: 15_000 });
    await learn.getByTestId('learn-save').click();
    await expect(learn.getByTestId('learn-message')).toContainText("linked to 2 noraebang video(s) of 'Starlit Steps - Neon Comet'");
    expect(sent).toEqual(expect.objectContaining({ songVideoIds: ['LINKsongKY1', 'LINKsongTJ1'] }));
    // Both channels' videos of the song now dance it.
    for (const id of ['LINKsongKY1', 'LINKsongTJ1']) {
      expect(((await (await request.get(`${server.url}/api/dance/learned?videoId=${id}`)).json()) as { sourceVideoId: string }).sourceVideoId).toBe(DANCE);
    }
    expect((await request.get(`${server.url}/api/dance/learned?videoId=LINKother01`)).status()).toBe(404);
    expect(pageErrors).toEqual([]);
  });

  test('the screen is in tabs; the done list is searched and shown 20 at a time, and a row opens to its details [F-M12-25]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    // 22 learned dance videos: two pages.
    const ids = Array.from({ length: 22 }, (_, i) => `PAGEdance${String(i).padStart(2, '0')}`);
    for (const [i, id] of ids.entries()) await admin.put(`/dance/learned/${id}`, { document: learnedDocument(id, { seconds: 2 }), title: i === 7 ? 'Starlit Steps cover' : `Dance ${i}` });
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    const learn = page.getByTestId('dance-learn');
    // Pending review is shown first; each tab shows only its own part.
    await expect(learn.getByTestId('dance-tab-pending')).toHaveAttribute('aria-selected', 'true');
    await expect(learn.getByTestId('learn-auto')).toBeVisible();
    await expect(learn.getByTestId('learn-list')).toHaveCount(0);
    await expect(learn.getByTestId('dance-tab-done')).toContainText('22');

    await learn.getByTestId('dance-tab-done').click();
    await expect(learn.getByTestId('learn-auto')).toHaveCount(0);
    await expect(learn.getByTestId('learn-item')).toHaveCount(20);
    await expect(learn.getByTestId('learn-list-range')).toContainText('1-20 of 22');
    await learn.getByTestId('learn-list-next').click();
    await expect(learn.getByTestId('learn-item')).toHaveCount(2);
    await expect(learn.getByTestId('learn-list-range')).toContainText('21-22 of 22');

    // The search finds by title (and by video id), from the first page.
    await learn.getByTestId('learn-list-search').fill('starlit');
    await expect(learn.getByTestId('learn-item')).toHaveCount(1);
    const row = learn.locator('[data-testid="learn-item"][data-video-id="PAGEdance07"]');
    await expect(row).toHaveAttribute('data-open', 'false');
    await row.getByTestId('learn-item-toggle').click();
    await expect(row).toHaveAttribute('data-open', 'true');
    await expect(row.getByTestId('learn-show')).toBeVisible();
    await learn.getByTestId('learn-list-search').fill('PAGEdance2');
    await expect(learn.getByTestId('learn-item')).toHaveCount(2);

    // The settings tab has the learning settings and the registered choreography.
    await learn.getByTestId('dance-tab-settings').click();
    await expect(learn.getByTestId('learn-artists')).toBeVisible();
    await expect(page.getByTestId('dance-list')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
