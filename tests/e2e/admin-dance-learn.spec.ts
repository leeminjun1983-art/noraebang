import type { Page } from '@playwright/test';
import { LM, STANCE, landmarksFromRig, solvePose } from '@gk/dance-coach';
import { horizontalOverflow, openAdmin } from '../support/e2e';
import { expect, learnedDocument, publishLearned, test } from '../support/dance';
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
  // The dancers here are small and their ears are not seen, so the shoulders give the size of the face (faceBox).
  const seen = (points: ReturnType<typeof landmarksFromRig>) => points.map((p, i) => (i === LM.earL || i === LM.earR ? { ...p, visibility: 0 } : p));
  const stance = seen(landmarksFromRig(solvePose(STANCE), { aspect: 16 / 9, scale: 0.4 }));
  // D-115: the centre raises and lowers the arms smoothly, once every two seconds (a clean scan scores 95 or more).
  const cycle = Array.from({ length: 20 }, (_, i) => {
    const raise = Math.round(20 + 70 * (1 - Math.cos((2 * Math.PI * i) / 20)));
    return seen(landmarksFromRig(solvePose({ ...STANCE, armRaiseL: raise, armRaiseR: raise }), { aspect: 16 / 9, scale: 0.4 }));
  });
  await page.addInitScript(
    ({ cycle, left, right, detectMs, nobody, cutEveryMs }) => {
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
      // The arms go on from reading to reading, a tenth of a second at most: when the computer stops
      // for a moment they wait, instead of jumping as no dancer can (counted as misread).
      let phase = 0;
      let readAt = performance.now();
      const armsNow = () => {
        const now = performance.now();
        phase += Math.min(100, now - readAt) / 100;
        readAt = now;
        return cycle[Math.floor(phase) % cycle.length]!;
      };
      w.__gkLearnEngine = async () => ({
        // Three dancers; the one in the centre raises and lowers the arms smoothly.
        detect: () => {
          stats.detections += 1;
          const until = performance.now() + detectMs;
          while (performance.now() < until) {
            // a slow computer
          }
          if (nobody) return [];
          const centre = armsNow();
          // D-107: the cover shows one person dancing.
          type FakePlayer = { videoId: string; state: number; destroyed?: boolean };
          const registry = w.__gkFakeYT as { players?: FakePlayer[]; secondary?: FakePlayer[] } | undefined;
          const players = [...(registry?.players ?? []), ...(registry?.secondary ?? [])];
          const cover = players.some((player) => !player.destroyed && player.state === 1 && player.videoId === 'fxdancecov1');
          return cover ? [centre] : [left, centre, right];
        },
        close: () => undefined,
      });
      // D-123: the hand and face models: a half-bent hand (fingers curled at the middle joint) and an open mouth.
      const stats2 = w.__gkLearnStats as { hands?: number; faces?: number };
      const hand = [{ x: 0, y: 0, z: 0 }];
      for (let f = 0; f < 5; f += 1) {
        const x = (f - 2) * 0.02;
        hand.push({ x, y: -0.03, z: 0 }, { x, y: -0.06, z: 0 }, { x, y: -0.06, z: 0.03 }, { x, y: -0.06, z: 0.05 });
      }
      // D-124: the second reading, switched on: it sees the centre dancer where the estimator does.
      window.localStorage.setItem('gk.admin.secondReader', 'on');
      const pairs = [[0, 0], [11, 5], [12, 6], [13, 7], [14, 8], [15, 9], [16, 10], [23, 11], [24, 12], [25, 13], [26, 14], [27, 15], [28, 16]];
      w.__gkSecondEngine = async () => ({
        read: async () => {
          const centre = cycle[Math.floor(phase) % cycle.length]!;
          const points = Array.from({ length: 133 }, () => ({ x: 0, y: 0, score: 0 }));
          for (const [mine, theirs] of pairs) points[theirs!] = { x: centre[mine!]!.x, y: centre[mine!]!.y, score: 0.9 };
          return points;
        },
        close: () => undefined,
      });
      w.__gkDetailEngine = async () => ({
        hand: () => {
          stats2.hands = (stats2.hands ?? 0) + 1;
          return nobody ? null : hand;
        },
        face: () => {
          stats2.faces = (stats2.faces ?? 0) + 1;
          return nobody ? null : [{ categoryName: 'jawOpen', score: 0.6 }];
        },
        close: () => undefined,
      });
    },
    { cycle, left: shift(stance, -0.3), right: shift(stance, 0.3), detectMs, nobody, cutEveryMs },
  );
}

