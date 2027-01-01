import type { Locator, Page } from '@playwright/test';
import { LEARNED_READER, LM, STANCE, landmarksFromRig, solvePose } from '@gk/dance-coach';
import { horizontalOverflow, openAdmin, type AdminSession } from '../support/e2e';
import { expect, learnedDocument, publishLearned, test } from '../support/dance';
import { presetFakeYouTube } from '../support/fake-youtube';

/**
 * D-100 (trial): the coach learns a song's choreography from its dance video on the operator's
 * screen. The test browser has no real screen sharing and no model download, so a drawn stream
 * stands in for the shared tab and a stand-in reports three dancers; what is checked is the path
 * from the shared picture to the stored choreography that every visitor's coach reads.
 */

/** One person dancing, in the built-in sample catalogue. */
const COVER = 'fxdancecov1';

/**
 * `cutEveryMs`: the shared picture cuts between two very different shots this often (D-109).
 * `still`: nobody moves in the picture itself, so that a rare cut is not hidden by it (D-240).
 * `blackMs`: it is black, with nobody in it, this long from the first picture read (D-178).
 */
async function installFakes(page: Page, detectMs = 0, nobody = false, cutEveryMs = 0, blackMs = 0, still = false): Promise<void> {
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
    ({ cycle, left, right, detectMs, nobody, cutEveryMs, blackMs, still }) => {
      let firstRead = 0;
      const black = () => blackMs > 0 && (firstRead === 0 || performance.now() - firstRead < blackMs);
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
          context.fillStyle = black() ? '#000' : shot ? 'hsl(200 80% 70%)' : `hsl(${Math.floor(Date.now() / 1000) % 360} 40% 45%)`;
          context.fillRect(0, 0, canvas.width, canvas.height);
          // ... or another shot every so often.
          if (shot) {
            context.fillStyle = 'hsl(30 90% 50%)';
            context.fillRect(0, canvas.height / 2, canvas.width, canvas.height / 2);
          }
          // D-240: what moves in the picture is how those who dance are told from a doll or a poster. Fine
          // stripes over all of it, as only the player's part of the tab is read.
          if (!still && !nobody && !black() && !covers()) {
            context.fillStyle = 'rgb(255 255 255 / 0.25)';
            const step = (Math.floor(Date.now() / 100) % 3) * 8;
            for (let x = step; x < canvas.width; x += 24) context.fillRect(x, 0, 12, canvas.height);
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
      // D-107: the cover shows one person dancing.
      const covers = () => {
        type FakePlayer = { videoId: string; state: number; destroyed?: boolean };
        const registry = w.__gkFakeYT as { players?: FakePlayer[]; secondary?: FakePlayer[] } | undefined;
        return [...(registry?.players ?? []), ...(registry?.secondary ?? [])].some((player) => !player.destroyed && player.state === 1 && player.videoId === 'fxdancecov1');
      };
      w.__gkLearnEngine = async () => ({
        // Three dancers; the one in the centre raises and lowers the arms smoothly.
        detect: (source: HTMLCanvasElement) => {
          stats.detections += 1;
          firstRead ||= performance.now();
          const until = performance.now() + detectMs;
          while (performance.now() < until) {
            // a slow computer
          }
          // Told from the picture itself, which comes a moment after it was drawn.
          if (nobody || (blackMs > 0 && source.getContext('2d')!.getImageData(source.width >> 1, source.height >> 1, 1, 1).data.slice(0, 3).every((value) => value < 8))) return [];
          const centre = armsNow();
          return covers() ? [centre] : [left, centre, right];
        },
        close: () => undefined,
      });
      // D-218: the models for a group: all three are found, and the one asked for is read.
      w.__gkCrowdEngine = async () => ({
        find: (picture: HTMLCanvasElement) =>
          nobody
            ? []
            : (covers() ? [armsNow()] : [left, armsNow(), right]).map((person) => {
                const xs = person.map((point) => point.x * picture.width);
                const ys = person.map((point) => point.y * picture.height);
                return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), score: 0.8 };
              }),
        read: (picture: HTMLCanvasElement, crop: { x: number; side: number }) => {
          stats.detections += 1;
          const middle = (crop.x + crop.side / 2) / picture.width;
          return [[left, armsNow(), right].sort((one, two) => Math.abs(one[0]!.x - middle) - Math.abs(two[0]!.x - middle))[0]!];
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
    { cycle, left: shift(stance, -0.3), right: shift(stance, 0.3), detectMs, nobody, cutEveryMs, blackMs, still },
  );
}

/** The screen on phones, a tablet and computers: nothing wider than the window, a picture of each. */
async function lookAt(page: Page, name: string): Promise<void> {
  const before = page.viewportSize()!;
  for (const [width, height] of [[360, 740], [412, 915], [768, 1024], [1280, 800], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    expect(await horizontalOverflow(page), `${name} at ${width}`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/d154-${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize(before);
}

/** D-158: the finished song (the only one) opened from its menu in the motion review. */
async function openFinished(page: Page): Promise<void> {
  await page.getByTestId('motion-to-songs').click();
  await page.getByTestId('songs-open').click();
}

async function openMotion(page: Page, session: AdminSession): Promise<Locator> {
  await openAdmin(page, session);
  await page.getByTestId('admin-nav-dance').click();
  return page.getByTestId('dance-motion');
}

test.describe('Choreography learned from a dance video [M12]', () => {
  test('collected videos are scanned with one press, the centre dancer read and stored; the moves are seen as a figure or a character, timed, finished and served [F-M12-15][F-M12-33][F-M12-52]', async ({ page, request, server, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin; // what this test stores is removed afterwards
    test.setTimeout(120_000);
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { [COVER]: 4 } });
    await installFakes(page);
    // Pasted in "Videos collected from channels and links": its song is found, and it waits.
    await admin.post('/dance/inbox', { text: `https://youtu.be/${COVER}` });
    const song = (await admin.get<{ items: Array<{ danceVideoId: string; songVideoId: string }> }>('/dance/inbox')).items.find((entry) => entry.danceVideoId === COVER)!.songVideoId;
    try {
      const motion = await openMotion(page, adminSession);
      await motion.getByTestId('motion-tab-settings').click();
      const row = motion.getByTestId('auto-scan');
      await expect(row).toHaveAttribute('data-waiting', '1');
      await expect(row).toContainText('Off');
      await row.getByTestId('learn-queue').locator('summary').click();
      await expect(row.locator(`[data-testid="learn-queue-item"][data-video-id="${COVER}"]`)).toHaveAttribute('data-inbox', 'true');

      await lookAt(page, 'waiting');
      await row.getByTestId('learn-auto-start').click();
      const status = row.getByTestId('learn-auto-status');
      await expect(status).toHaveAttribute('data-running', 'true');
      await expect(motion.getByTestId('motion-progress')).toContainText('1 in view', { timeout: 20_000 });
      await expect(motion.getByTestId('motion-tool-player')).toBeInViewport({ ratio: 1 });
      await expect(motion.getByTestId('motion-live-checks')).toHaveAttribute('data-pictures', /^[1-9]/);
      // D-178: the first minute is too short to say "cuts too often"; the figure is shown instead.
      const liveCuts = motion.getByTestId('motion-live-checks').locator('[data-check="cuts"]');
      await expect(liveCuts).toHaveAttribute('data-level', 'early');
      await expect(liveCuts).toContainText('0 so far');
      // D-179: which way the dancer faces is a figure, not a verdict.
      await expect(motion.getByTestId('motion-live-checks').locator('[data-check="angle"]')).toHaveAttribute('data-level', 'info');
      // D-114: it fills the window while it scans.
      await expect(motion).toHaveAttribute('data-wide', 'true');
      await expect.poll(async () => (await admin.get<{ running: Array<{ step: string }> }>('/running')).running.map((one) => one.step)).toEqual(['scan']);
      await page.screenshot({ path: 'test-results/d154-scanning.png' });
      await expect(status).toHaveAttribute('data-running', 'false', { timeout: 60_000 });
      await expect(status).toHaveAttribute('data-kept', '1');
      await expect(row).toHaveAttribute('data-waiting', '0');

      // It is under "To do" at once, with what comes next.
      const item = motion.locator(`[data-testid="motion-item"][data-video-id="${COVER}"]`);
      await expect(item).toHaveAttribute('data-state', 'check');
      await expect(motion.getByTestId('motion-next')).toHaveAttribute('data-next', 'timing');
      expect((await request.get(`${server.url}/api/dance/learned?videoId=${song}`)).status()).toBe(404);

      // The moves as a stick figure and as the coach's character.
      const drawn = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 && value > 0);
      await motion.getByTestId('motion-play').click();
      await expect.poll(() => motion.getByTestId('motion-figure').evaluate(drawn)).toBe(true);
      await expect.poll(() => motion.getByTestId('motion-character').locator('canvas').evaluate(drawn)).toBe(true);
      await lookAt(page, 'todo');

      // Folded: the score's parts, fingers and face, the check sheet, YouTube and the visitors' list.
      const details = motion.getByTestId('motion-details');
      await expect(details.getByTestId('quality-panel')).toBeHidden();
      await details.locator('summary').click();
      await expect(details.getByTestId('quality-part')).toHaveCount(4);
      expect(Number(await details.getByTestId('quality-panel').getAttribute('data-score'))).toBeGreaterThanOrEqual(90);
      await expect(details.getByTestId('quality-detail-row')).toHaveCount(2);
      // D-173: the dancer here only moves the arms.
      await expect(details.getByTestId('quality-jumps')).toHaveAttribute('data-jumps', '0');
      await expect(details.getByTestId('checks-row')).toHaveCount(8);
      await expect(details.getByTestId('motion-youtube')).toHaveAttribute('href', `https://www.youtube.com/watch?v=${COVER}`);
      await expect(details.getByTestId('learn-item-listing')).toBeVisible();
      await lookAt(page, 'details');

      // Timed in the other menu, though it was never sent from there; then finished here.
      await motion.getByTestId('motion-to-timing').click();
      const match = page.getByTestId('dance-match');
      await expect(match.getByTestId('match-pair')).toHaveAttribute('data-dance', COVER);
      await match.getByTestId('match-use').click();
      await match.getByTestId('match-to-motion').click();
      await expect(motion.getByTestId('motion-next')).toHaveAttribute('data-next', 'finish');
      await expect(motion.getByTestId('motion-item')).toHaveCount(1);
      await motion.getByTestId('motion-ok').click();
      await expect(motion.getByTestId('motion-to-songs')).toHaveAttribute('data-count', '1');

      // What every visitor's coach reads: the centre dancer's arms go up and down.
      const served = await request.get(`${server.url}/api/dance/learned?videoId=${song}`);
      expect(served.status()).toBe(200);
      const stored = (await served.json()) as { sourceVideoId: string; fps: number; dofs: string[]; frames: number[][]; handL?: Array<number[] | null>; face?: Array<number[] | null>; seen?: Array<number[] | null>; quality?: { second?: number; repaired?: number } };
      expect(stored.sourceVideoId).toBe(COVER);
      // D-123: 30 frames a second, with what was seen of each part, the fingers and the face beside the moves.
      expect(stored.fps).toBe(30);
      expect(stored.seen?.some(Boolean)).toBe(true);
      expect(stored.handL?.find(Boolean)?.[1]).toBeGreaterThan(20);
      expect(stored.face?.find(Boolean)?.[0]).toBe(60);
      // D-124: the second reading checked the joints; most agreed.
      expect(stored.quality?.second).toBeGreaterThan(0.5);
      expect(typeof stored.quality?.repaired).toBe('number');
      const raise = stored.dofs.indexOf('armRaiseL');
      expect(stored.frames.filter((frame) => frame && (frame[raise] ?? 0) > 120).length).toBeGreaterThan(0);
      expect(stored.frames.filter((frame) => frame && (frame[raise] ?? 0) < 40).length).toBeGreaterThan(0);
      expect(pageErrors).toEqual([]);
    } finally {
      await admin.put(`/dance/finds/songs/${song}/videos/${COVER}`, { verdict: '', offsetSec: 0, solo: null }).catch(() => undefined);
      await admin.delete(`/dance/finds/songs/${song}`).catch(() => undefined);
    }
  });

  // D-123: 150 ms a picture, far more than a frame of 1/30 s: the video plays at the slowest speed, 0.25×.
  test('on a slow computer the dance video plays slower, so no move is missed; turned off, nothing half read is stored [F-M12-15][F-M12-52]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { [COVER]: 30 } });
    await installFakes(page, 150);
    await admin.post('/dance/inbox', { text: COVER });
    const motion = await openMotion(page, adminSession);
    await motion.getByTestId('motion-tab-settings').click();
    await motion.getByTestId('learn-auto-start').click();
    await expect(motion.getByTestId('motion-progress')).toHaveAttribute('data-rate', '0.25', { timeout: 20_000 });
    await motion.getByTestId('learn-auto-stop').click();
    await expect(motion.getByTestId('motion-message')).toContainText('The automatic scan is off');
    await expect(motion.getByTestId('auto-scan')).toHaveAttribute('data-waiting', '1');
    expect((await admin.get<{ learned: unknown[] }>('/dance/learned')).learned).toHaveLength(0);
    expect(pageErrors).toEqual([]);
  });

  test('the automatic scan goes through the most sung songs: one person dancing is looked for, learned and saved [F-M12-16][F-M12-52]', async ({ page, request, server, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(90_000);
    // D-113: searching dance videos for sung songs is chosen in the settings.
    await admin.setSetting('dance.learn', { searchSungSongs: true, autoFinish: false });
    // Someone sang the song (the player's report), so it is in the list; its dance video is not looked up yet.
    const played = await request.post(`${server.url}/api/playback`, { headers: { origin: server.url }, data: { videoId: 'fxdancekar1', country: 'KR', outcome: 'ok' } });
    expect(played.ok()).toBe(true);
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { fxdancecov1: 4 } });
    await installFakes(page);
    const motion = await openMotion(page, adminSession);
    await motion.getByTestId('motion-tab-settings').click();
    const status = motion.getByTestId('learn-auto-status');
    await expect(status).toContainText('1 sung songs have no dance video looked up yet');
    await motion.getByTestId('motion-tab-settings').click();
    await motion.getByTestId('learn-auto-start').click();
    await expect(status).toHaveAttribute('data-running', 'true');
    // D-107, D-115: the cover shows one person in full view, so it is scanned and saved.
    await expect(status).toContainText('Checking for one dancer', { timeout: 30_000 });
    await expect(status).toHaveAttribute('data-dancers', '1', { timeout: 60_000 });
    await expect(status).toHaveAttribute('data-running', 'false', { timeout: 60_000 });
    await expect(status).toHaveAttribute('data-kept', '1');
    await expect(status).toHaveAttribute('data-review', '0');
    await expect(status).toContainText('Nothing more to learn for now');
    // D-113: what was saved waits for its start to be checked.
    await expect(motion.getByTestId('motion-item')).toHaveCount(1);
    await expect(motion.getByTestId('motion-item')).toHaveAttribute('data-video-id', COVER);
    await expect(motion.getByTestId('motion-next')).toHaveAttribute('data-next', 'timing');
    // The song that found it is not in the review catalogue here, so the visitors' list cannot show it.
    await motion.getByTestId('motion-details').locator('summary').click();
    await expect(motion.getByTestId('learn-listing-check')).toHaveAttribute('data-reason', 'not_in_catalogue');
    // Taken off, neither this list nor the automatic scan has it again.
    await motion.getByTestId('motion-back').click();
    await motion.getByTestId('motion-back-yes').click();
    await expect(motion.getByTestId('motion-empty')).toBeVisible();
    expect((await request.get(`${server.url}/api/dance/learned?videoId=${COVER}`)).status()).toBe(404);
    expect(pageErrors).toEqual([]);
  });

  test('a dance video where no dancer is seen is left out automatically; the operator can still have it scanned [F-M12-16][F-M12-31]', async ({ page, request, server, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(90_000);
    await admin.setSetting('dance.learn', { searchSungSongs: true, autoFinish: false });
    await request.post(`${server.url}/api/playback`, { headers: { origin: server.url }, data: { videoId: 'fxdancekar1', country: 'KR', outcome: 'ok' } });
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await installFakes(page, 0, true);
    const motion = await openMotion(page, adminSession);
    await motion.getByTestId('motion-tab-settings').click();
    await motion.getByTestId('learn-auto-start').click();
    const status = motion.getByTestId('learn-auto-status');
    await expect(status).toHaveAttribute('data-running', 'true');
    // Nobody is seen in any of them (the cover is tried first, then the practice video).
    await expect(status).toHaveAttribute('data-running', 'false', { timeout: 60_000 });
    await expect(status).toHaveAttribute('data-kept', '0');
    // D-117: failing the short look, they wait for nobody: folded away under "Left out automatically".
    await expect(status).toHaveAttribute('data-review', '0');
    await expect(motion.getByTestId('motion-empty')).toBeVisible();
    await page.goto('/admin/#/dance-inbox');
    const learn = page.getByTestId('dance-inbox');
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
    // D-179: on a phone the verdicts are not cut off beside the sheet.
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 360, height: 740 });
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    // Also with a wider typeface, on a device without the one of the design (D-209).
    const wide = await page.addStyleTag({ content: '* { font-family: "DejaVu Sans", Verdana, sans-serif !important; }' });
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: 'test-results/d209-checks-360.png' });
    await wide.evaluate((element) => (element as Element).remove());
    await page.setViewportSize(size);
    await filtered.getByTestId('learn-review-manual').click();
    // D-154: it waits in the motion review, and is scanned there without being looked at first.
    await expect(motion.getByTestId('motion-item')).toHaveAttribute('data-video-id', 'fxdancepr01');
    await expect(motion.getByTestId('motion-next')).toHaveAttribute('data-next', 'rescan');
    await motion.getByTestId('motion-scan').click();
    await expect(motion.getByTestId('motion-message')).toContainText('Nobody dancing was found', { timeout: 30_000 });
    expect(pageErrors).toEqual([]);
  });

  test('the picture coming on before the dancer is seen is not a camera cut, and the first minute says so far, not "poor" (D-178) [F-M12-45]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(90_000);
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { [COVER]: 12 } });
    await installFakes(page, 0, false, 0, 2000);
    await admin.post('/dance/inbox', { text: `https://youtu.be/${COVER}` });
    const motion = await openMotion(page, adminSession);
    await motion.getByTestId('motion-tab-settings').click();
    await motion.getByTestId('learn-auto-start').click();
    const live = motion.getByTestId('motion-live-checks');
    const cuts = live.locator('[data-check="cuts"]');
    // The black start was read (nobody in some pictures), then the dancer.
    await expect(live.locator('[data-check="angle"]')).toContainText('front 100%', { timeout: 20_000 });
    await expect(cuts).toHaveAttribute('data-level', 'early');
    await expect(cuts).toContainText('0 so far');
    await expect(cuts).toContainText('Checking');
    await page.screenshot({ path: 'test-results/d178-live.png' });
    await expect(motion.getByTestId('learn-auto-status')).toHaveAttribute('data-running', 'false', { timeout: 60_000 });
    // The finished scan's sheet, judged: no cut in it.
    await motion.getByTestId('motion-details').locator('summary').click();
    await expect(motion.getByTestId('motion-checks').locator('[data-check="cuts"]')).toHaveAttribute('data-level', 'ok');
    await lookAt(page, 'checks');
    expect(pageErrors).toEqual([]);
  });

  test('a video that cuts between camera angles too often is left out automatically, with that reason [F-M12-21][F-M12-31]', async ({ page, request, server, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(90_000);
    await admin.setSetting('dance.learn', { searchSungSongs: true, autoFinish: false });
    await request.post(`${server.url}/api/playback`, { headers: { origin: server.url }, data: { videoId: 'fxdancekar1', country: 'KR', outcome: 'ok' } });
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { fxdancecov1: 4 } });
    await installFakes(page, 0, false, 700);
    const motion = await openMotion(page, adminSession);
    await motion.getByTestId('motion-tab-settings').click();
    await motion.getByTestId('learn-auto-start').click();
    const status = motion.getByTestId('learn-auto-status');
    await expect(status).toHaveAttribute('data-running', 'true');
    await expect(status).toHaveAttribute('data-running', 'false', { timeout: 60_000 });
    await expect(status).toHaveAttribute('data-kept', '0');
    // The one-dancer cover is looked at (D-107, D-115), and it cuts between shots every 0.7 s.
    await page.goto('/admin/#/dance-inbox');
    const learn = page.getByTestId('dance-inbox');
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

  test('dances scanned before are on the same two lists: found by title, linked to their song when it is missing [F-M12-22][F-M12-25][F-M12-52]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    const ids = Array.from({ length: 13 }, (_, i) => `PAGEdance${String(i).padStart(2, '0')}`);
    for (const [i, id] of ids.entries()) {
      await admin.put(`/dance/learned/${id}`, { document: learnedDocument(id, { seconds: 2 }), title: i === 7 ? 'Starlit Steps cover' : `Dance ${i}` });
      // D-113: done once a song's start is checked; one is left without its song.
      if (i < 12) await publishLearned(admin, id, `PAGEsongs${String(i).padStart(2, '0')}`);
    }
    await presetFakeYouTube(page, { defaultDuration: 4 });
    const motion = await openMotion(page, adminSession);
    await expect(motion.getByTestId('motion-tab-todo')).toHaveAttribute('data-count', '1');
    await expect(motion.getByTestId('motion-to-songs')).toHaveAttribute('data-count', '12');
    const next = motion.getByTestId('motion-next');
    await expect(next).toHaveAttribute('data-next', 'song');
    await lookAt(page, 'song');
    await motion.getByTestId('motion-song-link').fill('https://youtu.be/LINKsongKY1');
    await motion.getByTestId('motion-song-save').click();
    await expect(next).toHaveAttribute('data-next', 'timing');

    // D-158: what is done has its own menu; the earlier address leads there.
    await page.goto('/admin/#/overview');
    await page.goto('/admin/#/dance/done');
    const finished = page.getByTestId('dance-songs');
    await expect(finished.getByTestId('songs-row')).toHaveCount(12);
    await finished.getByTestId('songs-search').fill('starlit');
    await expect(finished.getByTestId('songs-row')).toHaveCount(1);
    await finished.getByTestId('songs-open').click();
    await expect(motion.getByTestId('auto-scan')).toHaveCount(0);
    await expect(motion.getByTestId('motion-item')).toHaveCount(1);
    await expect(motion.getByTestId('motion-player')).toHaveAttribute('data-dance', 'PAGEdance07');
    await expect(motion.getByTestId('motion-unpublish')).toBeVisible();

    // The settings are the second tab, and an address of their own; the earlier screen's address leads here.
    await motion.getByTestId('motion-tab-settings').click();
    await expect(motion.getByTestId('learn-artists')).toBeVisible();
    await expect(motion.getByTestId('dance-list')).toBeHidden();
    await expect(motion.getByTestId('dance-character-basic')).toBeVisible();
    await lookAt(page, 'settings');
    await expect(motion.getByTestId('motion-item')).toHaveCount(0);
    await page.goto('/admin/#/dance-learn');
    await expect(page.getByTestId('admin-section-dance')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('another channel\'s video of the same song that agrees is merged into the dance, counted apart from the same channel and marked verified (D-116) [F-M12-30]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await admin.put('/dance/learned/fxdancepr01', { document: learnedDocument('fxdancepr01'), title: 'Starlit Steps practice', songVideoIds: ['fxdancekar1'] });
    await publishLearned(admin, 'fxdancepr01', 'fxdancekar1');
    const saved = await admin.put<{ upgrade: { status: string; baseVideoId: string } }>('/dance/learned/fxdancecov1', { document: learnedDocument('fxdancecov1'), title: 'Starlit Steps cover', songVideoIds: ['fxdancekar1'] });
    expect(saved.upgrade).toMatchObject({ status: 'merged', baseVideoId: 'fxdancepr01' });
    await presetFakeYouTube(page, { defaultDuration: 4 });
    const motion = await openMotion(page, adminSession);
    await openFinished(page);
    // The merged video is only a source: one row, learned once in its own channel and once in another.
    await expect(motion.getByTestId('motion-item')).toHaveCount(1);
    await expect(motion.getByTestId('motion-item')).toHaveAttribute('data-video-id', 'fxdancepr01');
    await motion.getByTestId('motion-details').locator('summary').click();
    await expect(motion.getByTestId('learn-item-learned')).toHaveAttribute('data-same', '1');
    await expect(motion.getByTestId('learn-item-learned')).toHaveAttribute('data-other', '1');
    await expect(motion.getByTestId('learn-item-verified')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('dance video links are pasted many at once and whole dance channels registered; a video without its song gets one picked [F-M12-26][F-M12-27][F-M12-42]', async ({ page, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 4 });
    await openAdmin(page, adminSession);
    await page.goto('/admin/#/dance-inbox');
    const learn = page.getByTestId('dance-inbox');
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
    // Nothing is scanned from here (D-154: the automatic scan is in the motion review).
    await expect(learn.getByTestId('learn-auto-start')).toHaveCount(0);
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
    await page.getByTestId('motion-tab-settings').click();
    const waits = page.getByTestId('learn-queue');
    await waits.locator('summary').click();
    await expect(waits.locator('[data-testid="learn-queue-item"][data-video-id="fxminaoth01"]')).toHaveAttribute('data-inbox', 'true');
    await expect(waits.locator('[data-testid="learn-queue-item"][data-video-id="fxdancecov1"]')).toHaveAttribute('data-inbox', 'true');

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
      for (const id of ['match-song-player', 'match-dance-player', 'match-play', 'match-later', 'match-use', 'match-drop', 'match-song-bar', 'match-dance-bar', 'match-judged']) await expect(match.getByTestId(id)).toBeInViewport({ ratio: 1 });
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

      // D-190: where each video is and how long it is; either bar moves both, 1.9 s apart.
      const at = async (id: string) => Number(await match.getByTestId(`match-${id}-time`).getAttribute('data-at'));
      const length = Number(await match.getByTestId('match-dance-time').getAttribute('data-length'));
      expect(length).toBeGreaterThan(5);
      const half = Math.round(length / 2);
      await match.getByTestId('match-song-bar').fill(String(half));
      await expect.poll(async () => [Math.round((await time('fxdancekar1'))!.time * 10), Math.round((await time('fxdancecov1'))!.time * 10)]).toEqual([half * 10, half * 10 + 19]);
      await expect.poll(() => at('dance')).toBe(half + 1.9);
      await match.getByTestId('match-dance-bar').fill(String(half));
      await expect.poll(async () => Math.round((await time('fxdancekar1'))!.time * 10)).toBe(half * 10 - 19);
      // Before the song starts there is only the dance video.
      await match.getByTestId('match-dance-bar').fill('1');
      await expect.poll(async () => Math.round((await time('fxdancecov1'))!.time * 10)).toBe(10);
      await expect(match.getByTestId('song-cover')).toContainText('추정');
      await match.getByTestId('match-end').click();
      await expect.poll(async () => (await time('fxdancecov1'))!.time).toBeGreaterThanOrEqual(Math.max(0, length - 15.5));
      await lookAt(page, 'times');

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
      // D-166: the live board of another window hears that it works, and that it has ended.
      const working = async () => (await admin.get<{ running: Array<{ step: string }> }>('/running')).running.map((one) => one.step);
      await expect.poll(working).toEqual([expect.stringMatching(/^(dance|timing)$/)]);
      await expect(match.getByTestId('match-running')).toBeHidden({ timeout: 120_000 });
      await expect.poll(working).toEqual([]);
      // D-231: the third one shows people far too small: refused by the look, so there is nothing to hear.
      await expect(match.getByTestId('match-message')).toContainText('영상 3개를 훑어보고 0개의 시간을 맞춰');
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
      for (const id of ['motion-next', 'motion-to-timing', 'motion-scan', 'motion-song', 'motion-video', 'motion-timeline']) await expect(motion.getByTestId(id)).toBeInViewport({ ratio: 1 });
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
      // Done: it leaves what is to do and is kept under "완성된 댄스곡".
      await expect(motion.getByTestId('motion-message')).toContainText('완료했습니다');
      await expect(motion.getByTestId('motion-none')).toContainText('할 일이 없습니다');
      await expect(item).toHaveCount(0);
      await page.screenshot({ path: 'test-results/d149-motion-todo.png' });
      await expect(motion.getByTestId('motion-to-songs')).toHaveAttribute('data-count', '1');
      await openFinished(page);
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
      await expect(next).toHaveAttribute('data-next', 'renew');
      await expect(motion.getByTestId('motion-renew-count')).toContainText('다시 스캔 1');
      await expect(item).toHaveAttribute('data-state', 'shown');
      await page.screenshot({ path: 'test-results/d152-4-renew.png' });
      await motion.getByTestId('motion-scan').click();
      await expect(motion.getByTestId('motion-message')).toContainText('방금 스캔이 끝나', { timeout: 60_000 });
      await expect(next).toHaveAttribute('data-next', 'none');
      await expect(item).toHaveAttribute('data-state', 'shown');
      const anew = (await (await request.get(`${server.url}/api/dance/learned?videoId=fxdancekar1`)).json()) as { quality?: { reader?: number } };
      expect(anew.quality?.reader).toBe(LEARNED_READER);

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

  test('four panels play at the same moment, each with its problems to press; a press puts it right or goes on to another dance video, and what is left is listed (D-157) [F-M12-54][F-M12-55]', async ({ page, adminSession, admin, danceAdmin, request, server, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await presetFakeYouTube(page, { defaultDuration: 60 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    const motion = page.getByTestId('dance-motion');
    const item = (id: string) => motion.locator(`[data-testid="motion-item"][data-video-id="${id}"]`);
    const stored = async () => (await (await request.get(`${server.url}/api/dance/learned?videoId=fxdancecov1`)).json()) as { dofs: string[]; frames: Array<number[] | null> };
    try {
      await admin.post(url, { text: 'https://youtu.be/fxdancecov1 https://youtu.be/fxdancepr01' });
      await admin.put(`${url}/fxdancecov1`, { solo: true, offsetSec: 1.9, verdict: 'use' });
      await admin.put('/dance/learned/fxdancecov1', { document: learnedDocument('fxdancecov1', { seconds: 20 }), title: 'Starlit Steps cover', songVideoIds: ['fxdancekar1'] });
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance').click();
      await expect(item('fxdancecov1')).toHaveAttribute('data-state', 'check');

      // All four on a PC, and the dance follows the karaoke video at its start.
      for (const id of ['panel-song', 'panel-dance', 'motion-play', 'panel-motion', 'panel-character']) await expect(motion.getByTestId(id)).toBeVisible();
      await expect(motion.getByTestId('song-videos')).toHaveAttribute('data-scanned', '1');
      // A yellow part of the bar is said in the panel of the moves too.
      const doubtful = Number(await motion.getByTestId('motion-timeline').getAttribute('data-doubtful'));
      const flagged = await motion.getByTestId('panel-motion').getAttribute('data-found');
      if (doubtful > 0 || flagged) await expect(motion.getByTestId('panel-motion-state')).toContainText('▲');
      // On a small laptop too.
      await page.setViewportSize({ width: 1366, height: 768 });
      for (const id of ['motion-song', 'motion-video', 'motion-figure', 'motion-character']) await expect(motion.getByTestId(id)).toBeInViewport({ ratio: 1 });
      for (const id of ['motion-song', 'motion-video']) {
        const size = (await motion.getByTestId(id).boundingBox())!;
        expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(200);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await motion.getByTestId('motion-play').click();
      await expect(motion.getByTestId('motion-player')).toHaveAttribute('data-playing', 'true');
      await page.waitForTimeout(1500);
      await page.screenshot({ path: 'test-results/d157-four.png' });
      await motion.getByTestId('motion-play').click();
      await expect(motion.getByTestId('motion-player')).toHaveAttribute('data-playing', 'false');

      // Left and right swapped: said first, done with the second press, and kept.
      const before = await admin.get<{ mirrored: boolean }>('/dance/mirrored?videoId=fxdancecov1');
      const was = await stored();
      await motion.getByTestId('problem-character_mirrored').click();
      await expect(motion.getByTestId('problem-fix')).toHaveAttribute('data-fix', 'mirror');
      await motion.getByTestId('problem-go').click();
      await expect(motion.getByTestId('motion-message')).toContainText('왼쪽과 오른쪽을 바꿨습니다');
      expect((await admin.get<{ mirrored: boolean }>('/dance/mirrored?videoId=fxdancecov1')).mirrored).toBe(!before.mirrored);
      const left = was.dofs.indexOf('armRaiseL');
      const right = was.dofs.indexOf('armRaiseR');
      const turned = await stored();
      const at = was.frames.findIndex((frame) => frame && Math.abs((frame[left] ?? 0) - (frame[right] ?? 0)) > 5);
      if (at >= 0) expect(turned.frames[at]![left]).toBeCloseTo(was.frames[at]![right]!, 0);

      // Several people in it: off the list, and the song's next dance video comes up to be scanned.
      await motion.getByTestId('problem-dance_many').click();
      await expect(motion.getByTestId('problem-fix')).toContainText('다음 안무 영상');
      await motion.getByTestId('problem-go').click();
      await expect(item('fxdancepr01')).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
      await expect(item('fxdancecov1')).toHaveCount(0);
      const finds = await admin.get<{ songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string; solo: boolean | null }> }> }>('/dance/finds');
      expect(finds.songs.find((one) => one.songVideoId === 'fxdancekar1')!.finds.find((one) => one.danceVideoId === 'fxdancecov1')!.solo).toBe(false);

      await motion.getByTestId('motion-tab-settings').click();
      await expect(motion.locator('[data-testid="problem-kind"][data-problem="character_mirrored"]')).toHaveAttribute('data-fixed', '1');
      await expect(motion.locator('[data-testid="problem-kind"][data-problem="dance_many"]')).toBeVisible();
      await page.screenshot({ path: 'test-results/d157-left.png' });
      expect(pageErrors).toEqual([]);
    } finally {
      await admin.put('/dance/mirrored/fxdancecov1', { mirrored: false }).catch(() => undefined);
      for (const id of ['fxdancecov1', 'fxdancepr01']) await admin.put(`${url}/${id}`, { verdict: '', offsetSec: 0, solo: null }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('in a video of several people the operator presses whom to scan; asked again after a camera cut, not for a slower pass (D-160) [F-M12-60]', async ({ page, admin, adminSession, danceAdmin, request, server, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { fxdancepr01: 5 } });
    await installFakes(page);
    const url = '/dance/finds/songs/fxdancekar1/videos';
    const picker = page.getByTestId('person-picker');
    try {
      await admin.post(url, { text: 'https://youtu.be/fxdancepr01' });
      await admin.put(`${url}/fxdancepr01`, { solo: true, look: 'not_solo' });
      const motion = await openMotion(page, adminSession);
      await expect(motion.getByTestId('motion-several')).toContainText('여러 명');
      await page.screenshot({ path: 'test-results/d160-next.png' });
      await motion.getByTestId('motion-pick').click();

      // The video stops and all three are there to press; the player is not covered, it is out of the way.
      await expect(picker).toHaveAttribute('data-people', '3', { timeout: 20_000 });
      await expect(picker).toHaveAttribute('data-reason', 'start');
      await expect(motion.getByTestId('motion-tool-player')).toBeHidden();
      for (const id of ['person-box', 'person-number']) await expect(picker.getByTestId(id)).toHaveCount(3);
      for (const box of await picker.getByTestId('person-box').all()) await expect(box).toBeInViewport({ ratio: 1 });
      await expect(picker.getByTestId('person-absent')).toBeInViewport({ ratio: 1 });
      await lookAt(page, 'pick');
      const secondary = () => page.evaluate(() => (window as unknown as { __gkFakeYT: { secondary: Array<{ videoId: string; state: number; time: number }> } }).__gkFakeYT.secondary.find((one) => one.videoId === 'fxdancepr01' && one.time > 0)!.time);
      const stoppedAt = await secondary();
      await page.waitForTimeout(400);
      expect(await secondary()).toBe(stoppedAt);

      // The one on the left stands still while the centre raises the arms.
      await picker.locator('[data-testid="person-box"][data-person="0"]').click();
      await expect(picker).toHaveCount(0);
      await expect(motion.getByTestId('motion-tool-player')).toBeInViewport({ ratio: 1 });
      await expect(motion).toHaveAttribute('data-wide', 'false', { timeout: 60_000 });
      await expect(picker).toHaveCount(0);
      await expect(motion.getByTestId('motion-message')).toContainText('저장했습니다');
      const dance = (await (await request.get(`${server.url}/api/dance/learned?videoId=fxdancepr01`)).json()) as { dofs: string[]; frames: Array<number[] | null>; quality: { picked?: number } };
      expect(dance.quality.picked).toBe(1);
      const arm = dance.dofs.indexOf('armRaiseL');
      expect(Math.max(...dance.frames.map((frame) => frame?.[arm] ?? 0))).toBeLessThan(45);
      // The others in it are no trouble any more.
      await expect(motion.getByTestId('panel-dance')).toBeVisible();
      expect((await admin.get<{ open: Array<{ problem: string }> }>('/dance/problems')).open.map((one) => one.problem)).not.toContain('dance_many');

      // Scanned again as usual: the same person, known without asking.
      await motion.getByTestId('motion-scan').click();
      await expect(motion).toHaveAttribute('data-wide', 'true');
      await expect(motion).toHaveAttribute('data-wide', 'false', { timeout: 60_000 });
      expect(await picker.count()).toBe(0);
      const again = (await (await request.get(`${server.url}/api/dance/learned?videoId=fxdancepr01`)).json()) as typeof dance;
      expect(again.quality.picked).toBe(1);

      // Stopped while it asks: back to the list, nothing stored.
      await motion.getByTestId('motion-pick').click();
      await expect(picker).toBeVisible({ timeout: 20_000 });
      await motion.getByTestId('motion-stop').click();
      await expect(motion).toHaveAttribute('data-wide', 'false');
      await expect(picker).toHaveCount(0);
      // D-188: the score below is of the scan before.
      await expect(motion.getByTestId('motion-message')).toContainText(/방금 멈춘 스캔은 저장하지 않았습니다\. 아래에 보이는 \d+점은 끝까지 읽은 스캔의 결과입니다/);
      await page.screenshot({ path: 'test-results/d188-stopped.png' });
      expect(pageErrors).toEqual([]);
    } finally {
      await admin.put(`${url}/fxdancepr01`, { verdict: '', solo: null }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('after a camera cut the person is asked for again, and "stop asking" goes on by itself (D-160) [F-M12-60]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    test.setTimeout(120_000);
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { fxdancepr01: 12 } });
    await installFakes(page, 0, false, 2500, 0, true);
    const url = '/dance/finds/songs/fxdancekar1/videos';
    const picker = page.getByTestId('person-picker');
    try {
      await admin.post(url, { text: 'https://youtu.be/fxdancepr01' });
      await admin.put(`${url}/fxdancepr01`, { solo: true });
      const motion = await openMotion(page, adminSession);
      await motion.getByTestId('motion-pick').click();
      await expect(picker).toHaveAttribute('data-reason', /start|cut/, { timeout: 20_000 });
      const first = await picker.getAttribute('data-sec');
      await picker.locator('[data-testid="person-box"][data-person="1"]').click();
      await expect(picker).toHaveAttribute('data-reason', 'cut', { timeout: 20_000 });
      expect(Number(await picker.getAttribute('data-sec'))).toBeGreaterThan(Number(first));
      await picker.getByTestId('person-auto').click();
      await expect(motion).toHaveAttribute('data-wide', 'false', { timeout: 90_000 });
      await expect(picker).toHaveCount(0);
      expect(pageErrors).toEqual([]);
    } finally {
      await admin.put(`${url}/fxdancepr01`, { solo: null }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('a pasted dance video is opened at once; one the player is refused is not "nearly done" but left out for the next (D-160) [F-M12-59]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 60, refused: ['fxdancecov1'] });
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    try {
      await admin.post('/dance/work', { text: 'https://youtu.be/fxdancecov1' });
      await admin.post(url, { text: 'https://youtu.be/fxdancecov1' });
      await admin.put(`${url}/fxdancecov1`, { solo: true, sound: 'drift' });
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      await admin.post(`/dance/work/${work.items[0]!.id}/finish`, {});
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      await match.getByTestId('match-view-check').click();
      await match.locator('[data-testid="match-song"][data-video-id="fxdancekar1"]').click();
      const card = (id: string) => match.locator(`[data-testid="match-video"][data-video-id="${id}"]`);
      const pair = match.getByTestId('match-pair');

      await expect(pair).toHaveAttribute('data-dance', 'fxdancecov1');
      await expect(match.getByTestId('match-dance-refused')).toContainText('재생할 수 없습니다');
      await expect(match.getByTestId('match-use')).toBeDisabled();
      await expect(card('fxdancecov1')).toContainText('재생 안 됨');

      // Another one is put in: it is the open one now. The tests before this one on the same server may have found it already.
      const before = await admin.get<{ songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string }> }> }>('/dance/finds');
      const known = before.songs.find((song) => song.songVideoId === 'fxdancekar1')!.finds.some((find) => find.danceVideoId === 'fxdancemir1');
      await match.getByTestId('match-links').fill('https://youtu.be/fxdancemir1');
      await match.getByTestId('match-links-add').click();
      await expect(pair).toHaveAttribute('data-dance', 'fxdancemir1');
      await expect(card('fxdancemir1')).toHaveAttribute('aria-pressed', 'true');
      await expect(match.getByTestId('match-message')).toContainText(known ? '이미 있는 영상이라' : '넣은 영상으로 바꿨습니다');
      await expect(card('fxdancemir1')).toBeInViewport({ ratio: 1 });
      await expect(match.getByTestId('match-dance-refused')).toHaveCount(0);
      await lookAt(page, 'swap');

      // Back at the refused one: one press leaves it out and opens the next.
      await card('fxdancecov1').click();
      await expect(match.getByTestId('match-refused-next')).toContainText('다음 영상 보기');
      await lookAt(page, 'refused');
      await match.getByTestId('match-refused-next').click();
      await expect(pair).not.toHaveAttribute('data-dance', 'fxdancecov1');
      await expect(card('fxdancecov1')).toHaveAttribute('data-verdict', 'drop');
      const { songs } = await admin.get<{ songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string; reasons: string[] }> }> }>('/dance/finds');
      expect(songs.find((one) => one.songVideoId === 'fxdancekar1')!.finds.find((one) => one.danceVideoId === 'fxdancecov1')!.reasons).toEqual(['unplayable']);
      // Put in once more: the one that is here is opened.
      await match.getByTestId('match-links').fill('https://youtu.be/fxdancecov1');
      await match.getByTestId('match-links-add').click();
      await expect(pair).toHaveAttribute('data-dance', 'fxdancecov1');
      await expect(match.getByTestId('match-message')).toContainText('이미 있는 영상');
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const item of work.items) await admin.delete(`/dance/work/${item.id}`).catch(() => undefined);
      await admin.put(`${url}/fxdancecov1`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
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
      // Its dances came along (which one is open depends on what tests before on this server found).
      await expect(match.locator('[data-testid="match-video"][data-video-id="fxdancecov1"]')).toHaveCount(1);
      expect(pageErrors).toEqual([]);
    } finally {
      for (const id of ['ERR150karao', 'fxdancekar1']) await admin.delete(`/dance/finds/songs/${id}`).catch(() => undefined);
    }
  });

  test('a karaoke video that stays black after play is said, with why, and plays when tried again (D-156) [F-M12-53]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 200 });
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    try {
      await admin.put('/dance/finds/songs/STUCKkaraok', {});
      await admin.post('/dance/finds/songs/STUCKkaraok/videos', { text: 'https://youtu.be/fxdancecov1' });
      await openAdmin(page, adminSession);
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      await match.getByTestId('match-view-check').click();
      await match.locator('[data-testid="match-song"][data-video-id="STUCKkaraok"]').click();
      const pair = match.getByTestId('match-pair');
      const trouble = match.getByTestId('match-song-trouble');
      await expect(pair.locator('[data-video-id="STUCKkaraok"]')).toHaveAttribute('data-state', '5');
      await expect(trouble).toHaveCount(0);
      await match.getByTestId('match-play').click();
      await expect(trouble).toHaveAttribute('data-trouble', 'blocked', { timeout: 10_000 });
      await expect(match.getByTestId('match-dance-trouble')).toHaveCount(0);
      for (const [name, width, height] of [['phone', 390, 844], ['pc', 1366, 768]] as const) {
        await page.setViewportSize({ width, height });
        await trouble.scrollIntoViewIfNeeded();
        await expect(match.getByTestId('match-song-trouble-retry')).toBeVisible();
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
        await page.screenshot({ path: `test-results/d155-${name}.png` });
      }
      await match.getByTestId('match-song-trouble-retry').click();
      await expect(pair).toHaveAttribute('data-playing', 'true');
      await expect(trouble).toHaveCount(0);
      expect(pageErrors).toEqual([]);
    } finally {
      await admin.delete('/dance/finds/songs/STUCKkaraok').catch(() => undefined);
    }
  });

  test('a finished dance is watched with its song in its own row, without anything to decide (D-171) [F-M12-66]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    for (const n of [1, 2]) {
      await admin.put(`/dance/learned/WATCHdance${n}`, { document: learnedDocument(`WATCHdance${n}`, { seconds: 8 }), title: `Dance ${n}` });
      await publishLearned(admin, `WATCHdance${n}`, `WATCHsongs${n}`);
    }
    await presetFakeYouTube(page, { defaultDuration: 200 });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance-songs').click();
    const row = (n: number) => page.getByTestId('songs-row').filter({ hasText: `WATCHsongs${n}` });
    await expect(row(1).getByTestId('songs-watch')).toHaveText('▶ 춤 확인');
    await row(1).getByTestId('songs-watch').click();
    const player = page.getByTestId('motion-player');
    await expect(player).toHaveAttribute('data-dance', 'WATCHdance1');
    await expect(player).toHaveAttribute('data-song', 'WATCHsongs1');
    // It starts by itself, the dance after the song.
    await expect(player).toHaveAttribute('data-playing', 'true');
    await expect(player.locator('[data-video-id="WATCHdance1"][data-state="1"]')).toHaveCount(1);
    for (const id of ['song', 'dance', 'motion', 'character']) await expect(player.getByTestId(`panel-${id}`)).toBeVisible();
    await expect(player.getByRole('group', { name: '문제 고르기' })).toHaveCount(0);
    await expect(player.getByTestId('motion-timeline')).toHaveCount(0);
    await expect(player.getByTestId('motion-play')).toHaveText('❚❚ 멈춤');
    for (const [name, width, height] of [['phone', 360, 740], ['laptop', 1366, 768], ['pc', 1440, 900]] as const) {
      await page.setViewportSize({ width, height });
      await player.scrollIntoViewIfNeeded();
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `test-results/d171-${name}.png` });
    }
    await player.getByTestId('motion-play').click();
    await expect(player).toHaveAttribute('data-playing', 'false');
    // Another song: only one plays.
    await row(2).getByTestId('songs-watch').click();
    await expect(player).toHaveCount(1);
    await expect(player).toHaveAttribute('data-dance', 'WATCHdance2');
    await row(2).getByTestId('songs-watch').click();
    await expect(player).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('finished songs are found, put into groups and told apart by what can get better; the same song from another channel is put together with it [F-M12-56][F-M12-57]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    for (const [i, id] of ['DONEdance01', 'DONEdance02', 'DONEdance03'].entries()) {
      const { quality, ...document } = learnedDocument(id, { seconds: 2 }) as { quality?: Record<string, unknown> };
      await admin.put(`/dance/learned/${id}`, { document: { ...document, ...(quality ? { quality: { ...quality, reader: i === 2 ? undefined : LEARNED_READER } } : {}) }, title: `Dance ${i + 1}` });
      await publishLearned(admin, id, `DONEsongs0${i + 1}`);
    }
    try {
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-songs').click();
      const songs = page.getByTestId('dance-songs');
      const row = songs.getByTestId('songs-row');
      await expect(row).toHaveCount(3);
      const better = await songs.locator('[data-testid="songs-row"]:not([data-upgrade="none"])').count();
      await expect(songs.getByTestId('songs-show-upgrade')).toHaveAttribute('data-count', String(better));
      await songs.getByTestId('songs-show-latest').click();
      await expect(row).toHaveCount(3 - better);

      await songs.getByTestId('songs-group-new').click();
      await expect(songs.getByTestId('songs-group-save')).toBeDisabled();
      await songs.getByTestId('songs-group-name').fill('아이돌');
      await songs.getByTestId('songs-tick').nth(0).check();
      await songs.getByTestId('songs-tick').nth(1).check();
      await songs.getByTestId('songs-group-save').click();
      await expect(row).toHaveCount(2);
      await expect(row.first()).toContainText('아이돌');
      // Renamed, with one song fewer.
      await songs.getByTestId('songs-group-change').click();
      await songs.getByTestId('songs-group-name').fill('빠른 춤');
      await songs.getByTestId('songs-tick').nth(1).uncheck();
      await songs.getByTestId('songs-group-save').click();
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('빠른 춤');
      await expect(songs.getByTestId('songs-tag').locator('option')).toHaveCount(3);
      for (const [name, width, height] of [['pc', 1440, 900], ['laptop', 1366, 768], ['phone', 360, 740]] as const) {
        await page.setViewportSize({ width, height });
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
        await page.screenshot({ path: `test-results/d158-${name}.png` });
      }
      await page.setViewportSize({ width: 1366, height: 768 });
      await songs.getByTestId('songs-group-change').click();
      await songs.getByTestId('songs-group-delete').click();
      await songs.getByRole('button', { name: '지우기 (노래는 남습니다)' }).click();
      await expect(songs.getByTestId('songs-tag').locator('option')).toHaveCount(2);

      // The server finds the same song by its title and singer (integration tests); here its notice is answered on both screens.
      const now = await admin.get<{ songs: Array<{ key: string }> }>('/dance/songs');
      const again = (id: string) => ({ songVideoId: id, title: 'Neon Comet - Starlit Steps', channelTitle: 'TJ', key: now.songs[0]!.key });
      let left = [again('AGAINsong01'), again('AGAINsong02')];
      await page.route('**/api/admin/dance/songs', (route) => route.fulfill({ json: { ...now, again: left } }));
      const sent: unknown[] = [];
      await page.route('**/api/admin/dance/songs/again/*', (route) => {
        const body = route.request().postDataJSON() as { same: boolean };
        sent.push([route.request().url().split('/').pop(), body.same]);
        left = left.slice(1);
        return route.fulfill({ json: { ...now, again: left, into: body.same ? 'DONEsongs01' : null } });
      });
      await page.reload();
      await expect(songs.getByTestId('again-song')).toHaveCount(2);
      await page.screenshot({ path: 'test-results/d158-again.png' });
      await songs.getByTestId('again-merge').first().click();
      await expect(songs.getByTestId('again-merged')).toContainText('합쳤습니다');
      await expect(songs.getByTestId('again-song')).toHaveCount(1);
      await page.getByTestId('admin-nav-dance-videos').click();
      await page.getByTestId('dance-match').getByTestId('again-apart').click();
      await expect(page.getByTestId('again-song')).toHaveCount(0);
      expect(sent).toEqual([['AGAINsong01', true], ['AGAINsong02', false]]);
      expect(pageErrors).toEqual([]);
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });

  test('a dance video that stays black after play in the motion review is said the same way, and plays when tried again (D-156) [F-M12-53]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await admin.put('/dance/learned/STUCKdance1', { document: learnedDocument('STUCKdance1', { seconds: 2 }), title: 'Stuck dance' });
    await publishLearned(admin, 'STUCKdance1', 'PLAYSsongs1');
    await presetFakeYouTube(page, { defaultDuration: 200 });
    const motion = await openMotion(page, adminSession);
    await openFinished(page);
    await expect(motion.getByTestId('motion-player')).toHaveAttribute('data-dance', 'STUCKdance1');
    await expect(motion.locator('[data-video-id="STUCKdance1"][data-state="5"]')).toHaveCount(1);
    await motion.getByTestId('motion-play').click();
    const trouble = motion.getByTestId('motion-trouble');
    await expect(trouble).toHaveAttribute('data-trouble', 'blocked', { timeout: 10_000 });
    for (const [name, width, height] of [['phone', 390, 844], ['pc', 1366, 768]] as const) {
      await page.setViewportSize({ width, height });
      await trouble.scrollIntoViewIfNeeded();
      await expect(motion.getByTestId('motion-trouble-retry')).toBeVisible();
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `test-results/d155-motion-${name}.png` });
    }
    await motion.getByTestId('motion-trouble-retry').click();
    await expect(motion.getByTestId('motion-player')).toHaveAttribute('data-playing', 'true');
    await expect(trouble).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('a song held for an O before goes from the look to visitors with one start and no other press; an off-beat dance is passed over (D-187) [F-M12-76]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(300_000);
    void danceAdmin;
    await admin.setSetting('dance.learn', {});
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await installFakes(page);
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    type Finds = { songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string; verdict: string; sound: string }> }> };
    const finds = async () => (await admin.get<Finds>('/dance/finds')).songs.find((song) => song.songVideoId === 'fxdancekar1')!.finds;
    try {
      await admin.post('/dance/work', { text: 'No Such Singer - No Such Song' });
      // The server still looks for videos of one song.
      await page.route('**/api/admin/dance/stuck', (route) => route.fulfill({ json: { songs: [], looking: 1 } }));
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      await expect(match.getByTestId('work-start')).toBeVisible();
      await expect(match.getByTestId('work-card-press')).toHaveCount(0);
      await expect(match).not.toContainText('O 누르기');
      await lookAt(page, 'no-press-board');
      await match.getByTestId('work-start').click();
      // Nothing to do now: it waits instead of ending, and takes up what comes without another press.
      await expect(match.getByTestId('match-running')).toContainText('찾으면 저절로 이어서', { timeout: 60_000 });
      await lookAt(page, 'waits-for-server');
      // D-201: the server hears that the laptop begins with the song, and has the same duty for it.
      const begun: Array<Promise<unknown>> = [];
      page.on('response', (response) => response.url().endsWith('/dance/duties/begun') && begun.push(response.json()));
      for (const id of ['fxdancecov1', 'fxdancemir1', 'fxdancepr01']) await admin.post(url, { text: `https://youtu.be/${id}` });
      await admin.post(url, { text: 'https://youtu.be/fxdancemv01', kind: 'mv' });
      // A solo dance out of time, for which "press O" was asked before, and one in time that nobody looked at yet.
      for (const find of await finds()) await admin.put(`${url}/${find.danceVideoId}`, find.danceVideoId === 'fxdancemir1' ? { verdict: '', solo: true, sound: 'drift', offsetSec: -1.3 } : find.danceVideoId === 'fxdancecov1' ? { verdict: 'use', solo: null, sound: 'sure' } : { verdict: 'drop', reasons: ['same'] });
      // Its music video is looked for once a month: an earlier test on this server may have pressed that
      // already. Then the server has nothing left to look for, and the page goes on hearing that it has.
      const looked = (await admin.get<{ songs: Array<{ songVideoId: string; mvLooked: boolean }> }>('/dance/finds')).songs.find((song) => song.songVideoId === 'fxdancekar1')!.mvLooked;
      if (!looked) await page.unroute('**/api/admin/dance/stuck');
      await admin.post('/dance/work', { text: 'https://youtu.be/fxdancecov1' });
      await expect(match.getByTestId('run-results')).toContainText('100점', { timeout: 200_000 });
      expect((await Promise.all(begun))[0]).toEqual({ begun: true });
      // D-199: the server looks for its music video next (not here: the test server does not search by itself), and the run waits for that.
      // The points are on screen a moment before the server has kept the dance.
      await expect.poll(async () => (await admin.get<{ looking: number }>('/dance/stuck')).looking, { timeout: 30_000 }).toBe(looked ? 0 : 1);
      await expect(match.getByTestId('match-running')).toContainText('찾으면 저절로 이어서', { timeout: 60_000 });
      await page.route('**/api/admin/dance/stuck', (route) => route.fulfill({ json: { songs: [], looking: 0 } }));
      // The run asks the server again once a minute.
      await expect(match.getByTestId('match-message')).toContainText('저절로 완료했습니다', { timeout: 120_000 });
      expect((await finds()).find((find) => find.danceVideoId === 'fxdancecov1')).toMatchObject({ verdict: 'use' });
      expect((await finds()).find((find) => find.danceVideoId === 'fxdancemir1')).toMatchObject({ verdict: '', sound: 'drift' });
      expect((await admin.get<{ work: { items: Array<{ songVideoId: string; done: boolean }> } }>('/dance/work')).work.items.find((item) => item.songVideoId === 'fxdancekar1')).toMatchObject({ done: true });
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      await admin.delete('/dance/learned/fxdancecov1').catch(() => undefined);
      for (const id of ['fxdancecov1', 'fxdancepr01', 'fxdancemir1', 'fxdancemv01']) await admin.put(`${url}/${id}`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('while another computer runs the factory, the power switch switches this one on too and leaves the other alone (D-223) [F-M12-105]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(120_000);
    void danceAdmin;
    await admin.setSetting('dance.learn', {});
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await installFakes(page);
    await page.addInitScript(() => {
      localStorage.setItem('gk.admin.lang', 'ko');
      const picture = navigator.mediaDevices.getDisplayMedia;
      navigator.mediaDevices.getDisplayMedia = async () => {
        const stream = await picture.call(navigator.mediaDevices);
        stream.addTrack(new AudioContext().createMediaStreamDestination().stream.getAudioTracks()[0]!);
        return stream;
      };
    });
    await page.route('**/api/admin/dance/stuck', (route) => route.fulfill({ json: { songs: [], looking: 1 } }));
    const other = () => admin.put<{ stop: boolean }>('/running', { id: 'homestretch', window: 'homelaptop', step: 'scan', name: 'Song at home' });
    const stops: string[] = [];
    page.on('request', (request) => {
      if (request.url().endsWith('/running/stop')) stops.push(request.postData() ?? '');
    });
    try {
      await other();
      await page.setViewportSize({ width: 1366, height: 768 });
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-map').click();
      const power = page.getByTestId('factory-power');
      await expect(power).toContainText('이 PC도 켜기', { timeout: 20_000 });
      await expect(power).toHaveAttribute('aria-pressed', 'false');
      await expect(page.getByTestId('old-window')).toContainText('이 창이 아니라');
      await page.screenshot({ path: 'test-results/d223-join-1366.png' });
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: 'test-results/d223-join-390.png' });
      await page.setViewportSize({ width: 1366, height: 768 });
      await power.click();
      const match = page.getByTestId('dance-match');
      await expect(match.getByTestId('match-running')).toBeVisible({ timeout: 30_000 });
      expect((await other()).stop).toBe(false);
      // Another window of this computer: it is this computer's switch.
      const beside = await page.context().newPage();
      await beside.goto('/admin/#/map');
      await expect(beside.getByTestId('factory-power')).toContainText('누르면 멈춤', { timeout: 20_000 });
      const asked = beside.waitForRequest((request) => request.url().endsWith('/running/stop'));
      await beside.getByTestId('factory-power').click();
      expect((JSON.parse((await asked).postData()!) as { window?: string }).window).toBeTruthy();
      await beside.close();
      await page.bringToFront();
      await expect(match.getByTestId('match-running')).toHaveCount(0, { timeout: 40_000 });
      expect((await other()).stop).toBe(false);
      expect(stops).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await admin.put('/running', { id: 'homestretch', window: 'homelaptop', step: null }).catch(() => undefined);
    }
  });

  test('the power switch of the live board starts everything; what is done is packed or goes to the review store; switched off elsewhere, it stops (D-193, D-196, D-197, D-198, D-199) [F-M12-84][F-M12-85][F-M12-86][F-M12-87][F-M12-88][F-M14-07]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(300_000);
    void danceAdmin;
    await admin.setSetting('dance.learn', {});
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await installFakes(page);
    await page.addInitScript(() => {
      localStorage.setItem('gk.admin.lang', 'ko');
      const picture = navigator.mediaDevices.getDisplayMedia;
      let asked = 0;
      navigator.mediaDevices.getDisplayMedia = async () => {
        const stream = await picture.call(navigator.mediaDevices);
        asked += 1;
        // The first time without the sound of the tab.
        if (asked > 1) stream.addTrack(new AudioContext().createMediaStreamDestination().stream.getAudioTracks()[0]!);
        return stream;
      };
    });
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    try {
      await admin.post(url, { text: 'https://youtu.be/fxdancecov1' });
      await admin.post(url, { text: 'https://youtu.be/fxdancemv01', kind: 'mv' });
      // The program lets through only what was looked at or sent on (D-231).
      await admin.put(`${url}/fxdancecov1`, { solo: true });
      await admin.put(`${url}/fxdancecov1`, { verdict: 'use', byProgram: true, sound: 'guess' });
      await admin.put(`${url}/fxdancemv01`, { verdict: '', sound: 'guess', offsetSec: 1 });
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-map').click();
      const power = page.getByTestId('factory-power');
      await expect(power).toHaveAttribute('aria-pressed', 'false');
      await power.click();
      await expect(page.getByTestId('factory-said')).toContainText('탭 오디오도 공유');
      await power.click();
      const match = page.getByTestId('dance-match');
      await expect(match.getByTestId('match-running')).toBeVisible();
      await page.waitForTimeout(1_500);
      await page.screenshot({ path: 'test-results/d196-start-1366.png' });
      // D-196: it stays on the factory's screen; the scanned video is as large as it was before, wholly on screen, under the factory in one row.
      await expect(match).toHaveAttribute('data-wide', 'true', { timeout: 120_000 });
      expect(new URL(page.url()).hash).toBe('#/map');
      await expect(match.getByTestId('strip-scan')).toHaveAttribute('data-state', 'running');
      await expect(match.getByTestId('work-item')).toHaveCount(0);
      const player = (await match.getByTestId('match-tool-player').boundingBox())!;
      expect(player.width).toBeGreaterThanOrEqual(1_090);
      expect(player.y + player.height).toBeLessThanOrEqual(768);
      await page.waitForTimeout(3_000);
      await page.screenshot({ path: 'test-results/d196-scan-1366.png' });
      // D-197: a machine pressed is seen beside the video: the player stays where it is and the scan goes on.
      const seconds = async () => Number(/(\d+):(\d+)/.exec((await match.getByTestId('motion-progress').textContent())!)![2]);
      const before = await seconds();
      await match.getByTestId('strip-mv').click();
      await expect(match.getByTestId('machine-panel')).toHaveAttribute('data-machine', 'mv');
      expect(await match.getByTestId('match-tool-player').boundingBox()).toEqual(player);
      await page.screenshot({ path: 'test-results/d197-beside-1366.png' });
      // From another window the scan is seen to go on.
      const other = await page.context().newPage();
      await other.setViewportSize({ width: 1366, height: 768 });
      await other.goto('/admin/#/map/scan');
      await expect(other.getByTestId('machine-panel')).toHaveAttribute('data-state', 'running', { timeout: 15_000 });
      await expect(other.getByTestId('machine-verdict')).toHaveAttribute('data-tone', 'success');
      await expect(other.getByTestId('machine-progress')).toBeVisible();
      await expect(other.getByTestId('machine-waiting')).toHaveAttribute('data-count', '0');
      await other.screenshot({ path: 'test-results/d197-other-window-1366.png', fullPage: true });
      await other.setViewportSize({ width: 390, height: 844 });
      expect(await horizontalOverflow(other)).toBeLessThanOrEqual(0);
      await other.screenshot({ path: 'test-results/d197-phone-390.png', fullPage: true });
      await other.close();
      await page.bringToFront();
      await match.getByTestId('strip-scan').click();
      await expect(match.getByTestId('machine-panel')).toHaveCount(0);
      expect(await seconds()).toBeGreaterThan(before);
      await match.getByTestId('strip-timing').click();
      await match.getByTestId('machine-back').click();
      expect(new URL(page.url()).hash).toBe('#/map');
      // Scanned and finished: the whole drawing between the songs, then the music video follows by itself.
      await expect(match.getByTestId('factory-review-store')).toHaveAttribute('data-count', '1', { timeout: 200_000 });
      // What is not whole is seen to go to the review store, and nothing is said to be scanned meanwhile.
      await expect(match.getByTestId('factory-packing')).toHaveAttribute('data-packed', 'fxdancekar1');
      await expect(match.getByTestId('match-running')).toContainText('창고로 보내는 중');
      await lookAt(page, 'power-parade');
      // D-199: the guessed start of its dance was heard once more before it was sent there.
      const { songs } = await admin.get<{ songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string; heardWhole?: boolean }> }> }>('/dance/finds');
      expect(songs.find((one) => one.songVideoId === 'fxdancekar1')!.finds.find((find) => find.danceVideoId === 'fxdancecov1')).toMatchObject({ heardWhole: true, sound: 'guess' });
      // Switched off on the board of another window.
      await page.route('**/api/admin/dance/stuck', (route) => route.fulfill({ json: { songs: [], looking: 1 } }));
      if (await match.getByTestId('match-running').isVisible()) await admin.post('/running/stop', {});
      await expect(match.getByTestId('match-running')).toHaveCount(0, { timeout: 40_000 });
      expect(new URL(page.url()).hash).toBe('#/map');
      await expect(page.getByTestId('factory-power')).toHaveAttribute('aria-pressed', 'false', { timeout: 20_000 });
      await expect(match.getByTestId('match-message')).not.toContainText('위의 버튼');
      // D-198: that it was started and why it ended is written down.
      const runs = await page.evaluate(async () => ((await (await fetch('/api/admin/audit?limit=50')).json()) as { entries: Array<{ action: string; after: { why?: string } | null }> }).entries.filter((entry) => entry.action.startsWith('factory.')));
      expect(runs[0]).toMatchObject({ action: 'factory.end', after: { why: expect.stringMatching(/^(elsewhere|finished)$/) as unknown } });
      expect(runs[1]).toMatchObject({ action: 'factory.start' });
      await expect(match.getByTestId('run-results')).toBeVisible();
      // The guessed start is weak; once the operator said that it fits, the set is whole.
      const song = page.getByTestId('store-review').locator('[data-song="fxdancekar1"]');
      await expect(song.locator('[data-part="mv"]')).toHaveAttribute('data-state', 'weak');
      await admin.put(`${url}/fxdancemv01`, { verdict: 'use' });
      await admin.post('/dance/learned/fxdancecov1/songs/fxdancekar1/review', { answer: 'ok' });
      await page.getByTestId('map-reload').click();
      await expect(page.getByTestId('store-products').locator('[data-song="fxdancekar1"]')).toBeVisible();
      await expect(page.getByTestId('factory-products')).toHaveAttribute('data-count', '1');
      await expect(page.getByTestId('factory-packing')).toHaveAttribute('data-packed', 'fxdancekar1');
      await lookAt(page, 'power-packed');
      // D-245: it is finished without its music video, too, which is said without an alarm.
      await admin.put(`${url}/fxdancemv01`, { verdict: 'drop' });
      await page.getByTestId('map-reload').click();
      const without = page.getByTestId('store-products').locator('[data-song="fxdancekar1"] [data-part="mv"]');
      await expect(without).toHaveAttribute('data-state', 'missing');
      await expect(without).toContainText('나중에 붙음');
      await expect(page.getByTestId('factory-products')).toHaveAttribute('data-count', '1');
      await lookAt(page, 'power-no-film');
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await lookAt(page, 'power-phone');
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      await admin.delete('/dance/learned/fxdancecov1').catch(() => undefined);
      for (const id of ['fxdancecov1', 'fxdancemv01']) await admin.put(`${url}/${id}`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('the window of the factory takes up a new version between two songs, keeps the shared tab, and goes on without a press (D-219) [F-M12-102]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(300_000);
    void danceAdmin;
    await admin.setSetting('dance.learn', {});
    await presetFakeYouTube(page, { defaultDuration: 40 });
    await installFakes(page);
    await page.addInitScript(() => {
      localStorage.setItem('gk.admin.lang', 'ko');
      const picture = navigator.mediaDevices.getDisplayMedia;
      navigator.mediaDevices.getDisplayMedia = async () => {
        const stream = await picture.call(navigator.mediaDevices);
        stream.addTrack(new AudioContext().createMediaStreamDestination().stream.getAudioTracks()[0]!);
        return stream;
      };
    });
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    // What the server would say after a deployment.
    let deployed = '';
    await page.route('**/api/admin/running', async (route) => {
      if (!deployed || route.request().method() !== 'PUT') return route.fallback();
      const answer = await route.fetch();
      await route.fulfill({ json: { ...((await answer.json()) as object), build: deployed } });
    });
    // The program in the frame is the one the server runs: from then on nothing is newer.
    page.on('request', (request) => {
      if (/\/admin\/\?window=\d+$/.test(request.url())) deployed = '';
    });
    let versionAnswers = false;
    await page.route('**/api/version', (route) => (versionAnswers ? route.fulfill({ json: { fingerprint: deployed } }) : route.fulfill({ status: 503, body: '' })));
    // The server looks for videos: the window waits for them.
    await page.route('**/api/admin/dance/stuck', (route) => route.fulfill({ json: { songs: [], looking: 1 } }));
    const shares = () => page.evaluate(() => (window as unknown as { __gkLearnStats: { shares: number } }).__gkLearnStats.shares);
    try {
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-map').click();
      await page.getByTestId('factory-power').click();
      await expect(page.getByTestId('dance-match').getByTestId('match-running')).toContainText('찾는 중', { timeout: 60_000 });
      const keeper = page.getByTestId('window-keeper');
      // The new server cannot be reached yet: the window stays as it is.
      deployed = 'nextbuild0000001';
      await page.waitForTimeout(25_000);
      await expect(keeper).toHaveCount(0);
      versionAnswers = true;
      await expect(keeper).toHaveAttribute('src', /window=1#\/map$/, { timeout: 60_000 });
      const inside = page.frameLocator('[data-testid="window-keeper"]');
      const match = inside.getByTestId('dance-match');
      await expect(match.getByTestId('match-running')).toBeVisible({ timeout: 30_000 });
      expect(await shares()).toBe(1);
      // A song comes in: it is read from the shared tab, in the frame.
      await admin.post(url, { text: 'https://youtu.be/fxdancecov1' });
      // The program lets through only what was looked at or sent on (D-231).
      await admin.put(`${url}/fxdancecov1`, { solo: true });
      await admin.put(`${url}/fxdancecov1`, { verdict: 'use', byProgram: true, sound: 'sure' });
      await expect(match.getByTestId('motion-progress')).toBeVisible({ timeout: 90_000 });
      // Another version while a song is scanned: not before its end.
      deployed = 'nextbuild0000002';
      await page.waitForTimeout(12_000);
      await expect(match.getByTestId('motion-progress')).toBeVisible();
      await expect(keeper).toHaveAttribute('src', /window=1#/);
      const player = (await match.getByTestId('match-tool-player').boundingBox())!;
      expect(player.y + player.height).toBeLessThanOrEqual(768);
      await page.screenshot({ path: 'test-results/d219-inside-1366.png' });
      await expect(keeper).toHaveAttribute('src', /window=2#\/map$/, { timeout: 150_000 });
      await expect(match.getByTestId('match-running')).toBeVisible({ timeout: 30_000 });
      // Nobody was asked to share again, and the song before the change is still told of.
      expect(await shares()).toBe(1);
      const { learned } = await admin.get<{ learned: Array<{ danceVideoId: string }> }>('/dance/learned');
      expect(learned.map((one) => one.danceVideoId)).toContain('fxdancecov1');
      await expect(match.getByTestId('run-results')).toContainText(/완료 1.*(8[5-9]|9\d|100)점/s);
      const runs = await page.evaluate(async () => ((await (await fetch('/api/admin/audit?limit=80')).json()) as { entries: Array<{ action: string; after: { why?: string } | null }> }).entries.filter((entry) => entry.action === 'factory.end'));
      expect(runs.slice(0, 2).map((entry) => entry.after?.why)).toEqual(['renewed', 'renewed']);
      // Switched off from another window, as before.
      await expect(async () => {
        if (await match.getByTestId('match-running').isVisible()) await admin.post('/running/stop', {});
        await expect(match.getByTestId('match-running')).toHaveCount(0, { timeout: 12_000 });
      }).toPass({ timeout: 50_000 });
      expect(await shares()).toBe(1);
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(inside.getByTestId('admin-title')).toBeVisible();
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: 'test-results/d219-inside-390.png' });
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      await admin.delete('/dance/learned/fxdancecov1').catch(() => undefined);
      await admin.put(`${url}/fxdancecov1`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('a finished dance is not taken from visitors by a press without asking (D-192) [F-M12-83]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1440, height: 900 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    try {
      await admin.post(url, { text: 'https://youtu.be/fxdancecov1' });
      await admin.put(`${url}/fxdancecov1`, { solo: true, offsetSec: 1.9, verdict: 'use' });
      await admin.put('/dance/learned/fxdancecov1', { document: learnedDocument('fxdancecov1', { seconds: 20 }), title: 'Starlit Steps cover', songVideoIds: ['fxdancekar1'] });
      await admin.put('/dance/learned/fxdancecov1/songs/fxdancekar1', { timingConfirmed: true });
      const shown = async () => (await admin.get<{ links: Record<string, Array<{ timingConfirmed: boolean }>> }>('/dance/learned-links')).links.fxdancecov1?.[0]?.timingConfirmed;
      expect(await shown()).toBe(true);
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      await match.getByTestId('match-view-check').click();
      await match.locator('[data-testid="match-video"][data-video-id="fxdancecov1"]').click();
      const asks = page.getByTestId('leave-visitors');
      await match.getByTestId('match-motion').click();
      await expect(asks).toContainText('손님 화면에서 빠집니다');
      for (const [width, height] of [[1440, 900], [360, 780]] as const) {
        await page.setViewportSize({ width, height });
        await expect(asks.getByTestId('leave-visitors-no')).toBeInViewport({ ratio: 1 });
        await page.screenshot({ path: `test-results/d192-ask-${width}.png` });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await asks.getByTestId('leave-visitors-no').click();
      await expect(asks).toHaveCount(0);
      expect(await shown()).toBe(true);
      // Left out with X: asked too.
      await match.getByTestId('match-drop').click();
      await match.getByTestId('match-reason-picture').click();
      await asks.getByTestId('leave-visitors-no').click();
      expect(await shown()).toBe(true);
      await match.getByTestId('match-motion').click();
      await asks.getByTestId('leave-visitors-yes').click();
      await expect(match.getByTestId('match-motion')).toHaveAttribute('aria-pressed', 'false');
      await expect.poll(shown).toBe(false);
      // Not with visitors any more: no question.
      await match.getByTestId('match-motion').click();
      await expect(match.getByTestId('match-motion')).toHaveAttribute('aria-pressed', 'true');
      await match.getByTestId('match-motion').click();
      await expect(match.getByTestId('match-motion')).toHaveAttribute('aria-pressed', 'false');
      expect(pageErrors).toEqual([]);
    } finally {
      await admin.delete('/dance/learned/fxdancecov1').catch(() => undefined);
      await admin.put(`${url}/fxdancecov1`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('one press scans a finished dance again that was scanned an earlier way, without picking it; visitors keep having it (D-214, D-222) [F-M12-98][F-M12-104]', async ({ page, admin, adminSession, danceAdmin, request, server, pageErrors }) => {
    test.setTimeout(180_000);
    void danceAdmin;
    await admin.setSetting('dance.learn', {});
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { fxdancecov1: 20 } });
    await installFakes(page);
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    const served = async () => (await (await request.get(`${server.url}/api/dance/learned?videoId=fxdancekar1`)).json()) as { sourceVideoId?: string; off?: number[][]; quality?: { reader?: number } };
    try {
      // Nothing else is to be done for the song.
      const others = ['fxdancemir1', 'fxdancepr01', 'fxdancemv01'];
      for (const id of others) await admin.post(url, { text: `https://youtu.be/${id}`, kind: id === 'fxdancemv01' ? 'mv' : 'dance' });
      for (const id of others) await admin.put(`${url}/${id}`, { verdict: 'drop', reasons: ['same'] });
      await admin.post(url, { text: 'https://youtu.be/fxdancecov1' });
      await admin.put(`${url}/fxdancecov1`, { solo: true, offsetSec: 1.9, verdict: 'use' });
      const { quality, ...document } = learnedDocument('fxdancecov1', { seconds: 18 }) as { quality?: Record<string, unknown> };
      const { reader: _reader, ...earlier } = quality ?? {};
      await admin.put('/dance/learned/fxdancecov1', { document: { ...document, ...(quality ? { quality: earlier } : {}) }, title: 'Starlit Steps cover' });
      await publishLearned(admin, 'fxdancecov1', 'fxdancekar1');
      expect((await served()).quality?.reader).not.toBe(LEARNED_READER);
      await page.route('**/api/admin/dance/stuck', (route) => route.fulfill({ json: { songs: [], looking: 0 } }));
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      await expect(match.getByTestId('work-through')).toHaveText('완성된 춤 다시 스캔 (1곡)');
      await lookAt(page, 'renew-start');
      // D-222: another computer is at the song: it is left alone here, until that one lets go of it.
      const elsewhere = (songVideoId: string) =>
        page.evaluate(
          async (body) => ((await (await fetch('/api/admin/dance/work/claim', { method: 'POST', headers: { 'content-type': 'application/json', 'x-gk-csrf': '1', 'x-gk-window': 'office' }, body })).json()) as { mine: boolean }).mine,
          JSON.stringify({ songVideoId }),
        );
      expect(await elsewhere('fxdancekar1')).toBe(true);
      await match.getByTestId('work-through').click();
      await expect(match.getByTestId('match-message')).toContainText('더 이어서 할 수 있는 곡이 없어', { timeout: 60_000 });
      expect((await served()).quality?.reader).not.toBe(LEARNED_READER);
      expect(await elsewhere('')).toBe(true);
      await match.getByTestId('work-through').click();
      const running = match.getByTestId('match-running');
      await expect(running).toContainText('더 나아진 방식으로 다시 스캔', { timeout: 60_000 });
      for (const [name, width, height] of [['pc', 1366, 768], ['phone', 360, 740]] as const) {
        await page.setViewportSize({ width, height });
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
        await page.screenshot({ path: `test-results/d214-renew-${name}.png` });
      }
      await page.setViewportSize({ width: 1366, height: 768 });
      // A finished dance is not passed over for another video by a press here.
      await expect(match.getByTestId('choice-next')).toHaveCount(0);
      expect((await served()).sourceVideoId).toBe('fxdancecov1');
      await expect.poll(async () => (await served()).quality?.reader, { timeout: 90_000 }).toBe(LEARNED_READER);
      // Where the moves are elsewhere than the limbs were seen is kept with them.
      expect((await served()).sourceVideoId).toBe('fxdancecov1');
      expect((await served()).off).toBeDefined();
      expect(pageErrors).toEqual([]);
    } finally {
      await admin.delete('/dance/learned/fxdancecov1').catch(() => undefined);
      for (const id of ['fxdancecov1', 'fxdancepr01', 'fxdancemir1', 'fxdancemv01']) await admin.put(`${url}/${id}`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('one press tests the karaoke videos too, takes up a dance song that comes in meanwhile, and another menu opens in a window of its own while it works (D-191) [F-M12-82][F-M12-108]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(300_000);
    void danceAdmin;
    await admin.setSetting('dance.learn', {});
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { fxdancecov1: 20 } });
    await installFakes(page);
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    try {
      // The browser of these tests says it is in the US.
      await admin.post('/review/channels', { channel: 'UCfxplayertest', country: 'US' });
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      await expect(match.getByTestId('match-all-in-one')).toContainText('할 댄스곡이 모두 끝나면');
      await lookAt(page, 'all-in-one');
      await match.getByTestId('work-karaoke').click();
      const running = match.getByTestId('match-running');
      await expect(running).toHaveAttribute('data-kind', 'play', { timeout: 60_000 });
      // D-194: it is said to be no dance scan, and no dance song is shown as open.
      await expect(running).toContainText('댄스 스캔 아님');
      await expect(match.getByTestId('match-play-test')).toBeVisible();
      await expect(match.getByTestId('match-song-query')).toBeHidden();
      await expect(match.getByTestId('match-tool-player')).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: 'test-results/d191-play-1366.png' });
      // D-225: this one is no karaoke video: refused, and the next one plays.
      const title = await match.getByTestId('karaoke-test').locator('p').textContent();
      const refusal = page.waitForRequest((request) => request.url().endsWith('/review/results') && (request.postData() ?? '').includes('NOT_KARAOKE'));
      await match.getByTestId('choice-not-karaoke').click();
      await refusal;
      await expect(match.getByTestId('karaoke-test').locator('p')).not.toHaveText(title!, { timeout: 30_000 });

      // Another menu in a window of its own: the work goes on.
      await page.getByTestId('admin-nav-overview').click();
      const [other] = await Promise.all([page.context().waitForEvent('page'), page.getByTestId('leave-window').click()]);
      await expect(other.getByTestId('admin-section-overview')).toBeVisible({ timeout: 30_000 });
      await other.close();
      await expect(page.getByTestId('leave-work')).toHaveCount(0);
      await expect(running).toBeVisible();

      // A dance song comes in while they play: it is finished without another press.
      // The others are out: this tab has no sound to time them by.
      const others = ['fxdancemir1', 'fxdancepr01', 'fxdancemv01'];
      for (const id of others) await admin.post(url, { text: `https://youtu.be/${id}`, kind: id === 'fxdancemv01' ? 'mv' : 'dance' });
      for (const id of others) await admin.put(`${url}/${id}`, { verdict: 'drop', reasons: ['same'] });
      await admin.post(url, { text: 'https://youtu.be/fxdancecov1' });
      await admin.put(`${url}/fxdancecov1`, { solo: true, offsetSec: 1.9, verdict: 'use' });
      await admin.post('/dance/work', { text: 'https://youtu.be/fxdancecov1' });
      await expect(running).toHaveAttribute('data-kind', 'scan', { timeout: 120_000 });
      // D-199: else the run waits for its music video, which the test server does not look for by itself.
      await page.route('**/api/admin/dance/stuck', (route) => route.fulfill({ json: { songs: [], looking: 0 } }));
      await expect(match.getByTestId('match-message')).toContainText('저절로 완료했습니다', { timeout: 120_000 });
      await expect(match.getByTestId('match-message')).toContainText(/노래방 영상 \d+개 검사/);
      await page.screenshot({ path: 'test-results/d191-done-1366.png' });
      const { countries } = await admin.get<{ countries: Array<{ country: string; verified: number }> }>('/review');
      expect(countries.find((entry) => entry.country === 'US')!.verified).toBeGreaterThan(0);
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      await admin.delete('/review/channels/UCfxplayertest').catch(() => undefined);
      await admin.delete('/dance/learned/fxdancecov1').catch(() => undefined);
      for (const id of ['fxdancecov1', 'fxdancepr01', 'fxdancemir1', 'fxdancemv01']) await admin.put(`${url}/${id}`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('a scan tells what ended, what runs and what follows; a stopped one says it was not stored; a finished one goes on with the other songs (D-188) [F-M12-77]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(240_000);
    void danceAdmin;
    await admin.setSetting('dance.learn', {});
    await presetFakeYouTube(page, { defaultDuration: 60, durations: { fxdancecov1: 20 } });
    await installFakes(page);
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1440, height: 900 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    try {
      await admin.post(url, { text: 'https://youtu.be/fxdancecov1' });
      await admin.put(`${url}/fxdancecov1`, { solo: true, offsetSec: 1.9, verdict: 'use' });
      // The server still looks for videos of another song: there is something to go on with.
      await page.route('**/api/admin/dance/stuck', (route) => route.fulfill({ json: { songs: [], looking: 1 } }));
      const motion = await openMotion(page, adminSession);
      // One button for all songs, by the name it has in the dance video review.
      await expect(motion.getByTestId('motion-work-start')).toContainText('작업 시작 (1곡)');
      await expect(motion.getByTestId('learn-auto-start')).toHaveCount(0);
      await lookAt(page, 'run-before');

      await motion.getByTestId('motion-scan').click();
      const run = motion.getByTestId('run-status');
      await expect(run.getByTestId('run-now')).toContainText('지금 1번째 / 전체 1곡');
      await expect(run.getByTestId('run-pass')).toHaveText('1번째 스캔');
      await expect(run.getByTestId('run-last')).toContainText('아직 없음');
      await expect(run.getByTestId('run-next')).toContainText('없음');
      await expect(motion.getByTestId('motion-progress')).toContainText('보이는 사람 1명', { timeout: 20_000 });
      await lookAt(page, 'run-scanning');
      // D-189: far enough to be worth going on with.
      await expect(motion.getByTestId('motion-progress')).toContainText(/0:(0[7-9]|1\d) \//, { timeout: 30_000 });
      await motion.getByTestId('motion-stop').click();
      await expect(motion.getByTestId('motion-message')).toContainText('멈춘 자리부터 이어집니다');
      await expect(motion.getByTestId('motion-work-start')).toHaveCount(1);
      await lookAt(page, 'run-stopped');
      const scans = async () => (await admin.get<{ scans: Array<{ danceVideoId: string; result: string; seconds: number; score: number | null }> }>('/dance/scans')).scans;
      await expect.poll(async () => (await scans())[0]).toMatchObject({ danceVideoId: 'fxdancecov1', result: 'stopped' });
      // D-189: seen on both screens, whatever was pressed since.
      await page.getByTestId('admin-nav-dance-songs').click();
      const stopped = page.getByTestId('scan-history').locator('[data-testid="scan-row"][data-video-id="fxdancecov1"]');
      await expect(stopped).toHaveAttribute('data-end', 'stopped');
      await expect(stopped).toContainText('그 자리부터 이어집니다');
      await lookAt(page, 'history-songs');
      await page.getByTestId('admin-nav-dance').click();

      // Read to its end from where it stopped: finished, and on by itself with the tab shared.
      await motion.getByTestId('motion-scan').click();
      await expect(motion.getByTestId('motion-progress')).toContainText(/0:(0[6-9]|1\d) \//, { timeout: 3_000 });
      const match = page.getByTestId('dance-match');
      await expect(match.getByTestId('match-running')).toContainText('찾으면 저절로 이어서', { timeout: 90_000 });
      expect((await admin.get<{ songs: Array<{ finds: Array<{ danceVideoId: string }> }> }>('/dance/finds')).songs.length).toBeGreaterThan(0);
      await lookAt(page, 'run-goes-on');
      await match.getByTestId('match-stop').click();
      const result = match.getByTestId('run-result').first();
      await expect(result).toHaveAttribute('data-end', 'done');
      await expect(result).toContainText('점');
      await lookAt(page, 'run-results');
      // Loaded anew it is all there still.
      await page.reload();
      const row = match.locator('[data-testid="scan-row"][data-video-id="fxdancecov1"]');
      await expect(row).toHaveAttribute('data-end', 'done');
      await expect(row).toContainText('점');
      await expect(match.getByTestId('work-card-done')).toHaveAttribute('data-count', '1');
      expect((await scans()).slice(0, 2).map((one) => one.result)).toEqual(['stored', 'stopped']);
      await lookAt(page, 'history');
      expect(pageErrors).toEqual([]);
    } finally {
      await admin.delete('/dance/learned/fxdancecov1').catch(() => undefined);
      await admin.put(`${url}/fxdancecov1`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('a song that scored too little gives way to the next one, and has its other video scanned after it (D-189) [F-M12-78]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(240_000);
    void danceAdmin;
    await admin.setSetting('dance.learn', {});
    await presetFakeYouTube(page, { defaultDuration: 6 });
    // Nobody is seen in any video: no scan is good enough.
    await installFakes(page, 0, true);
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1440, height: 900 });
    // The last one is taken up first.
    const songs = { fxlanternk1: ['fxdancepr01'], fxdancekar1: ['fxdancecov1', 'fxdancemir1'] };
    try {
      for (const [song, dances] of Object.entries(songs)) {
        await admin.put(`/dance/finds/songs/${song}`, {});
        await admin.post(`/dance/finds/songs/${song}/videos`, { text: dances.map((id) => `https://youtu.be/${id}`).join(' ') });
        for (const id of dances) await admin.put(`/dance/finds/songs/${song}/videos/${id}`, { solo: true, verdict: 'use', sound: 'sure' });
        const { work } = await admin.post<{ work: { items: Array<{ id: number; songVideoId: string }> } }>('/dance/work', { text: song, song: true });
        // Looked for now, so that nothing else turns up during the run.
        const { songs: listed } = await admin.post<{ songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string }> }> }>('/dance/work/step', { id: work.items.find((item) => item.songVideoId === song)!.id });
        for (const { danceVideoId } of listed.find((one) => one.songVideoId === song)!.finds) if (!dances.includes(danceVideoId)) await admin.put(`/dance/finds/songs/${song}/videos/${danceVideoId}`, { verdict: 'drop', reasons: ['same'] });
      }
      const before = (await admin.get<{ scans: Array<{ id: number }> }>('/dance/scans')).scans[0]?.id ?? 0;
      await page.route('**/api/admin/dance/stuck', (route) => route.fulfill({ json: { songs: [], looking: 1 } }));
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      await match.getByTestId('work-start').click();
      const scanned = async () => (await admin.get<{ scans: Array<{ id: number; songVideoId: string; result: string }> }>('/dance/scans')).scans.filter((one) => one.id > before && one.result !== 'running').map((one) => one.songVideoId).reverse();
      await expect.poll(scanned, { timeout: 180_000 }).toEqual(['fxdancekar1', 'fxlanternk1', 'fxdancekar1']);
      await expect(match.getByTestId('match-running')).toContainText('찾으면 저절로 이어서', { timeout: 60_000 });
      await match.getByTestId('match-stop').click();
      await expect(match.getByTestId('match-running')).toHaveCount(0);
      for (const id of [...songs.fxlanternk1, ...songs.fxdancekar1]) await expect(match.locator(`[data-testid="scan-row"][data-video-id="${id}"]`)).toHaveAttribute('data-end', 'failed');
      await expect(match.getByTestId('run-result').first()).toContainText('다른 곡을 먼저');
      await lookAt(page, 'history-poor');
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      for (const [song, dances] of Object.entries(songs)) {
        for (const id of dances) {
          await admin.put(`/dance/finds/songs/${song}/videos/${id}`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
          // A scan that failed would keep the video from its turn in the tests after this one.
          await admin.delete(`/dance/learn-attempts/${id}`).catch(() => undefined);
        }
        await admin.delete(`/dance/finds/songs/${song}`).catch(() => undefined);
      }
    }
  });

  test('while a video is chosen the screen tells what is checked and the verdict; the operator passes it over, takes it back, lets one pass, also while it is scanned (D-190) [F-M12-79]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(240_000);
    void danceAdmin;
    await admin.setSetting('dance.learn', {});
    await presetFakeYouTube(page, { defaultDuration: 60 });
    // One person in the cover, three in the others.
    await installFakes(page);
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1440, height: 900 });
    const song = 'fxdancekar1';
    const ids = ['fxdancecov1', 'fxdancemir1'];
    const set = async (change: Record<string, unknown>) => {
      for (const id of ids) await admin.put(`/dance/finds/songs/${song}/videos/${id}`, change);
    };
    try {
      await admin.put(`/dance/finds/songs/${song}`, {});
      await admin.post(`/dance/finds/songs/${song}/videos`, { text: ids.map((id) => `https://youtu.be/${id}`).join(' ') });
      const { work } = await admin.post<{ work: { items: Array<{ id: number; songVideoId: string }> } }>('/dance/work', { text: song, song: true });
      const { songs: listed } = await admin.post<{ songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string }> }> }>('/dance/work/step', { id: work.items.find((item) => item.songVideoId === song)!.id });
      for (const { danceVideoId } of listed.find((one) => one.songVideoId === song)!.finds) if (!ids.includes(danceVideoId)) await admin.put(`/dance/finds/songs/${song}/videos/${danceVideoId}`, { verdict: 'drop', reasons: ['same'] });
      await set({ solo: null, verdict: '', sound: '' });
      // As if nobody had looked at them, whatever the tests before did.
      let fresh = true;
      for (const path of ['finds', 'work/step'])
        await page.route(`**/api/admin/dance/${path}`, async (route) => {
          const response = await route.fetch();
          const answer = (await response.json()) as { songs?: Array<{ finds: Array<Record<string, unknown>> }> };
          if (fresh) for (const one of answer.songs ?? []) for (const entry of one.finds) if (ids.includes(String(entry.danceVideoId))) Object.assign(entry, { look: null, checks: null });
          await route.fulfill({ response, json: answer });
        });
      await page.route('**/api/admin/dance/stuck', (route) => route.fulfill({ json: { songs: [], looking: 0 } }));
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      const panel = match.getByTestId('choice-panel');
      const before = (id: string) => panel.locator(`[data-testid="choice-before"][data-video-id="${id}"]`);
      await match.getByTestId('work-start').click();

      // What is checked, with what was measured, and the verdict so far.
      await expect(panel).toHaveAttribute('data-video-id', 'fxdancecov1', { timeout: 60_000 });
      await expect(panel).toHaveAttribute('data-step', 'look');
      await expect(panel).toHaveAttribute('data-level', 'pass', { timeout: 20_000 });
      await expect(panel.getByTestId('choice-verdict')).toContainText('지금까지 합격');
      await expect(panel.getByTestId('checks-row')).toHaveCount(8);
      await expect(panel.locator('[data-check="people"]')).toContainText('1명 · 혼자 보인 장면 100%');
      await expect(panel.locator('[data-check="angle"]')).toContainText('뒷모습 0%');
      await expect(panel.getByTestId('choice-time')).toContainText('/ 1:00');
      await expect(panel.getByTestId('song-cover')).toContainText('추정');
      for (const id of ['match-tool-player', 'choice-next']) await expect(match.getByTestId(id)).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: 'test-results/d190-choice-1440.png' });

      // Another menu: asked first, as the work would stop.
      await page.getByTestId('admin-nav-overview').click();
      await expect(page.getByTestId('leave-work')).toContainText('작업이 멈춥니다');
      await page.screenshot({ path: 'test-results/d190-leave-1440.png' });
      await page.getByTestId('leave-stay').click();
      await expect(page.getByTestId('leave-work')).toHaveCount(0);
      await expect(panel).toHaveAttribute('data-video-id', 'fxdancecov1');

      // Not this one: the next video at once; and it can be taken back.
      await panel.getByTestId('choice-next').click();
      await expect(panel).toHaveAttribute('data-video-id', 'fxdancemir1');
      await expect(before('fxdancecov1')).toHaveAttribute('data-level', 'out');
      await before('fxdancecov1').getByTestId('choice-back').click();
      await expect(panel).toHaveAttribute('data-video-id', 'fxdancecov1', { timeout: 30_000 });
      await expect(before('fxdancemir1')).toHaveAttribute('data-level', 'fail');
      await expect(before('fxdancemir1')).toContainText('3명이 춤춤');
      await page.screenshot({ path: 'test-results/d190-before-1440.png' });
      // Let it pass: the look ends, and its sound is next (the shared tab has none here).
      await panel.getByTestId('choice-pass').click();
      await expect(match.getByTestId('match-message')).toContainText('탭 오디오도 공유', { timeout: 30_000 });
      const find = async (id: string) => (await admin.get<{ songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string; verdict: string; solo: boolean | null; look: string | null }> }> }>('/dance/finds')).songs.find((one) => one.songVideoId === song)!.finds.find((one) => one.danceVideoId === id)!;
      expect(await find('fxdancecov1')).toMatchObject({ solo: true, verdict: '' });

      // While it is scanned: passed over, and the other one is scanned.
      fresh = false;
      await set({ solo: true, said: true, verdict: 'use', sound: 'sure' });
      await page.reload();
      await match.getByTestId('work-start').click();
      await expect(match).toHaveAttribute('data-wide', 'true', { timeout: 60_000 });
      await expect(match.getByTestId('match-running')).toContainText('모션을 스캔하는 중');
      await expect(match.getByTestId('motion-progress')).toBeVisible({ timeout: 30_000 });
      await expect(match.getByTestId('choice-next')).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: 'test-results/d190-scan-1440.png' });
      const running = await match.getByTestId('match-running').textContent();
      await match.getByTestId('choice-next').click();
      await expect.poll(async () => (await admin.get<{ scans: Array<{ danceVideoId: string; reason: string; result: string }> }>('/dance/scans')).scans.slice(0, 2).map((one) => `${one.result} ${one.reason}`), { timeout: 30_000 }).toEqual(['running ', 'stopped passed']);
      await expect(match.getByTestId('match-running')).not.toHaveText(running!);
      await match.getByTestId('match-stop').click();
      await expect(match.getByTestId('match-running')).toHaveCount(0);
      const [, passed] = (await admin.get<{ scans: Array<{ danceVideoId: string }> }>('/dance/scans')).scans;
      expect(await find(passed!.danceVideoId)).toMatchObject({ verdict: 'drop' });
      await expect(match.locator(`[data-testid="scan-row"][data-video-id="${passed!.danceVideoId}"]`)).toHaveAttribute('data-end', 'passed');
      // Nothing works any more: no question.
      await page.getByTestId('admin-nav-overview').click();
      await expect(page.getByTestId('admin-section-overview')).toBeVisible();
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      await set({ verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete(`/dance/finds/songs/${song}`).catch(() => undefined);
    }
  });

  test('a scanned song is finished without a press, even with a guessed start; it is looked at later, turned down and scanned again, or its video changed (D-181) [F-M12-70][F-M12-71]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(300_000);
    void danceAdmin;
    await admin.setSetting('dance.learn', {});
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await installFakes(page);
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    type Finds = { songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string; verdict: string }> }> };
    const finds = async () => (await admin.get<Finds>('/dance/finds')).songs.find((song) => song.songVideoId === 'fxdancekar1')!.finds;
    const scans = async () => (await admin.get<{ learned: Array<{ danceVideoId: string; scans: number }> }>('/dance/learned')).learned.find((one) => one.danceVideoId === 'fxdancecov1')?.scans;
    try {
      await admin.post('/dance/work', { text: 'https://youtu.be/fxdancecov1' });
      await admin.post('/dance/work/step', {});
      for (const find of await finds()) await admin.put(`${url}/${find.danceVideoId}`, find.danceVideoId === 'fxdancecov1' ? { verdict: '', solo: true, sound: 'guess', offsetSec: -0.6 } : { verdict: 'drop', reasons: ['same'] });

      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      // It would wait for the search of the music video (D-199), if no test before this one had it looked for.
      await page.route('**/api/admin/dance/stuck', (route) => route.fulfill({ json: { songs: [], looking: 0 } }));
      await match.getByTestId('work-start').click();
      await expect(match.getByTestId('match-running')).toHaveAttribute('data-kind', 'scan', { timeout: 60_000 });
      await expect(match.getByTestId('match-message')).toContainText('저절로 완료했습니다', { timeout: 150_000 });
      await lookAt(page, 'auto-finished');

      // Looked at when there is time.
      await page.getByTestId('admin-nav-dance-songs').click();
      const songs = page.getByTestId('dance-songs');
      await expect(songs.getByTestId('songs-show-review')).toHaveAttribute('data-count', '1');
      await songs.getByTestId('songs-show-review').click();
      await expect(songs.getByTestId('songs-row')).toContainText('검수 전');
      await songs.getByTestId('songs-watch').click();
      await songs.getByTestId('songs-ok').scrollIntoViewIfNeeded();
      await lookAt(page, 'auto-review');

      // Turned down: off visitors' list, and not back before it is scanned again.
      await songs.getByTestId('songs-rescan').click();
      await expect(songs.getByTestId('songs-told')).toContainText('모션 스캔 차례로');
      await expect(songs.getByTestId('songs-none')).toBeVisible();
      await lookAt(page, 'auto-rejected');
      await page.reload();
      await expect(songs.getByTestId('songs-none')).toBeVisible();
      await page.getByTestId('admin-nav-dance-videos').click();
      await match.getByTestId('work-start').click();
      await expect(match.getByTestId('match-message')).toContainText('저절로 완료했습니다', { timeout: 180_000 });
      expect(await scans()).toBe(2);

      // Right this time; turned down after all for its video.
      await page.getByTestId('admin-nav-dance-songs').click();
      await songs.getByTestId('songs-watch').click();
      await songs.getByTestId('songs-ok').click();
      await expect(songs.getByTestId('songs-show-review')).toHaveAttribute('data-count', '0');
      await songs.getByTestId('songs-watch').click();
      await expect(songs.getByTestId('songs-ok')).toHaveCount(0);
      await songs.getByTestId('songs-other-video').click();
      await expect(songs.getByTestId('songs-told')).toContainText('안무영상검수로');
      expect((await finds()).find((find) => find.danceVideoId === 'fxdancecov1')).toMatchObject({ verdict: 'drop' });
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      await admin.delete('/dance/learned/fxdancecov1').catch(() => undefined);
      for (const id of ['fxdancecov1', 'fxdancepr01', 'fxdancemir1', 'fxdancemv01']) await admin.put(`${url}/${id}`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('songs nothing was found for are on one list: searched on YouTube, given a link, or taken off as no dance song (D-183) [F-M12-73]', async ({ page, adminSession, pageErrors }) => {
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    // The server's side of it is tested in tests/integration/dance.test.ts.
    const kar = { songVideoId: 'stuckkarao1', title: 'So Bright', artist: 'Nova Seven', need: 'karaoke', apart: 0 };
    const dance = { songVideoId: 'stuckdance1', title: '아주 긴 제목의 노래가 한 줄을 넘어가면 어떻게 보이는지 (Very Long Title Ver.)', artist: '별빛소녀', need: 'dance', apart: 3 };
    const solo = { songVideoId: 'stucksolo01', title: 'Slow Rain', artist: 'Ballad Man', need: 'solo', apart: 1 };
    let songs = [kar, dance, solo];
    const sent: string[] = [];
    await page.route('**/api/admin/dance/stuck**', async (route) => {
      const { pathname } = new URL(route.request().url());
      const body = route.request().postDataJSON() as { text?: string; on?: boolean } | null;
      const id = pathname.split('/').at(-2)!;
      if (body) sent.push(`${id} ${body.text ?? body.on}`);
      let result: string | undefined;
      if (body?.text !== undefined) result = body.text.includes('short') ? 'unfit' : 'taken';
      if (result === 'taken' || body?.on === false) songs = songs.filter((song) => song.songVideoId !== id);
      if (body?.on === true) songs = [...songs, solo];
      await route.fulfill({ json: { ...(result ? { result } : {}), songs, looking: 14 } });
    });
    await openAdmin(page, adminSession);
    await page.goto('/admin/#/dance-videos/find');
    await page.reload();
    const match = page.getByTestId('dance-match');
    await expect(match.getByTestId('match-view-find')).toHaveText('찾아 줄 곡 3');
    const row = (id: string) => match.locator(`[data-testid="stuck-song"][data-song="${id}"]`);
    await expect(row('stuckkarao1')).toContainText('노래방 영상 필요');
    await expect(match.getByTestId('stuck')).toContainText('14곡');
    const href = new URL((await row('stuckkarao1').getByTestId('stuck-search').getAttribute('href'))!);
    expect([href.hostname, href.searchParams.get('search_query')]).toEqual(['www.youtube.com', 'Nova Seven So Bright 노래방 MR']);
    await expect(row('stuckdance1').getByTestId('stuck-give')).toBeDisabled();
    await row('stuckdance1').getByTestId('stuck-link').fill('https://youtube.com/shorts/short');
    await row('stuckdance1').getByTestId('stuck-give').click();
    await expect(row('stuckdance1').getByTestId('stuck-said')).toContainText('길이와 맞지 않거나');
    await lookAt(page, 'stuck-list');
    await row('stuckdance1').getByTestId('stuck-link').fill('https://youtu.be/fxdancecov1');
    await row('stuckdance1').getByTestId('stuck-give').click();
    await expect(match.getByTestId('stuck-said')).toContainText('작업 시작');
    await expect(match.getByTestId('match-view-find')).toHaveText('찾아 줄 곡 2');
    await row('stucksolo01').getByTestId('stuck-not-dance').click();
    await expect(row('stucksolo01')).toHaveCount(0);
    await expect(match.getByTestId('stuck-said')).toContainText('노래방에서는 그대로');
    await lookAt(page, 'stuck-off');
    await match.getByTestId('stuck-back').click();
    await expect(row('stucksolo01')).toBeVisible();
    expect(sent).toEqual(['stuckdance1 https://youtube.com/shorts/short', 'stuckdance1 https://youtu.be/fxdancecov1', 'stucksolo01 false', 'stucksolo01 true']);
    expect(pageErrors).toEqual([]);
  });

  test('a karaoke video nothing vouches for: the reason is said, a link of the same kind is taken only when pressed once more, and the operator may keep it (D-231) [F-M12-111]', async ({ page, adminSession, pageErrors }) => {
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    // The server's side of it is tested in tests/integration/video-gate.test.ts.
    const love = { songVideoId: 'doubtedkar1', title: 'Blue Hill', artist: 'Garam', need: 'karaoke', otherVersion: false, doubted: true, apart: 0 };
    let songs = [love, { ...love, songVideoId: 'doubtedkar2', title: 'Slow Rain' }];
    const sent: string[] = [];
    await page.route('**/api/admin/dance/stuck**', async (route) => {
      const [, id, way] = /stuck\/([^/]+)\/(\w+)$/.exec(new URL(route.request().url()).pathname) ?? [];
      const body = (way === 'link' ? route.request().postDataJSON() : null) as { text: string; sure?: boolean } | null;
      if (id) sent.push([id, way, body?.sure ?? ''].join(' '));
      const result = body ? (body.sure ? 'taken' : 'unsure') : undefined;
      if (way === 'keep' || result === 'taken') songs = songs.filter((song) => song.songVideoId !== id);
      await route.fulfill({ json: { ...(result ? { result, songVideoId: id } : {}), songs, looking: 0 } });
    });
    await openAdmin(page, adminSession);
    await page.goto('/admin/#/dance-videos/find');
    await page.reload();
    const match = page.getByTestId('dance-match');
    const row = (id: string) => match.locator(`[data-testid="stuck-song"][data-song="${id}"]`);
    await expect(row('doubtedkar1')).toContainText('노래방 영상인지 확인 필요');
    await expect(row('doubtedkar1').getByTestId('stuck-watch')).toHaveAttribute('href', 'https://www.youtube.com/watch?v=doubtedkar1');
    await row('doubtedkar1').getByTestId('stuck-link').fill('https://youtu.be/fanmade0002');
    await row('doubtedkar1').getByTestId('stuck-give').click();
    await expect(row('doubtedkar1').getByTestId('stuck-said')).toContainText('노래방 회사 채널의 영상이 아니라');
    await lookAt(page, 'doubted');
    await row('doubtedkar1').getByTestId('stuck-sure').click();
    await expect(row('doubtedkar1')).toHaveCount(0);
    await row('doubtedkar2').getByTestId('stuck-keep').click();
    await expect(row('doubtedkar2')).toHaveCount(0);
    await expect(match.getByTestId('stuck-said')).toContainText('그대로 씁니다');
    expect(sent).toEqual(['doubtedkar1 link ', 'doubtedkar1 link true', 'doubtedkar2 keep ']);
    expect(pageErrors).toEqual([]);
  });

  test('in the review of a song: why its karaoke video is not used, a link that is sent twice, and keeping it (D-231) [F-M12-111]', async ({ page, adminSession, pageErrors }) => {
    await presetFakeYouTube(page, { defaultDuration: 200 });
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    const song = (state: 'pass' | 'unseen') => ({ songVideoId: 'doubtedkar1', title: 'Blue Hill - Garam', durationSec: 200, mvLooked: true, playable: state === 'pass', karaoke: { state, why: state === 'pass' ? 'said_yes' : 'unknown_channel' }, ordinary: true, finds: [] });
    let state: 'pass' | 'unseen' = 'unseen';
    const swaps: unknown[] = [];
    await page.route('**/api/admin/dance/finds**', async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname.endsWith('/swap')) swaps.push(route.request().postDataJSON());
      if (pathname.endsWith('/karaoke-ok')) state = 'pass';
      await route.fulfill({ json: { ...(pathname.endsWith('/swap') ? { swapped: null, unsure: true } : {}), songs: [song(state)] } });
    });
    await openAdmin(page, adminSession);
    await page.goto('/admin/#/dance-videos/check/doubtedkar1/dance');
    await page.reload();
    const match = page.getByTestId('dance-match');
    await expect(match.getByTestId('match-silent')).toContainText('노래방 회사 채널의 영상이 아니어서');
    await lookAt(page, 'gate-silent');
    await match.getByTestId('match-swap-link').fill('https://youtu.be/fanmade0002');
    await match.getByTestId('match-swap-link-save').click();
    await expect(match.getByTestId('match-message')).toContainText('한 번 더 눌러 주세요');
    await match.getByTestId('match-swap-link').fill('https://youtu.be/fanmade0002');
    await match.getByTestId('match-swap-link-save').click();
    await expect.poll(() => swaps).toEqual([{ link: 'https://youtu.be/fanmade0002' }, { link: 'https://youtu.be/fanmade0002', sure: true }]);
    await match.getByTestId('match-karaoke-ok').click();
    await expect(match.getByTestId('match-silent')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('the list of songs to find has no start button of another song; a phone, which cannot share its screen, is told where to scan (D-184) [F-M12-74]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.route('**/api/admin/dance/stuck', (route) => route.fulfill({ json: { songs: [{ songVideoId: 'stuckkarao1', title: 'So Bright', artist: 'Nova Seven', need: 'karaoke', apart: 0 }], looking: 0 } }));
    try {
      await admin.post('/dance/work', { text: 'No Such Singer - No Such Song' });
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      await expect(match.getByTestId('work-start')).toContainText('No Such Song');
      await expect(match.getByTestId('match-no-scan')).toHaveCount(0);
      await match.getByTestId('match-view-find').click();
      await expect(match.getByTestId('stuck-song')).toBeVisible();
      await expect(match.getByTestId('work-start')).toHaveCount(0);
      await expect(match.getByTestId('match-message')).toHaveCount(0);
      await lookAt(page, 'find-only');
      // Chrome on Android has the call to share, and turns it down each time.
      await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36' }));
      await page.reload();
      await match.getByTestId('match-view-work').click();
      await expect(match.getByTestId('match-no-scan')).toContainText('노트북이나 PC에서');
      await expect(match.getByText('No Such Song').first()).toBeVisible();
      for (const id of ['work-start', 'work-through', 'work-this']) await expect(match.getByTestId(id)).toHaveCount(0);
      await lookAt(page, 'phone-work');
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
    }
  });

  test('a dance whose start is only guessed is scanned without an O first; heard with its song at the end, one press confirms both (D-167) [F-M12-62]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(240_000);
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await installFakes(page);
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    type Finds = { songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string; verdict: string; offsetSec: number }> }> };
    const finds = async () => (await admin.get<Finds>('/dance/finds')).songs.find((song) => song.songVideoId === 'fxdancekar1')!.finds;
    try {
      await admin.post('/dance/work', { text: 'https://youtu.be/fxdancecov1' });
      await admin.post('/dance/work/step', {});
      for (const find of await finds()) await admin.put(`${url}/${find.danceVideoId}`, find.danceVideoId === 'fxdancecov1' ? { verdict: '', solo: true, sound: 'guess', offsetSec: -0.6 } : { verdict: 'drop', reasons: ['same'] });
      // Waiting like any other: the board asks for no O (D-187).
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      await lookAt(page, 'guess-board');
      await match.getByTestId('work-start').click();
      await expect(match.getByTestId('match-running')).toHaveAttribute('data-kind', 'scan', { timeout: 60_000 });

      const motion = page.getByTestId('dance-motion');
      await expect(motion.getByTestId('motion-message')).toContainText('한 번만 확인', { timeout: 150_000 });
      await expect(motion.getByTestId('motion-next')).toHaveAttribute('data-next', 'finish');
      await expect(motion.getByTestId('motion-next-title')).toContainText('박자가 맞으면');
      await expect(motion.getByTestId('motion-ok')).toHaveText('완료하기');
      // Not for visitors before the press.
      expect((await finds()).find((find) => find.danceVideoId === 'fxdancecov1')).toMatchObject({ verdict: '', offsetSec: -0.6 });
      const muted = () => page.evaluate(() => (window as unknown as { __gkFakeYT?: { secondary?: { videoId: string; muted?: boolean; destroyed?: boolean }[] } }).__gkFakeYT?.secondary?.filter((one) => !one.destroyed && one.videoId === 'fxdancecov1').map((one) => one.muted));
      await motion.getByTestId('motion-play').click();
      await expect(motion.getByTestId('motion-player')).toHaveAttribute('data-playing', 'true');
      await expect.poll(muted).toEqual([false]);
      await motion.getByTestId('motion-both').click();
      await expect.poll(muted).toEqual([true]);
      await motion.getByTestId('motion-both').click();
      await motion.getByTestId('motion-play').click();
      await lookAt(page, 'guess-finish');
      await motion.getByTestId('motion-ok').click();
      await expect(motion.getByTestId('motion-message')).toContainText('완료했습니다');
      expect((await finds()).find((find) => find.danceVideoId === 'fxdancecov1')).toMatchObject({ verdict: 'use', offsetSec: -0.6 });
      expect((await admin.get<{ work: { items: Array<{ done: boolean }> } }>('/dance/work')).work.items[0]).toMatchObject({ done: true });
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      await admin.delete('/dance/learned/fxdancecov1').catch(() => undefined);
      for (const id of ['fxdancecov1', 'fxdancepr01', 'fxdancemir1', 'fxdancemv01']) await admin.put(`${url}/${id}`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('passed over, the work stays on the song: said at once, looked for again, a link asked for; the same for its karaoke video (D-225) [F-M12-107][F-M12-108]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(240_000);
    void danceAdmin;
    await admin.setSetting('dance.learn', {});
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await installFakes(page);
    // A tab with sound: a tone, so that the videos are listened to.
    await page.addInitScript(() => {
      localStorage.setItem('gk.admin.lang', 'ko');
      const share = navigator.mediaDevices.getDisplayMedia;
      navigator.mediaDevices.getDisplayMedia = async (options) => {
        const stream = await share.call(navigator.mediaDevices, options);
        const context = new AudioContext();
        const tone = context.createOscillator();
        const out = context.createMediaStreamDestination();
        tone.connect(out);
        tone.start();
        stream.addTrack(out.stream.getAudioTracks()[0]!);
        return stream;
      };
    });
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    type Finds = { songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string; verdict: string; look: string | null }> }> };
    const finds = async () => (await admin.get<Finds>('/dance/finds')).songs.find((song) => song.songVideoId === 'fxdancekar1')!.finds;
    const shots = async (name: string) => {
      for (const [size, width, height] of [['1366', 1366, 768], ['360', 360, 800]] as const) {
        await page.setViewportSize({ width, height });
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
        if (width < 1000) await page.getByTestId('choice-doing').or(page.getByTestId('choice-offer')).scrollIntoViewIfNeeded();
        await page.screenshot({ path: `test-results/d225-${name}-${size}.png` });
      }
      await page.setViewportSize({ width: 1366, height: 768 });
    };
    try {
      await admin.post('/dance/work', { text: 'https://youtu.be/fxdancepr01' });
      await admin.post('/dance/work/step', {});
      for (const find of await finds()) await admin.put(`${url}/${find.danceVideoId}`, find.danceVideoId === 'fxdancepr01' ? { verdict: '', solo: null, sound: '' } : { verdict: 'drop', reasons: ['same'] });
      // Counted the earlier way, dolls and posters too, whatever the tests before did: it is looked at again (D-240).
      const counted = { pictures: 20, one: 0, many: 1, none: 0, dancers: 2, body: 1, height: 0.5, light: 120, contrast: 50, front: 1, diagonal: 0, side: 0, back: 0, covered: 0, sharp: 6, pixelsW: 1280, pixelsH: 720, cutsPerMin: 0, seconds: 12 };
      await admin.put(`${url}/fxdancepr01`, { look: 'not_solo', checks: counted });
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      let asked = 0;
      await page.route('**/dance/finds/songs/fxdancekar1/more', async (route) => {
        asked += 1;
        await held;
        await route.fulfill({ json: { state: 'none', songs: [] } });
      });
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      const panel = match.getByTestId('choice-panel');
      await match.getByTestId('work-start').click();
      await expect(panel).toHaveAttribute('data-video-id', 'fxdancepr01', { timeout: 60_000 });

      // Three people, as a number.
      await expect(panel.locator('[data-check="people"]')).toContainText('3명', { timeout: 30_000 });
      await shots('look');
      // D-240: not timed by itself; the operator lets it pass, and then its karaoke video is heard with it.
      await expect(match.getByTestId('match-running')).toContainText('서버가 1곡의 영상을 찾는 중', { timeout: 60_000 });
      await match.getByTestId('match-stop').click();
      await expect(match.getByTestId('match-running')).toHaveCount(0);
      await admin.put(`${url}/fxdancepr01`, { solo: true, said: true });
      await page.reload();
      await match.getByTestId('work-through').click();
      await expect(panel).toHaveAttribute('data-step', 'time', { timeout: 60_000 });
      await expect(panel.getByTestId('choice-not-karaoke')).toBeVisible();
      await shots('time');

      // Its karaoke video is none: another one, and the same song goes on.
      let changed = 0;
      await page.route('**/dance/finds/songs/fxdancekar1/not-karaoke', async (route) => {
        changed += 1;
        await new Promise((next) => setTimeout(next, 1500));
        await route.fulfill({ json: { swapped: 'fxdancekar1', busy: false, songs: [] } });
      });
      await panel.getByTestId('choice-not-karaoke').click();
      await expect(panel.getByTestId('choice-doing')).toContainText('같은 곡의 다른 노래방 영상을 찾는 중');
      await expect(panel).toHaveAttribute('data-step', 'time', { timeout: 60_000 });
      expect(changed).toBe(1);

      // The dance is passed over: said at once, not another song.
      await panel.getByTestId('choice-next').click();
      await expect(panel.getByTestId('choice-doing')).toContainText('넘겼습니다. 같은 곡의 다음 영상을 찾는 중', { timeout: 1500 });
      await expect(panel.getByTestId('choice-next')).toHaveCount(0);
      await expect.poll(() => asked).toBe(1);
      await shots('next');
      release();
      const offer = panel.getByTestId('choice-offer');
      await expect(offer).toHaveAttribute('data-state', 'none');
      await shots('offer');
      // A link of the operator: the song goes on with it.
      await offer.getByTestId('choice-offer-link').fill('https://youtu.be/fxdancecov1');
      await offer.getByTestId('choice-offer-give').click();
      await expect(match.locator('[data-video-id="fxdancecov1"][data-testid="choice-panel"]')).toBeVisible({ timeout: 30_000 });
      expect((await finds()).find((find) => find.danceVideoId === 'fxdancepr01')).toMatchObject({ verdict: 'drop' });
      // Passed over too, and nothing given: the song waits.
      await panel.getByTestId('choice-next').click();
      await panel.getByTestId('choice-offer-skip').click({ timeout: 30_000 });
      await expect(panel).toHaveCount(0, { timeout: 30_000 });
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      for (const id of ['fxdancecov1', 'fxdancepr01', 'fxdancemir1', 'fxdancemv01']) await admin.put(`${url}/${id}`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('nobody dances alone in any video: a video of several is not scanned by itself; sent on by the operator, one dancer of it is followed (D-218, D-240) [F-M12-101]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(240_000);
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await installFakes(page);
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    type Finds = { songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string; look: string | null }> }> };
    const finds = async () => (await admin.get<Finds>('/dance/finds')).songs.find((song) => song.songVideoId === 'fxdancekar1')!.finds;
    type Learned = { learned: Array<{ danceVideoId: string; quality?: { crowd?: number; picked?: number; switchesPerMin: number } }> };
    try {
      await admin.post('/dance/work', { text: 'https://youtu.be/fxdancepr01' });
      await admin.post('/dance/work/step', {});
      for (const find of await finds()) await admin.put(`${url}/${find.danceVideoId}`, find.danceVideoId === 'fxdancepr01' ? { verdict: '', sound: 'guess', offsetSec: -0.6 } : { verdict: 'drop', reasons: ['same'] });
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      await match.getByTestId('work-start').click();
      await expect.poll(async () => (await finds()).find((find) => find.danceVideoId === 'fxdancepr01')!.look, { timeout: 90_000 }).toBe('not_solo');
      const read = async () => (await admin.get<Learned>('/dance/learned')).learned.find((one) => one.danceVideoId === 'fxdancepr01');
      // The song goes on to look for one of a single person.
      await expect(match.getByTestId('match-running')).toContainText('서버가 1곡의 영상을 찾는 중', { timeout: 30_000 });
      expect(await read()).toBeUndefined();
      await lookAt(page, 'several-not-scanned');
      await match.getByTestId('match-stop').click();
      await expect(match.getByTestId('match-running')).toHaveCount(0);
      // The operator may still send it: one of them is followed.
      await admin.put(`${url}/fxdancepr01`, { solo: true, said: true });
      await page.reload();
      await match.getByTestId('work-through').click();
      await expect.poll(async () => (await read())?.quality?.crowd, { timeout: 150_000 }).toBe(3);
      expect((await read())!.quality).toMatchObject({ picked: 1, switchesPerMin: 0 });
      await lookAt(page, 'crowd-scanned');
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      await admin.delete('/dance/learned/fxdancepr01').catch(() => undefined);
      for (const id of ['fxdancecov1', 'fxdancepr01', 'fxdancemir1', 'fxdancemv01']) await admin.put(`${url}/${id}`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('songs are worked on one at a time: a pasted link first, one that gets stuck goes on hold and the next follows, scanned and opened to be checked (D-144, D-165) [F-M12-47][F-M12-61]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(300_000);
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
      // A test before this one on the same server may have had the quick look already: it is not made twice.
      const step = page.waitForResponse((response) => response.url().endsWith('/dance/work/step'));
      await match.getByTestId('work-start').click();
      const { songs } = (await (await step).json()) as { songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string; look: string | null }> }> };
      const looked = songs.find((song) => song.songVideoId === 'fxdancekar1')!.finds.some((find) => find.danceVideoId === 'fxdancecov1' && find.look !== null);
      if (!looked) await expect(match.getByTestId('match-running')).toHaveAttribute('data-kind', 'look', { timeout: 30_000 });
      else await expect(match.getByTestId('match-message')).toBeVisible({ timeout: 60_000 });
      await expect(match.getByTestId('match-running')).toBeHidden({ timeout: 120_000 });
      await expect(match.getByTestId('match-message')).toContainText('탭 오디오도 공유');
      await match.getByTestId('match-view-work').click();
      await expect(match.getByTestId('work-now')).toHaveAttribute('data-status', 'doing');
      for (const step of ['karaoke']) await expect(match.getByTestId(`work-step-${step}`)).toHaveAttribute('data-done', 'true');

      // Timed by the operator instead: nothing is left to do for it, and it goes on to the motion review.
      const finds = await admin.get<{ songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string }> }> }>('/dance/finds');
      for (const find of finds.songs.find((song) => song.songVideoId === 'fxdancekar1')!.finds) await admin.put(`/dance/finds/songs/fxdancekar1/videos/${find.danceVideoId}`, find.danceVideoId === 'fxdancecov1' ? { verdict: 'use', solo: true } : { verdict: 'drop', reasons: ['same'] });
      await page.reload();
      // D-165: the song named on the button is taken up; this one gets stuck, so the next that waits follows by itself.
      await match.getByTestId('work-card-waiting').click();
      const stuck = match.getByTestId('work-list-waiting').getByTestId('work-item').filter({ hasText: 'No Such Song' });
      await stuck.getByTestId('work-this').click();
      await expect(match.getByTestId('match-running')).toHaveAttribute('data-kind', 'scan', { timeout: 60_000 });
      await expect(match).toHaveAttribute('data-wide', 'true');
      await expect(match.getByTestId('match-running')).toContainText('모션을 스캔하는 중');
      await expect(match.getByTestId('work-step-scan')).toHaveAttribute('aria-current', 'step');
      await expect(match.getByTestId('motion-progress')).not.toHaveAttribute('data-frames', '0', { timeout: 30_000 });
      await expect(match.getByTestId('match-tool-player')).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: 'test-results/d165-scan.png' });

      // Scanned: the dance to be looked at opens by itself, with what became of the first song.
      const motion = page.getByTestId('dance-motion');
      await expect(motion.getByTestId('motion-message')).toContainText('보류', { timeout: 150_000 });
      await expect(motion.getByTestId('motion-message')).toContainText('스캔까지 끝났습니다');
      await expect(motion.getByTestId('motion-next')).toHaveAttribute('data-next', 'finish');
      await expect(motion.getByTestId('motion-ok')).toBeEnabled();
      await page.screenshot({ path: 'test-results/d165-finish.png' });
      await motion.getByTestId('motion-ok').click();
      await motion.getByTestId('motion-next-song').click();

      await expect(match.getByTestId('work-card-done')).toHaveAttribute('data-count', '1');
      await match.getByTestId('work-card-held').click();
      const held = match.getByTestId('work-list-held');
      await expect(held.getByTestId('work-item')).toHaveAttribute('data-reason', 'no_karaoke');
      await expect(held.getByTestId('work-name')).toBeVisible();
      // Nothing waits any more: the song is tried again, held again, and the work stops there.
      await held.getByTestId('work-again').click();
      await expect(match.getByTestId('work-start')).toContainText('No Such Song');
      await page.screenshot({ path: 'test-results/d165-work.png' });
      await lookAt(page, 'work-one');
      // D-199: else the run waits for its music video, which the test server does not look for by itself.
      await page.route('**/api/admin/dance/stuck', (route) => route.fulfill({ json: { songs: [], looking: 0 } }));
      await match.getByTestId('work-start').click();
      await expect(match.getByTestId('match-message')).toContainText('멈췄습니다', { timeout: 60_000 });
      await match.getByTestId('match-view-check').click();
      await expect(match.getByTestId('work-start')).toContainText('이 곡부터 작업');
      await expect(match.getByTestId('work-start')).toHaveAttribute('data-song', 'fxdancekar1');
      await page.screenshot({ path: 'test-results/d165-check.png' });
      await lookAt(page, 'check-one');
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      await admin.delete('/dance/learned/fxdancecov1').catch(() => undefined);
      for (const id of ['fxdancecov1', 'fxdancepr01', 'fxdancemir1', 'fxdancemv01']) await admin.put(`/dance/finds/songs/fxdancekar1/videos/${id}`, { verdict: '', offsetSec: 0, solo: null }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('one press goes through all stuck songs: the operator’s first, then those of the list that nobody put in, without stopping at the first that is scanned (D-168) [F-M12-63]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(300_000);
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await installFakes(page);
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    try {
      await admin.post(url, { text: 'https://youtu.be/fxdancecov1' });
      const { songs } = await admin.get<{ songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string }> }> }>('/dance/finds');
      for (const find of songs.find((song) => song.songVideoId === 'fxdancekar1')!.finds) await admin.put(`${url}/${find.danceVideoId}`, find.danceVideoId === 'fxdancecov1' ? { verdict: 'use', solo: true } : { verdict: 'drop', reasons: ['same'] });
      await admin.post('/dance/work', { text: 'No Such Singer - No Such Song' });
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      const through = match.getByTestId('work-start');
      await expect(through).toHaveAttribute('data-count', '2');
      await expect(through).toContainText('외 1곡');
      await page.screenshot({ path: 'test-results/d168-start.png' });
      await lookAt(page, 'work-through');
      await through.click();
      await expect(match.getByTestId('match-running')).toHaveAttribute('data-kind', 'scan', { timeout: 60_000 });
      // Nothing is left: the scanned dance is opened, with what became of the others.
      const said = page.getByTestId('dance-motion').getByTestId('motion-message');
      await expect(said).toContainText('스캔까지 끝났습니다', { timeout: 200_000 });
      await expect(said).toContainText('"No Such Singer - No Such Song" 보류');
      await page.getByTestId('admin-nav-dance-videos').click();
      await expect(match.getByTestId('work-card-motion')).toHaveAttribute('data-count', '1');
      // Waiting for the operator's look: not taken up again.
      await expect(match.getByTestId('work-through')).toHaveCount(0);
      await page.screenshot({ path: 'test-results/d168-done.png' });
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      await admin.delete('/dance/learned/fxdancecov1').catch(() => undefined);
      for (const id of ['fxdancecov1', 'fxdancepr01', 'fxdancemir1', 'fxdancemv01']) await admin.put(`${url}/${id}`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });

  test('after a song is scanned the next one follows by itself, whichever button was pressed, and a server that is away for a moment does not stop it (D-170) [F-M12-65]', async ({ page, admin, adminSession, danceAdmin, pageErrors }) => {
    test.setTimeout(300_000);
    void danceAdmin;
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await installFakes(page);
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1/videos';
    try {
      // Put in first and searched for already, so that only the scan is left (the test browser shares no sound).
      await admin.post('/dance/work', { text: 'https://youtu.be/fxdancecov1' });
      await admin.post('/dance/work/step', {});
      const { songs } = await admin.get<{ songs: Array<{ songVideoId: string; finds: Array<{ danceVideoId: string }> }> }>('/dance/finds');
      for (const find of songs.find((song) => song.songVideoId === 'fxdancekar1')!.finds) await admin.put(`${url}/${find.danceVideoId}`, find.danceVideoId === 'fxdancecov1' ? { verdict: 'use', solo: true } : { verdict: 'drop', reasons: ['same'] });
      await admin.post('/dance/work', { text: 'No Such Singer - No Such Song' });
      await openAdmin(page, adminSession);
      await page.getByTestId('admin-nav-dance-videos').click();
      const match = page.getByTestId('dance-match');
      const start = match.getByTestId('work-start');
      await expect(start).toContainText('외 1곡');
      await expect(start).toHaveAttribute('data-song', 'fxdancekar1');
      // A restart while the scanned song is being told of: the call is made again.
      let away = 0;
      await page.route('**/api/admin/dance/learned/fxdancecov1', async (route) => {
        if (route.request().method() !== 'PUT' || away > 0) return route.fallback();
        away += 1;
        return route.fulfill({ status: 503, body: '' });
      });
      await start.click();
      await expect(match.getByTestId('match-running')).toHaveAttribute('data-kind', 'scan', { timeout: 60_000 });
      await expect(match.getByTestId('match-running')).toContainText('서버 연결을 기다리는 중', { timeout: 150_000 });
      await page.screenshot({ path: 'test-results/d170-away.png' });
      // Nothing is left: the scanned dance is opened, with what became of the others.
      const said = page.getByTestId('dance-motion').getByTestId('motion-message');
      await expect(said).toContainText('스캔까지 끝났습니다', { timeout: 200_000 });
      await expect(said).toContainText('"No Such Singer - No Such Song" 보류');
      await page.getByTestId('admin-nav-dance-videos').click();
      await expect(match.getByTestId('work-card-motion')).toHaveAttribute('data-count', '1');
      // Waiting for the operator's look: not taken up again.
      await expect(match.getByTestId('work-through')).toHaveCount(0);
      await page.screenshot({ path: 'test-results/d170-done.png' });
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      await admin.delete('/dance/learned/fxdancecov1').catch(() => undefined);
      for (const id of ['fxdancecov1', 'fxdancepr01', 'fxdancemir1', 'fxdancemv01']) await admin.put(`${url}/${id}`, { verdict: '', offsetSec: 0, solo: null, sound: '' }).catch(() => undefined);
      await admin.delete('/dance/finds/songs/fxdancekar1').catch(() => undefined);
    }
  });
});