test.describe('Choreography learned from a dance video [M12]', () => {
  test('the operator shares this tab, the centre dancer is read while the video plays, and the stored moves are served for the song [F-M12-15][F-M12-33][F-M12-34]', async ({ page, request, server, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin; // what this test stores is removed afterwards
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { [DANCE]: 4 } });
    await installFakes(page);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('admin-sub-dance-learn').click();
    const learn = page.getByTestId('dance-learn');
    await expect(learn).toBeVisible();
    // The screen is in tabs: add videos, pending review, done, settings.
    await learn.getByTestId('dance-tab-done').click();
    await expect(learn.getByTestId('learn-list')).toContainText('None yet');
    // Saving needs the dance video only; the noraebang video is there to find it.

    await learn.getByTestId('dance-tab-manual').click();
    await learn.getByTestId('learn-song').fill(SONG);
    await learn.getByTestId('learn-dance').fill(DANCE);
    await expect(learn.getByTestId('learn-start')).toBeDisabled();
    // D-114: only this video (the song's other dance videos are scanned in another test).
    await learn.getByTestId('learn-follow-channel').uncheck();
    await learn.getByTestId('learn-share').click();
    await expect(learn.getByTestId('learn-share')).toBeDisabled();
    await learn.getByTestId('learn-start').click();
    // D-114: while scanning, the stage fills the window.
    await expect(learn.getByTestId('learn-stage')).toHaveAttribute('data-wide', 'true');

    // Read while the video plays, then finished when it ends.
    await expect(learn.getByTestId('learn-progress')).toContainText('3 dancers in view');
    // D-123: the fingers and the face are read too.
    await expect(learn.getByTestId('learn-detail-on')).toHaveAttribute('data-on', 'true');
    await expect(learn.getByTestId('learn-second-on')).toHaveAttribute('data-on', 'true');
    // D-119: the preview marks the heels and toes, and says what the dots mean.
    await expect(learn.getByTestId('learn-feet-hint')).toContainText('heel and toe');
    await expect(learn.getByTestId('learn-preview')).toHaveAttribute('data-feet', /^(L?R?)$/);
    await expect(learn.getByTestId('learn-result')).toBeVisible({ timeout: 15_000 });
    expect(Number(await learn.getByTestId('learn-result').getAttribute('data-coverage'))).toBeGreaterThanOrEqual(60);
    expect(await page.evaluate(() => (window as unknown as { __gkLearnStats: { shares: number } }).__gkLearnStats.shares)).toBe(1);

    // Watched again from the start, the stick figure dances what was learned.
    await learn.getByTestId('learn-replay').click();
    await expect
      .poll(() => learn.getByTestId('learn-preview').evaluate((canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 && value > 0)))
      .toBe(true);

    // D-114: saved automatically when the scan ended.
    await expect(learn.getByTestId('learn-message')).toContainText('Saved automatically');
    // Back to its place when the scan is over; the operator can still make it larger.
    await expect(learn.getByTestId('learn-stage')).toHaveAttribute('data-wide', 'false');
    await learn.getByTestId('learn-wide').click();
    await expect(learn.getByTestId('learn-stage')).toHaveAttribute('data-wide', 'true');
    await learn.getByTestId('learn-wide').click();
    // D-113: it waits in pending review until the operator checked where it starts against the song.
    expect((await request.get(`${server.url}/api/dance/learned?videoId=${SONG}`)).status()).toBe(404);
    // D-122: one step at a time: the learned dance waits in "① 시간 맞춤", chosen, in four views.
    await learn.getByTestId('dance-tab-timing').click();
    const timing = learn.getByTestId('learn-timing');
    const waiting = timing.locator(`[data-testid="learn-timing-row"][data-video-id="${DANCE}"]`);
    await expect(waiting).toHaveAttribute('data-selected', 'true');
    await expect(timing.getByTestId('learn-timing-youtube')).toHaveAttribute('href', `https://www.youtube.com/watch?v=${DANCE}`);
    // D-120: the start can be found from the sound; a shared tab without its sound says how to share it.
    await expect(learn.getByTestId('learn-timing-auto-all')).toHaveAttribute('data-count', '1');
    await timing.getByTestId('learn-timing-auto').click();
    await expect(learn.getByTestId('learn-message')).toContainText('Also share tab audio');
    // The noraebang video, the dance video, the figure and the character play together with the shift.
    const check = timing.getByTestId('check-view');
    await expect(check).toHaveAttribute('data-song', SONG);
    await timing.getByTestId('learn-offset').fill('1.4');
    await timing.getByTestId('learn-offset-up').click();
    await expect(check).toHaveAttribute('data-offset', '1.5');
    const loaded = () =>
      page.evaluate(() => {
        const registry = (window as unknown as { __gkFakeYT?: { players?: Array<{ videoId: string; destroyed?: boolean }>; secondary?: Array<{ videoId: string; destroyed?: boolean }> } }).__gkFakeYT;
        return [...(registry?.players ?? []), ...(registry?.secondary ?? [])].filter((player) => !player.destroyed).map((player) => player.videoId);
      });
    await expect.poll(loaded).toContain(SONG);
    await check.getByTestId('check-play').click();
    await expect(check.getByTestId('check-play')).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() => check.getByTestId('check-motion').evaluate((canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 && value > 0)))
      .toBe(true);
    // D-122: the score's four parts and where the dancer was seen, as graphs.
    const quality = timing.getByTestId('quality-panel');
    await expect(quality.getByTestId('quality-part')).toHaveCount(4);
    expect(Number(await quality.getAttribute('data-score'))).toBeGreaterThanOrEqual(90);
    await expect(quality.getByTestId('quality-stretches')).toHaveAttribute('data-count', '1');
    // D-123: the fingers and the face beside the score.
    await expect(quality.getByTestId('quality-detail-row')).toHaveCount(2);
    expect(Number(await quality.getByTestId('quality-detail').getAttribute('data-hands'))).toBeGreaterThan(0);
    await timing.getByTestId('learn-timing-confirm').click();
    await expect(waiting).toHaveCount(0);
    // Then shown to visitors with that start, and listed as done.
    expect(((await (await request.get(`${server.url}/api/dance?videoId=${SONG}`)).json()) as { learnedOffsetSec?: number }).learnedOffsetSec).toBe(1.5);
    await learn.getByTestId('dance-tab-done').click();
    await expect(learn.getByTestId('dance-tab-done')).toContainText('1');
    const done = learn.getByTestId('learn-list');
    await expect(done.locator(`[data-testid="learn-list-row"][data-video-id="${DANCE}"]`)).toHaveAttribute('data-selected', 'true');
    await expect(done.getByTestId('learned-status')).toContainText('Shown to visitors');
    // Why the visitors' list shows the song or not (D-105): the noraebang video entered is linked
    // to it (D-110), and that video is not in the review catalogue here.
    await expect(done.getByTestId('learn-item-listing')).toContainText('Not in the review catalogue');
    expect(((await (await request.get(`${server.url}/api/dance/learned?videoId=${SONG}`)).json()) as { sourceVideoId: string }).sourceVideoId).toBe(DANCE);

    // What every visitor's coach reads: the centre dancer's arms go up and down.
    const served = await request.get(`${server.url}/api/dance/learned?videoId=${DANCE}`);
    expect(served.status()).toBe(200);
    const stored = (await served.json()) as { sourceVideoId: string; fps: number; dofs: string[]; frames: number[][]; handL?: Array<number[] | null>; face?: Array<number[] | null>; seen?: Array<number[] | null> };
    expect(stored.sourceVideoId).toBe(DANCE);
    // D-123: 30 frames a second, with what was seen of each part, the fingers and the face beside the moves.
    expect(stored.fps).toBe(30);
    expect(stored.seen?.some(Boolean)).toBe(true);
    const handFrame = stored.handL?.find(Boolean);
    expect(handFrame?.[1]).toBeGreaterThan(20);
    expect(stored.face?.find(Boolean)?.[0]).toBe(60);
    // D-124: the second reading checked the joints; most agreed.
    const storedQuality = (stored as unknown as { quality?: { second?: number; repaired?: number } }).quality;
    expect(storedQuality?.second).toBeGreaterThan(0.5);
    expect(typeof storedQuality?.repaired).toBe('number');
    const raise = stored.dofs.indexOf('armRaiseL');
    const raised = stored.frames.filter((frame) => frame && (frame[raise] ?? 0) > 120).length;
    const lowered = stored.frames.filter((frame) => frame && (frame[raise] ?? 0) < 40).length;
    expect(raised).toBeGreaterThan(0);
    expect(lowered).toBeGreaterThan(0);

    // D-122: taken off the list, it is no longer served.
    await done.getByTestId('learned-exclude').click();
    await done.getByTestId('learned-exclude-yes').click();
    await expect(done.getByTestId('learn-list-row')).toHaveCount(0);
    expect((await request.get(`${server.url}/api/dance/learned?videoId=${DANCE}`)).status()).toBe(404);
    expect(pageErrors).toEqual([]);
  });

    // D-123: 150 ms a picture, far more than a frame of 1/30 s: the video plays at the slowest speed, 0.25×.
  test('on a slow computer the dance video plays slower, so no move is missed [F-M12-15]', async ({ page, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { [DANCE]: 30 } });
    await installFakes(page, 150);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('admin-sub-dance-learn').click();
    const learn = page.getByTestId('dance-learn');
    await learn.getByTestId('dance-tab-manual').click();
    await learn.getByTestId('learn-song').fill(SONG);
    await learn.getByTestId('learn-dance').fill(DANCE);
    await learn.getByTestId('learn-follow-channel').uncheck();
    await learn.getByTestId('learn-share').click();
    await learn.getByTestId('learn-start').click();
    await expect(learn.getByTestId('learn-progress')).toHaveAttribute('data-rate', '0.25', { timeout: 10_000 });
    await expect(learn.getByTestId('learn-progress')).toContainText('playing at 0.25×');
    await learn.getByTestId('learn-stop').click();
    await expect(learn.getByTestId('learn-result')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('automatic learning goes through the most sung songs: a video that does not play waits for the operator, the next dance video is learned and saved [F-M12-16]', async ({ page, request, server, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(90_000);
    // D-113: searching dance videos for sung songs is chosen in the settings.
    await admin.setSetting('dance.learn', { searchSungSongs: true });
    // Someone sang the song (the player's report), so it is in the list; its dance video is not looked up yet.
    const played = await request.post(`${server.url}/api/playback`, { headers: { origin: server.url }, data: { videoId: 'fxdancekar1', country: 'KR', outcome: 'ok' } });
    expect(played.ok()).toBe(true);
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await installFakes(page);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('admin-sub-dance-learn').click();
    const learn = page.getByTestId('dance-learn');
    await learn.getByTestId('dance-tab-queue').click();
    await expect(learn.getByTestId('learn-queue')).toContainText('1 sung songs have no dance video looked up yet');

    await learn.getByTestId('learn-auto-start').click();
    const status = learn.getByTestId('learn-auto-status');
    await expect(status).toHaveAttribute('data-running', 'true');
    // D-107, D-115: one person dancing the song is looked for too and looked at first: the cover
    // shows one person in full view, so it is scanned (the practice video of three is not needed),
    // scores 95 or more and is saved.
    await expect(status).toContainText('Checking for one dancer', { timeout: 30_000 });
    await expect(status).toHaveAttribute('data-dancers', '1', { timeout: 60_000 });
    // D-135: while it is read, the check sheet fills in.
    await expect(learn.getByTestId('learn-checks-live')).toHaveAttribute('data-pictures', /^[1-9]/);
    await expect(status).toContainText('(1 dancer)');
    await expect(status).toHaveAttribute('data-running', 'false', { timeout: 60_000 });
    await expect(status).toHaveAttribute('data-kept', '1');
    await expect(status).toHaveAttribute('data-review', '0');
    await expect(status).toContainText('Nothing more to learn for now');
    // D-113: what was saved waits for its start to be checked; what was not kept waits under "To check".
    await learn.getByTestId('dance-tab-timing').click();
    const timing = learn.getByTestId('learn-timing');
    const saved = timing.locator('[data-testid="learn-timing-row"][data-video-id="fxdancecov1"]');
    await expect(saved).toHaveAttribute('data-selected', 'true');
    await expect(timing.locator('[data-testid="learn-timing-row"][data-video-id="fxdancepr01"]')).toHaveCount(0);
    // The song that found it is not in the review catalogue here, so the visitors' list cannot show it.
    await expect(timing.locator('[data-testid="learn-listing-check"]')).toHaveAttribute('data-reason', 'not_in_catalogue');
    expect(Number(await timing.getByTestId('quality-panel').getAttribute('data-score'))).toBeGreaterThanOrEqual(90);
    // D-135: the check sheet of the scan, item by item, beside the score.
    const sheet = timing.getByTestId('checks-table');
    await expect(sheet).toHaveAttribute('data-pictures', /^[1-9]/);
    await expect(sheet.getByTestId('checks-row')).toHaveCount(8);
    await expect(sheet.locator('[data-testid="checks-row"][data-check="people"]')).toHaveAttribute('data-level', 'ok');
    await expect(timing.getByTestId('learn-timing-score')).toHaveCount(1);
    // Checked: the song's noraebang video now gets what was learned.
    expect((await request.get(`${server.url}/api/dance/learned?videoId=fxdancekar1`)).status()).toBe(404);
    await expect(timing.getByTestId('check-view')).toHaveAttribute('data-song', 'fxdancekar1');
    await timing.getByTestId('learn-timing-confirm').click();
    await expect(saved).toHaveCount(0);
    const served = await request.get(`${server.url}/api/dance/learned?videoId=fxdancekar1`);
    expect(served.status()).toBe(200);
    expect(((await served.json()) as { sourceVideoId: string }).sourceVideoId).toBe('fxdancecov1');
    expect(pageErrors).toEqual([]);
  });

  test('a dance video where no dancer is seen is left out automatically; the operator can still learn it by hand [F-M12-16][F-M12-31]', async ({ page, request, server, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(90_000);
    await admin.setSetting('dance.learn', { searchSungSongs: true });
    await request.post(`${server.url}/api/playback`, { headers: { origin: server.url }, data: { videoId: 'fxdancekar1', country: 'KR', outcome: 'ok' } });
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await installFakes(page, 0, true);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('admin-sub-dance-learn').click();
    const learn = page.getByTestId('dance-learn');
    await learn.getByTestId('learn-auto-start').click();
    const status = learn.getByTestId('learn-auto-status');
    await expect(status).toHaveAttribute('data-running', 'true');
    // Nobody is seen in any of them (the cover is tried first, then the practice video).
    await expect(status).toHaveAttribute('data-running', 'false', { timeout: 60_000 });
    await expect(status).toHaveAttribute('data-kept', '0');
    // D-117: failing the short look, they wait for nobody: folded away under "Left out automatically".
    await expect(status).toHaveAttribute('data-review', '0');
    await expect(learn.getByTestId('dance-tab-review-count')).toHaveText('0');
    await page.goto('/admin/#/dance-inbox');
    await learn.getByTestId('dance-tab-filtered').click();
    const filtered = learn.getByTestId('learn-filtered');
    await expect(filtered.locator('[data-testid="learn-filtered-row"][data-video-id="fxdancecov1"]')).toHaveAttribute('data-reason', 'no_dancer');
    const review = filtered.locator('[data-testid="learn-filtered-row"][data-video-id="fxdancepr01"]');
    await expect(review).toHaveAttribute('data-reason', 'no_dancer');
    // D-122: chosen, it is watched in its player; learned now, by hand, on its own.
    await review.getByTestId('learn-filtered-pick').click();
    await expect(filtered.getByTestId('attempt-player')).toHaveAttribute('data-video-id', 'fxdancepr01');
    // D-135: what the short look saw, item by item: nobody, so the dancer's items are unknown.
    const sheet = filtered.getByTestId('checks-table');
    await expect(sheet).toHaveAttribute('data-pictures', /^[1-9]/);
    await expect(sheet.locator('[data-testid="checks-row"][data-check="body"]')).toHaveAttribute('data-level', 'unknown');
    await filtered.getByTestId('learn-review-manual').click();
    await expect(learn.getByTestId('learn-message')).toContainText('No dancer was found');
    expect(pageErrors).toEqual([]);
  });

  test('a video that cuts between camera angles too often is left out automatically, with that reason [F-M12-21][F-M12-31]', async ({ page, request, server, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(90_000);
    await admin.setSetting('dance.learn', { searchSungSongs: true });
    await request.post(`${server.url}/api/playback`, { headers: { origin: server.url }, data: { videoId: 'fxdancekar1', country: 'KR', outcome: 'ok' } });
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await installFakes(page, 0, false, 700);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('admin-sub-dance-learn').click();
    const learn = page.getByTestId('dance-learn');
    await learn.getByTestId('learn-auto-start').click();
    const status = learn.getByTestId('learn-auto-status');
    await expect(status).toHaveAttribute('data-running', 'true');
    await expect(status).toHaveAttribute('data-running', 'false', { timeout: 60_000 });
    await expect(status).toHaveAttribute('data-kept', '0');
    // The one-dancer cover is looked at (D-107, D-115), and it cuts between shots every 0.7 s.
    await page.goto('/admin/#/dance-inbox');
    await learn.getByTestId('dance-tab-filtered').click();
    const filtered = learn.getByTestId('learn-filtered');
    const review = filtered.locator('[data-testid="learn-filtered-row"][data-video-id="fxdancecov1"]');
    await expect(review).toHaveAttribute('data-reason', 'camera_cuts');
    await expect(review).toContainText('Camera angle changes too often');
    // The practice video shows three dancers: not scanned either (D-115).
    const group = filtered.locator('[data-testid="learn-filtered-row"][data-video-id="fxdancepr01"]');
    await expect(group).toHaveAttribute('data-reason', 'not_solo');
    await expect(group).toContainText('Not one person dancing');
    expect(pageErrors).toEqual([]);
  });

  test('searching for a dance video keeps one the operator entered; found ones are offered below [F-M12-16]', async ({ page, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await installFakes(page);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('admin-sub-dance-learn').click();
    const learn = page.getByTestId('dance-learn');
    await learn.getByTestId('dance-tab-manual').click();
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

  test('a pasted dance video names its song: the operator confirms it and saving links the song (D-110) [F-M12-22]', async ({ page, request, server, admin, adminSession, danceAdmin, pageErrors }) => {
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
    await page.getByTestId('admin-sub-dance-learn').click();
    const learn = page.getByTestId('dance-learn');
    // Only the dance video is pasted.
    await learn.getByTestId('dance-tab-manual').click();
    await learn.getByTestId('learn-dance').fill(`https://www.youtube.com/watch?v=${DANCE}`);
    await expect(learn.getByTestId('learn-song-match')).toHaveAttribute('data-state', 'done');
    expect(asked).toEqual([DANCE]);
    await expect(learn.getByTestId('learn-song-match')).toContainText('Is it this song?');
    const options = learn.getByTestId('learn-song-option');
    await expect(options).toHaveCount(2);
    await expect(options.nth(1)).toContainText('singer not in the title');
    // D-114: the singer is named in the title: that song is chosen at once.
    await expect(options.first()).toHaveAttribute('aria-checked', 'true');
    await expect(learn.getByTestId('learn-song')).toHaveValue('LINKsongKY1');

    await learn.getByTestId('learn-follow-channel').uncheck();
    await learn.getByTestId('learn-share').click();
    await learn.getByTestId('learn-start').click();
    await expect(learn.getByTestId('learn-result')).toBeVisible({ timeout: 15_000 });
    await expect(learn.getByTestId('learn-message')).toContainText("Linked to 2 noraebang video(s) of 'Starlit Steps - Neon Comet'");
    expect(sent).toEqual(expect.objectContaining({ songVideoIds: ['LINKsongKY1', 'LINKsongTJ1'] }));
    // Both channels' videos of the song now dance it, once their start is checked (D-113).
    for (const id of ['LINKsongKY1', 'LINKsongTJ1']) await admin.put(`/dance/learned/${DANCE}/songs/${id}`, { timingConfirmed: true });
    for (const id of ['LINKsongKY1', 'LINKsongTJ1']) {
      expect(((await (await request.get(`${server.url}/api/dance/learned?videoId=${id}`)).json()) as { sourceVideoId: string }).sourceVideoId).toBe(DANCE);
    }
    expect((await request.get(`${server.url}/api/dance/learned?videoId=LINKother01`)).status()).toBe(404);
    expect(pageErrors).toEqual([]);
  });

  test('a scan is saved automatically, then the channel of the video is read and its dance videos are scanned (D-114) [F-M12-28]', async ({ page, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(90_000);
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await installFakes(page);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('admin-sub-dance-learn').click();
    const learn = page.getByTestId('dance-learn');
    // One video of a dancer's channel is scanned by hand. The catalogue of this test server is empty:
    // the songs of the channel's other videos are found by the song search (D-130).
    await learn.getByTestId('dance-tab-manual').click();
    await learn.getByTestId('learn-song').fill('LINKsongTJ1');
    await learn.getByTestId('learn-dance').fill('fxminaoth01');
    await expect(learn.getByTestId('learn-follow-channel')).toBeChecked();
    await learn.getByTestId('learn-share').click();
    await learn.getByTestId('learn-start').click();
    // Saved at once; its channel is read and the automatic learning goes on with what waits.
    await expect(learn.getByTestId('learn-message')).toContainText("Read the videos of the channel 'Mina Dance [sample]'", { timeout: 30_000 });
    await expect(learn.getByTestId('learn-message')).toContainText('Saved automatically');
    const status = learn.getByTestId('learn-auto-status');
    await expect(status).toHaveAttribute('data-kept', '1', { timeout: 40_000 });
    await expect(status).toHaveAttribute('data-running', 'false', { timeout: 40_000 });
    // The registered channels are listed in Dance video review.
    await page.goto('/admin/#/dance-inbox');
    await learn.getByTestId('dance-tab-channels').click();
    await expect(learn.getByTestId('inbox-channel-item')).toHaveCount(1);
    await expect(learn.locator('[data-testid="inbox-channel-item"][data-channel-id="UCfxminadance"]')).toBeVisible();

    // Entered again, the video says it was scanned before; scanning it again updates it.
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('admin-sub-dance-learn').click();
    await learn.getByTestId('dance-tab-manual').click();
    await learn.getByTestId('learn-dance').fill('fxminaoth01');
    await expect(learn.getByTestId('learn-known')).toContainText('Scanned before');
    await learn.getByTestId('learn-follow-channel').uncheck();
    // The other menu was opened in between: the tab is shared again.
    await learn.getByTestId('learn-share').click();
    await learn.getByTestId('learn-start').click();
    await expect(learn.getByTestId('learn-message')).toContainText('was updated with the new one', { timeout: 20_000 });
    expect(pageErrors).toEqual([]);
  });

  test('pasting dance videos starts learning them at once, alone: the pasted ones, then their channel (D-114, D-118) [F-M12-28][F-M12-32]', async ({ page, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(60_000);
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await installFakes(page);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('admin-sub-dance-learn').click();
    const learn = page.getByTestId('dance-learn');
    // A paste starts the scan on its own: the tab is shared on the press, then the list is learned
    // (the song of the pasted video is found by the song search, D-130).
    await learn.getByTestId('dance-tab-manual').click();
    const add = learn.getByTestId('inbox-add');
    await add.getByTestId('inbox-links').fill('https://youtu.be/fxdancecov1');
    // D-118: only what was pasted (and its channel) is asked for, not the whole list.
    const asked = page.waitForRequest((req) => req.url().includes('/api/admin/dance/learn-queue?') && req.url().includes('videos=fxdancecov1'));
    await add.getByTestId('inbox-links-add').click();
    await expect(add.getByTestId('inbox-message')).toContainText('1 added · song found 1');
    await asked;
    const status = learn.getByTestId('learn-auto-status');
    await expect(status).toHaveAttribute('data-running', 'true', { timeout: 20_000 });
    await expect(status).toHaveAttribute('data-kept', '1', { timeout: 40_000 });
    expect(await page.evaluate(() => (window as unknown as { __gkLearnStats: { shares: number } }).__gkLearnStats.shares)).toBe(1);
    expect(pageErrors).toEqual([]);
  });

  test('the screen is in tabs; the done list is searched and shown 20 at a time, and a row opens to its details [F-M12-25]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    // 22 learned dance videos: two pages.
    const ids = Array.from({ length: 22 }, (_, i) => `PAGEdance${String(i).padStart(2, '0')}`);
    for (const [i, id] of ids.entries()) {
      await admin.put(`/dance/learned/${id}`, { document: learnedDocument(id, { seconds: 2 }), title: i === 7 ? 'Starlit Steps cover' : `Dance ${i}` });
      // D-113: done once a song's start is checked; one is left waiting for that.
      if (i < 21) await publishLearned(admin, id, `PAGEsongs${String(i).padStart(2, '0')}`);
    }
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('admin-sub-dance-learn').click();
    const learn = page.getByTestId('dance-learn');
    // D-122: "① 시간 맞춤" is shown first; each step shows only its own list.
    await expect(learn.getByTestId('dance-tab-timing')).toHaveAttribute('aria-selected', 'true');
    await expect(learn.getByTestId('learn-list')).toHaveCount(0);
    await expect(learn.getByTestId('dance-tab-done')).toContainText('21');
    // The one not checked yet waits for its start.
    await expect(learn.getByTestId('learn-timing').getByTestId('learn-timing-row')).toHaveCount(1);
    await expect(learn.getByTestId('dance-tab-timing-count')).toHaveText('1');

    await learn.getByTestId('dance-tab-done').click();
    await expect(learn.getByTestId('learn-timing')).toHaveCount(0);
    const done = learn.getByTestId('learn-list');
    await expect(done.getByTestId('learn-list-row')).toHaveCount(20);
    await expect(done.getByTestId('learn-list-range')).toContainText('1-20 of 21');
    await done.getByTestId('learn-list-next').click();
    await expect(done.getByTestId('learn-list-row')).toHaveCount(1);
    await expect(done.getByTestId('learn-list-range')).toContainText('21-21 of 21');

    // The search finds by title (and by video id), from the first page; a row is chosen to see it.
    await done.getByTestId('learn-list-search').fill('starlit');
    await expect(done.getByTestId('learn-list-row')).toHaveCount(1);
    const row = done.locator('[data-testid="learn-list-row"][data-video-id="PAGEdance07"]');
    await row.getByTestId('learn-list-pick').click();
    await expect(row).toHaveAttribute('data-selected', 'true');
    await expect(done.getByTestId('check-view')).toHaveAttribute('data-dance', 'PAGEdance07');
    await expect(done.getByTestId('learn-list-main')).toContainText('Starlit Steps cover');
    await done.getByTestId('learn-list-search').fill('PAGEdance2');
    await expect(done.getByTestId('learn-list-row')).toHaveCount(1);

    // The settings tab has the learning settings and the registered choreography.
    await learn.getByTestId('dance-tab-settings').click();
    await expect(learn.getByTestId('learn-artists')).toBeVisible();
    await expect(learn.getByTestId('dance-settings-handmade')).toBeVisible();
    await expect(page.getByTestId('dance-list')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('another channel\'s video of the same song that agrees is merged into the dance, counted apart from the same channel and marked verified (D-116) [F-M12-30]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await admin.put('/dance/learned/fxdancepr01', { document: learnedDocument('fxdancepr01'), title: 'Starlit Steps practice', songVideoIds: ['fxdancekar1'] });
    await publishLearned(admin, 'fxdancepr01', 'fxdancekar1');
    const saved = await admin.put<{ upgrade: { status: string; baseVideoId: string } }>('/dance/learned/fxdancecov1', { document: learnedDocument('fxdancecov1'), title: 'Starlit Steps cover', songVideoIds: ['fxdancekar1'] });
    expect(saved.upgrade).toMatchObject({ status: 'merged', baseVideoId: 'fxdancepr01' });
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('admin-sub-dance-learn').click();
    const learn = page.getByTestId('dance-learn');
    await learn.getByTestId('dance-tab-done').click();
    // The merged video is only a source: one row, learned once in its own channel and once in another.
    const done = learn.getByTestId('learn-list');
    await expect(done.getByTestId('learn-list-row')).toHaveCount(1);
    await expect(done.locator('[data-testid="learn-list-row"][data-video-id="fxdancepr01"]')).toHaveAttribute('data-selected', 'true');
    await expect(done.getByTestId('learn-item-learned')).toHaveAttribute('data-same', '1');
    await expect(done.getByTestId('learn-item-learned')).toHaveAttribute('data-other', '1');
    await expect(done.getByTestId('learn-item-learned')).toContainText('other channels ×1');
    await expect(done.getByTestId('learn-item-verified')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('dance video links are pasted many at once and whole dance channels registered; a video without its song gets one picked [F-M12-26][F-M12-27][F-M12-42]', async ({ page, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await openAdmin(page, adminSession);
    await page.goto('/admin/#/dance-inbox');
    const learn = page.getByTestId('dance-learn');
    // D-122: one box at the top, whatever step is open: links, many at once, or a channel address.
    const add = learn.getByTestId('inbox-add');
    // D-125: neither a video link nor a channel: what is accepted is said plainly.
    await add.getByTestId('inbox-links').fill('dance practice');
    await add.getByTestId('inbox-links-add').click();
    await expect(add.getByTestId('inbox-message')).toContainText('No video link or channel was found');
    // The noraebang catalogue of this test server is empty: the songs are found by the song search (D-130).
    await add.getByTestId('inbox-links').fill('https://www.youtube.com/watch?v=fxdancecov1 https://youtu.be/fxdancemir1');
    await add.getByTestId('inbox-links-add').click();
    await expect(add.getByTestId('inbox-message')).toContainText('2 added · song found 2 · song to pick 0 · left out 0'); // D-129: mirrored is kept
    await expect(add.getByTestId('inbox-links')).toHaveValue('');

    // A whole channel by its handle: its videos come in; already pasted ones are not added again.
    await add.getByTestId('inbox-links').fill('@MinaDance');
    await add.getByTestId('inbox-links-add').click();
    await expect(add.getByTestId('inbox-message')).toContainText('Mina Dance [sample]');
    await expect(add.getByTestId('inbox-message')).toContainText('already there 2');
    // Nothing is scanned from here: the tab is not shared and no video is learned.
    await expect(learn.getByTestId('learn-auto-status')).toHaveAttribute('data-running', 'false');
    await learn.getByTestId('dance-tab-channels').click();
    const channel = learn.locator('[data-testid="inbox-channel-item"][data-channel-id="UCfxminadance"]');
    // Its videos: the two pasted ones and the two it brought: a song no noraebang video has, and a
    // short, which is left out (D-142).
    await expect(channel).toContainText('song to pick 1');

    // "① 곡 확인": the videos whose song was not found, 20 at a time; the operator picks it.
    await learn.getByTestId('dance-tab-song').click();
    const noSong = learn.getByTestId('inbox-no-song');
    await expect(noSong.getByTestId('inbox-no-song-row')).toHaveCount(1);
    const row = noSong.locator('[data-testid="inbox-no-song-row"][data-video-id="fxminaoth01"]');
    await row.getByTestId('inbox-no-song-pick').click();
    await expect(noSong.getByTestId('song-step-player')).toHaveAttribute('data-video-id', 'fxminaoth01');
    await expect(noSong.getByTestId('inbox-no-song-main')).toContainText('No similar song');
    // D-122: searched again with the operator's own words; D-130: the song search finds what the lists do not hold.
    const searched = page.waitForRequest((req) => req.url().includes('/api/admin/dance/song-match?') && req.url().includes('q=Starlit'));
    await noSong.getByTestId('song-step-query').fill('Starlit Steps');
    await noSong.getByTestId('song-step-more').click();
    await searched;
    await expect(noSong.getByTestId('song-step-options')).toContainText('Starlit Steps');
    await noSong.getByTestId('inbox-song-link').fill('https://youtu.be/LINKsongKY1');
    await noSong.getByTestId('inbox-song-link-save').click();
    await expect(row).toHaveCount(0);
    // Now in the automatic learning's list, with the pasted ones.
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('admin-sub-dance-learn').click();
    await learn.getByTestId('dance-tab-queue').click();
    await expect(learn.locator('[data-testid="learn-queue-item"][data-video-id="fxminaoth01"]')).toHaveAttribute('data-inbox', 'true');
    await expect(learn.locator('[data-testid="learn-queue-item"][data-video-id="fxdancecov1"]')).toHaveAttribute('data-inbox', 'true');

    // "② 곡 찾은 영상": the dance video beside its karaoke video; a wrong one is taken off for good.
    await page.goto('/admin/#/dance-inbox');
    await learn.getByTestId('dance-tab-ready').click();
    const ready = learn.getByTestId('dance-ready');
    await expect(ready.getByTestId('dance-ready-row')).toHaveCount(3);
    const wrong = ready.locator('[data-testid="dance-ready-row"][data-video-id="fxdancemir1"]');
    await wrong.getByTestId('dance-ready-pick').click();
    await expect(ready.getByTestId('ready-dance-player')).toHaveAttribute('data-video-id', 'fxdancemir1');
    await expect(ready.getByTestId('ready-song-player')).toHaveAttribute('data-video-id', /^[\w-]{11}$/);
    await ready.getByTestId('ready-exclude').click();
    await ready.getByTestId('ready-exclude-yes').click();
    await expect(wrong).toHaveCount(0);
    await page.reload();
    await learn.getByTestId('dance-tab-ready').click();
    await expect(ready.getByTestId('dance-ready-row')).toHaveCount(2);

    // The channel is removed with the videos it brought.
    await page.goto('/admin/#/dance-inbox');
    await learn.getByTestId('dance-tab-channels').click();
    await channel.getByTestId('inbox-channel-remove').click();
    await channel.getByTestId('inbox-channel-remove-yes').click();
    await expect(learn.getByTestId('inbox-channel-item')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});

test.describe('Dance videos matched to karaoke songs (D-138) [M12]', () => {
  test('a song\'s dance videos are found, played together, timed and confirmed; visitors then choose among them [F-M12-47]', async ({ page, adminSession, admin, request, server, pageErrors }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await installFakes(page);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance-videos').click();
    const match = page.getByTestId('dance-match');
    await match.getByTestId('match-view-check').click();
    await expect(match.getByTestId('match-empty')).toBeVisible();
    try {
      await match.getByTestId('match-song-query').fill('Neon Comet Starlit Steps');
      await match.getByTestId('match-song-add').click();
      // Adding the song looks for its dance videos at once.
      await match.locator('[data-testid="match-song-pick"][data-video-id="fxdancekar1"]').click();
      const item = (id: string) => match.locator(`[data-testid="match-video"][data-video-id="${id}"]`);
      await expect(item('fxdancecov1')).toContainText('확인 전');
      await expect(item('fxdancepr01')).toBeVisible();
      // Pasted: the lesson of ten minutes is folded away, out of the choices.
      await match.getByTestId('match-links').fill('https://youtu.be/fxdancemir1 https://youtu.be/fxdancetut1');
      await match.getByTestId('match-links-add').click();
      await expect(item('fxdancemir1')).toContainText('거울');
      await expect(match.getByTestId('match-unfit')).toHaveAttribute('data-count', '1');
      await expect(match.getByTestId('match-videos').locator('[data-video-id="fxdancetut1"]')).toHaveCount(0);

      // Both videos and the decision are seen without scrolling on a small laptop.
      await item('fxdancecov1').click();
      await page.evaluate(() => window.scrollTo(0, 0));
      const pair = match.getByTestId('match-pair');
      await expect(pair).toHaveAttribute('data-dance', 'fxdancecov1');
      for (const id of ['match-song-player', 'match-dance-player', 'match-play', 'match-later', 'match-use', 'match-drop']) await expect(match.getByTestId(id)).toBeInViewport({ ratio: 1 });
      for (const id of ['match-song-player', 'match-dance-player']) {
        const box = (await match.getByTestId(id).boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(200);
        expect(box.height).toBeGreaterThanOrEqual(200);
      }

      // D-145: both can be heard, to tell by ear whether they run together; a start nobody confirmed says so.
      await expect(match.getByTestId('match-offset')).toContainText('아직 확정 전');
      await match.getByTestId('match-both').click();
      await expect(match.getByTestId('match-both')).toHaveAttribute('aria-pressed', 'true');
      await expect(match.getByTestId('match-both-help')).toBeVisible();
      expect(await page.evaluate(() => (window as unknown as { __gkFakeYT?: { secondary?: { videoId: string; muted?: boolean; destroyed?: boolean }[] } }).__gkFakeYT?.secondary?.filter((one) => !one.destroyed && one.videoId === 'fxdancecov1').map((one) => one.muted))).toEqual([false]);
      await match.getByTestId('match-both').click();

      // Played together, the dance is where the song is, plus the start that was set.
      const time = (id: string) =>
        page.evaluate((videoId) => {
          type P = { videoId: string; state: number; destroyed?: boolean; getCurrentTime: () => number };
          const registry = (window as unknown as { __gkFakeYT?: { players?: P[]; secondary?: P[] } }).__gkFakeYT;
          const player = [...(registry?.players ?? []), ...(registry?.secondary ?? [])].find((one) => !one.destroyed && one.videoId === videoId);
          return player ? { state: player.state, time: player.getCurrentTime() } : null;
        }, id);
      await match.getByTestId('match-play').click();
      await expect(pair).toHaveAttribute('data-playing', 'true');
      await match.getByTestId('match-later-1').click();
      await match.getByTestId('match-later-1').click();
      await match.getByTestId('match-earlier').click();
      await expect(match.getByTestId('match-offset')).toHaveAttribute('data-offset', '1.9');
      await expect.poll(async () => Math.abs((await time('fxdancecov1'))!.time - (await time('fxdancekar1'))!.time - 1.9) < 0.6, { timeout: 10_000 }).toBe(true);
      await match.getByTestId('match-play').click();
      await expect.poll(async () => (await time('fxdancecov1'))!.state).toBe(2);

      // The tab was shared without its sound: said, nothing changed.
      await match.getByTestId('match-time-one').click();
      await expect(match.getByTestId('match-message')).toContainText('탭 오디오도 공유', { timeout: 30_000 });
      await expect(match.getByTestId('match-offset')).toHaveAttribute('data-offset', '1.9');

      await match.getByTestId('match-use').click();
      await expect(item('fxdancecov1')).toHaveAttribute('data-verdict', 'use');
      await item('fxdancemir1').click();
      await match.getByTestId('match-drop').click();
      await match.getByTestId('match-reason-same').click();
      await expect(item('fxdancemir1')).toHaveAttribute('data-verdict', 'drop');
      // The next video was opened; back to this one.
      await item('fxdancemir1').click();
      await expect(match.getByTestId('match-length').locator('..')).toContainText('동일 영상');
      // Undone, and left out again for a reason in the operator's own words.
      await match.getByTestId('match-drop').click();
      await expect(item('fxdancemir1')).toHaveAttribute('data-verdict', '');
      await match.getByTestId('match-drop').click();
      await match.getByTestId('match-reason-note').fill('자막이 화면을 가림');
      await match.getByTestId('match-reason-other').click();
      await expect(item('fxdancemir1')).toHaveAttribute('data-verdict', 'drop');
      await item('fxdancemir1').click();
      await expect(match.getByTestId('match-length').locator('..')).toContainText('자막이 화면을 가림');
      await item('fxdancepr01').click();
      await match.getByTestId('match-use').click();
      await expect(item('fxdancepr01')).toHaveAttribute('data-verdict', 'use');

      // D-139: the music video is chosen apart from the dances, and is not sent to the motion review.
      await match.getByTestId('match-kind-mv').click();
      await expect(item('fxdancecov1')).toHaveCount(0);
      await expect(pair).toHaveAttribute('data-dance', 'fxdancemv01');
      await expect(match.getByTestId('match-motion')).toHaveCount(0);
      // D-147: a music video can be matched part by part; without the tab's sound it says so.
      await expect(match.getByTestId('match-sections')).toHaveCount(0);
      await match.getByTestId('match-parts').click();
      await expect(match.getByTestId('match-message')).toContainText('탭 오디오도 공유', { timeout: 30_000 });
      await match.getByTestId('match-use').click();
      await expect(item('fxdancemv01')).toHaveAttribute('data-verdict', 'use');
      await match.getByTestId('match-kind-dance').click();

      // The program's turn: the quick look comes first, and one person is sent on by itself (D-140,
      // D-141); then the timing, which says that the shared tab has no sound.
      await match.getByTestId('match-auto-time').click();
      await expect(match.getByTestId('match-running')).toHaveAttribute('data-kind', 'look');
      await expect(match.getByTestId('match-running')).toBeHidden({ timeout: 120_000 });
      await expect(match.getByTestId('match-message')).toContainText('탭 오디오도 공유');
      await expect(match.locator('[data-testid="match-song"][data-video-id="fxdancekar1"]')).toContainText('예비');
      await item('fxdancecov1').click();
      await expect(match.getByTestId('match-solo')).toHaveAttribute('data-advice', /good|look/);
      await expect(match.getByTestId('match-checks').getByTestId('checks-row')).toHaveCount(8);
      for (const id of ['match-song-player', 'match-dance-player', 'match-use', 'match-motion']) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await expect(match.getByTestId(id)).toBeInViewport({ ratio: 1 });
      }
      await expect(item('fxdancecov1')).toHaveAttribute('data-solo', 'true');
      await expect(item('fxdancepr01')).not.toHaveAttribute('data-solo', 'true');
      // Taken back by a person: another look does not send it again, the person can.
      await match.getByTestId('match-motion').click();
      await expect(item('fxdancecov1')).toHaveAttribute('data-solo', 'false');
      await match.getByTestId('match-look').click();
      await expect(match.getByTestId('match-running')).toHaveAttribute('data-kind', 'look');
      await expect(match.getByTestId('match-running')).toBeHidden({ timeout: 60_000 });
      await expect(item('fxdancecov1')).toHaveAttribute('data-solo', 'false');
      await item('fxdancecov1').click();
      await match.getByTestId('match-motion').click();
      await expect(item('fxdancecov1')).toHaveAttribute('data-solo', 'true');
      await item('fxdancepr01').click();
      await expect(match.getByTestId('match-solo')).toHaveAttribute('data-advice', 'poor');

      // Kept by the server, and what visitors get. A song without a dance video, though added last,
      // is folded away below: the screen opens on one with something to see.
      await admin.put('/dance/finds/songs/zzzzzzzzzzz', {});
      await page.reload();
      await match.getByTestId('match-view-check').click();
      await expect(match.getByTestId('match-without')).toHaveAttribute('data-count', '1');
      await expect(match.getByTestId('match-without').getByTestId('match-song')).toBeHidden();
      await expect(match.getByTestId('match-pair')).toHaveAttribute('data-song', 'fxdancekar1');
      await expect(item('fxdancecov1')).toHaveAttribute('data-verdict', 'use');
      await expect(item('fxdancecov1')).toHaveAttribute('data-solo', 'true');
      const offered = (await (await request.get(`${server.url}/api/dance/video?videoId=fxdancekar1`)).json()) as { candidates: Array<{ videoId: string; offsetSec: number }> };
      expect(offered.candidates.map((one) => [one.videoId, one.offsetSec]).sort()).toEqual([['fxdancecov1', 1.9], ['fxdancemv01', 0], ['fxdancepr01', 0]]);
      expect(pageErrors).toEqual([]);
    } finally {
      for (const id of ['fxdancecov1', 'fxdancemir1', 'fxdancepr01', 'fxdancemv01']) await admin.put(`/dance/finds/songs/fxdancekar1/videos/${id}`, { verdict: '', offsetSec: 0, solo: null }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
      await admin.delete('/dance/finds/songs/zzzzzzzzzzz').catch(() => undefined);
    }
  });
});

test.describe('Dance motion review (D-139) [M12]', () => {
  test('a dance of one person is read, looked at beside its moves, given to visitors, read anew, taken back and sent back; what to do next is always there to press [F-M12-48][F-M12-49][F-M12-50]', async ({ page, adminSession, admin, danceAdmin, request, server, pageErrors }) => {
    void danceAdmin; // what this test stores is removed afterwards
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { fxdancecov1: 6 } });
    await installFakes(page);
    await openAdmin(page, adminSession);
    const motion = page.getByTestId('dance-motion');
    const url = '/dance/finds/songs/fxdancekar1/videos';
    try {
      await page.getByTestId('admin-nav-dance').click();
      await expect(motion.getByTestId('motion-empty')).toContainText('댄스모션으로 보내기');
      await admin.post(url, { text: 'https://youtu.be/fxdancecov1 https://youtu.be/fxdancepr01' });
      await admin.put(`${url}/fxdancecov1`, { solo: true, offsetSec: 1.9 });
      await page.reload();
      const item = motion.locator('[data-testid="motion-item"][data-video-id="fxdancecov1"]');
      await expect(item).toHaveAttribute('data-state', 'read');
      // Only the one that was sent.
      await expect(motion.getByTestId('motion-item')).toHaveCount(1);

      const next = motion.getByTestId('motion-next');
      await expect(next).toHaveAttribute('data-next', 'scan');
      await motion.getByTestId('motion-scan').click();
      await expect(motion.getByTestId('motion-progress')).toContainText('보이는 사람 1명', { timeout: 20_000 });
      await expect(motion.getByTestId('motion-tool-player')).toBeInViewport({ ratio: 1 });
      await expect(item).toHaveAttribute('data-state', 'check', { timeout: 90_000 });
      await expect(motion.getByTestId('motion-message')).toContainText('방금 스캔이 끝나');
      await expect(motion.getByTestId('motion-reading')).toBeHidden();

      // The video, its moves, the stretches and the decision fit a small laptop.
      await expect(motion.getByTestId('motion-stretch').first()).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 0));
      for (const id of ['motion-next', 'motion-to-timing', 'motion-scan', 'motion-video', 'motion-figure', 'motion-timeline']) await expect(motion.getByTestId(id)).toBeInViewport({ ratio: 1 });
      const box = (await motion.getByTestId('motion-video').boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(200);
      await motion.getByTestId('motion-play').click();
      await expect(motion.getByTestId('motion-player')).toHaveAttribute('data-playing', 'true');
      await motion.getByTestId('motion-play').click();

      // Its start was not confirmed in the first step: not to be used yet.
      await expect(next).toHaveAttribute('data-next', 'timing');
      await expect(motion.getByTestId('motion-next-title')).toContainText('스캔 완료');
      await expect(motion.getByTestId('motion-ok')).toHaveCount(0);
      await page.screenshot({ path: 'test-results/d152-1-scanned.png' });
      await motion.getByTestId('motion-to-timing').click();
      const match = page.getByTestId('dance-match');
      await expect(match.getByTestId('match-pair')).toHaveAttribute('data-dance', 'fxdancecov1');
      await expect(match.getByTestId('match-to-motion')).toHaveText('댄스모션검수로 돌아가기');
      await match.getByTestId('match-use').click();
      await expect(match.getByTestId('match-awaited')).toContainText('시간 맞추기 완료');
      await page.screenshot({ path: 'test-results/d152-2-timed.png' });
      await match.getByTestId('match-to-motion').click();
      await expect(next).toHaveAttribute('data-next', 'finish');
      await expect(motion.getByTestId('motion-ok')).toBeEnabled();
      for (const [name, width, height] of [['pc', 1440, 900], ['phone', 412, 915], ['small', 360, 740]] as const) {
        await page.setViewportSize({ width, height });
        for (const id of ['motion-ok', 'motion-scan']) await expect(motion.getByTestId(id)).toBeVisible();
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
        await motion.getByTestId('motion-next').scrollIntoViewIfNeeded();
        await page.screenshot({ path: `test-results/d152-3-finish-${name}.png` });
      }
      await page.setViewportSize({ width: 1366, height: 768 });
      await expect(motion.getByTestId('motion-tab-todo')).toHaveAttribute('data-count', '1');
      await motion.getByTestId('motion-ok').click();
      // Done: it leaves what is to do and is kept under "완료".
      await expect(motion.getByTestId('motion-message')).toContainText('완료했습니다');
      await expect(motion.getByTestId('motion-none')).toContainText('할 일이 없습니다');
      await expect(item).toHaveCount(0);
      await page.screenshot({ path: 'test-results/d149-motion-todo.png' });
      await motion.getByTestId('motion-tab-done').click();
      await expect(motion.getByTestId('motion-tab-done')).toHaveAttribute('data-count', '1');
      await expect(item).toHaveAttribute('data-state', 'shown');
      await page.screenshot({ path: 'test-results/d149-motion-done.png' });
      const served = (await (await request.get(`${server.url}/api/dance/learned?videoId=fxdancekar1`)).json()) as { sourceVideoId?: string };
      expect(served.sourceVideoId).toBe('fxdancecov1');

      // D-151: read before the head and quick moves were put right: said, and read anew with one press; visitors keep the song.
      await expect(next).toHaveAttribute('data-next', 'none');
      const { head: _head, ...earlier } = served as { head?: string; quality?: Record<string, unknown> };
      const { reader: _reader, ...quality } = earlier.quality!;
      await admin.put('/dance/learned/fxdancecov1', { document: { ...earlier, quality }, title: 'fxdancecov1' });
      await page.reload();
      await motion.getByTestId('motion-tab-done').click();
      await expect(next).toHaveAttribute('data-next', 'renew');
      await expect(motion.getByTestId('motion-renew-count')).toContainText('다시 스캔 1');
      await expect(item).toHaveAttribute('data-state', 'shown');
      await page.screenshot({ path: 'test-results/d152-4-renew.png' });
      await motion.getByTestId('motion-scan').click();
      await expect(motion.getByTestId('motion-message')).toContainText('방금 스캔이 끝나', { timeout: 60_000 });
      await expect(next).toHaveAttribute('data-next', 'none');
      await expect(item).toHaveAttribute('data-state', 'shown');
      const anew = (await (await request.get(`${server.url}/api/dance/learned?videoId=fxdancekar1`)).json()) as { quality?: { reader?: number } };
      expect(anew.quality?.reader).toBe(2);

      await motion.getByTestId('motion-unpublish').click();
      await expect(motion.getByTestId('motion-tab-todo')).toHaveAttribute('aria-pressed', 'true');
      await expect(item).toHaveAttribute('data-state', 'check');
      await expect(motion.getByTestId('motion-scan')).toHaveText('다시 스캔');
      await motion.getByTestId('motion-back').click();
      await motion.getByTestId('motion-back-yes').click();
      await expect(motion.getByTestId('motion-empty')).toBeVisible();
      expect(pageErrors).toEqual([]);
    } finally {
      for (const id of ['fxdancecov1', 'fxdancepr01']) await admin.put(`${url}/${id}`, { verdict: '', offsetSec: 0, solo: null }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('a karaoke video that does not play here is kept apart and changed for another one (D-143) [F-M12-47]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 200 });
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    try {
      await admin.put('/dance/finds/songs/ERR150karao', {});
      await openAdmin(page, adminSession);
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      await match.getByTestId('match-view-check').click();
      await match.locator('[data-testid="match-song"][data-video-id="ERR150karao"]').click();
      await match.getByTestId('match-links').fill('https://youtu.be/fxdancecov1');
      await match.getByTestId('match-links-add').click();
      // The player refuses the karaoke video: said, kept apart, and another one is taken.
      await expect(match.getByTestId('match-silent')).toBeVisible();
      await expect(match.getByTestId('match-silent-songs')).toHaveAttribute('data-count', '1');
      await page.screenshot({ path: 'test-results/d143.png' });
      await match.getByTestId('match-swap-link').fill('https://youtu.be/fxdancekar1');
      await match.getByTestId('match-swap-link-save').click();
      await expect(match.getByTestId('match-message')).toContainText('재생되는 노래방 영상으로 바꿨습니다');
      await expect(match.getByTestId('match-silent')).toHaveCount(0);
      await expect(match.getByTestId('match-pair')).toHaveAttribute('data-song', 'fxdancekar1');
      await expect(match.getByTestId('match-pair')).toHaveAttribute('data-dance', 'fxdancecov1');
      expect(pageErrors).toEqual([]);
    } finally {
      for (const id of ['ERR150karao', 'fxdancekar1']) await admin.delete(`/dance/finds/songs/${id}`).catch(() => undefined);
    }
  });

  test('a song that only needs an O says so, opens at its dance and goes on once it is pressed (D-149) [F-M12-47]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    try {
      await admin.post('/dance/work', { text: 'https://youtu.be/fxdancecov1' });
      await admin.post(url, { text: 'https://youtu.be/fxdancecov1' });
      await admin.put(`${url}/fxdancecov1`, { solo: true, sound: 'guess', offsetSec: -1.3 });
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      await admin.post(`/dance/work/${work.items[0]!.id}/finish`, {});
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      await expect(match.getByTestId('work-press')).toHaveAttribute('data-song', 'fxdancekar1');
      await expect(match.getByTestId('work-card-press')).toHaveAttribute('data-count', '1');
      await expect(match.getByTestId('work-card-held')).toHaveAttribute('data-count', '0');
      await page.screenshot({ path: 'test-results/d149-press.png' });
      await match.getByTestId('work-press-open').click();
      await expect(match.getByTestId('match-press')).toContainText('O를 눌러 주세요');
      await expect(match.getByTestId('match-pair')).toHaveAttribute('data-dance', 'fxdancecov1');
      await expect(match.getByTestId('match-use')).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: 'test-results/d149-check.png' });
      await match.getByTestId('match-use').click();
      await expect(match.getByTestId('match-press')).toHaveCount(0);
      await match.getByTestId('match-view-work').click();
      await expect(match.getByTestId('work-card-press')).toHaveAttribute('data-count', '0');
      await expect(match.getByTestId('work-card-motion')).toHaveAttribute('data-count', '1');
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const item of work.items) await admin.delete(`/dance/work/${item.id}`).catch(() => undefined);
      await admin.put(`${url}/fxdancecov1`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('songs are worked on one at a time: a pasted link first, on hold without a dance of one person, on to the motion review with one (D-144) [F-M12-47]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(150_000);
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await installFakes(page);
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1366, height: 768 });
    try {
      await openAdmin(page, adminSession);
      // The song search has the box too: it leads to the work list.
      await page.getByTestId('admin-nav-search').click();
      await page.getByTestId('work-text').fill('No Such Singer - No Such Song');
      await page.getByTestId('work-add').click();
      await page.getByTestId('work-go').click();
      const match = page.getByTestId('dance-match');
      await expect(match.getByTestId('work-now-name')).toHaveText('No Such Singer - No Such Song');
      await match.getByTestId('work-draft').click();
      await expect(match.getByTestId('work-text')).toHaveValue(/CORTIS - REDRED/);
      await match.getByTestId('work-text').fill('https://youtu.be/fxdancecov1');
      await match.getByTestId('work-add').click();
      await expect(match.getByTestId('work-said')).toContainText('1곡을 작업 목록에 넣었습니다');
      await expect(match.getByTestId('work-now')).toHaveAttribute('data-song', 'fxdancekar1');
      await expect(match.getByTestId('work-card-waiting')).toHaveAttribute('data-count', '1');
      await page.screenshot({ path: 'test-results/d144-work.png' });

      // The tab is shared without sound: the song stays the one being worked on.
      await match.getByTestId('work-start').click();
      await expect(match.getByTestId('match-running')).toHaveAttribute('data-kind', 'look', { timeout: 30_000 });
      await expect(match.getByTestId('match-running')).toBeHidden({ timeout: 120_000 });
      await expect(match.getByTestId('match-message')).toContainText('탭 오디오도 공유');
      await match.getByTestId('match-view-work').click();
      await expect(match.getByTestId('work-now')).toHaveAttribute('data-status', 'doing');
      for (const step of ['karaoke', 'videos']) await expect(match.getByTestId(`work-step-${step}`)).toHaveAttribute('data-done', 'true');

      // Timed by the operator instead: nothing is left to do for it, and it goes on to the motion review.
      const finds = await admin.get<{ songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string }> }> }>('/dance/finds');
      for (const find of finds.songs.find((song) => song.songVideoId === 'fxdancekar1')!.finds) await admin.put(`/dance/finds/songs/fxdancekar1/videos/${find.danceVideoId}`, find.danceVideoId === 'fxdancecov1' ? { verdict: 'use', solo: true } : { verdict: 'drop', reasons: ['same'] });
      await page.reload();
      await match.getByTestId('work-start').click();
      await expect(match.getByTestId('match-message')).toContainText('여기까지 끝났습니다', { timeout: 60_000 });
      await match.getByTestId('match-view-work').click();
      await expect(match.getByTestId('work-card-motion')).toHaveAttribute('data-count', '1');
      await expect(match.getByTestId('work-step-solo')).toHaveAttribute('data-done', 'false');

      // The next song has no karaoke video: on hold, with what the operator can do.
      await match.getByTestId('work-start').click();
      await expect(match.getByTestId('match-message')).toContainText('보류', { timeout: 60_000 });
      await match.getByTestId('work-card-held').click();
      await expect(match.getByTestId('work-list-held').getByTestId('work-item')).toHaveAttribute('data-reason', 'no_karaoke');
      await expect(match.getByTestId('work-list-held').getByTestId('work-name')).toBeVisible();
      await page.screenshot({ path: 'test-results/d144-held.png' });
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      for (const id of ['fxdancecov1', 'fxdancepr01', 'fxdancemir1', 'fxdancemv01']) await admin.put(`/dance/finds/songs/fxdancekar1/videos/${id}`, { verdict: '', offsetSec: 0, solo: null }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });
});
