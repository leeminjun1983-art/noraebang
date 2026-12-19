import type { Page } from '@playwright/test';
import { STANCE, landmarksFromRig, solvePose } from '@gk/dance-coach';
import { openAdmin } from '../support/e2e';
import { expect, test } from '../support/dance';
import { presetFakeYouTube } from '../support/fake-youtube';

/**
 * D-100 (trial): the coach learns a song's choreography from its dance video on the operator's
 * screen. The test browser has no real screen sharing and no model download, so a drawn stream
 * stands in for the shared tab and a stand-in reports three dancers; what is checked is the path
 * from the shared picture to the stored choreography that every visitor's coach reads.
 */

const SONG = 'LEARNsong01';
const DANCE = 'LEARNdance1';

async function installFakes(page: Page, detectMs = 0): Promise<void> {
  const shift = (points: ReturnType<typeof landmarksFromRig>, dx: number) => points.map((p) => ({ ...p, x: p.x + dx }));
  const stance = landmarksFromRig(solvePose(STANCE), { aspect: 16 / 9, scale: 0.4 });
  const armsUp = landmarksFromRig(solvePose({ ...STANCE, armRaiseL: 170, armRaiseR: 170 }), { aspect: 16 / 9, scale: 0.4 });
  await page.addInitScript(
    ({ stance, armsUp, left, right, detectMs }) => {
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
          context.fillStyle = `hsl(${Date.now() % 360} 40% 30%)`;
          context.fillRect(0, 0, canvas.width, canvas.height);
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
          const centre = Math.floor(performance.now() / 500) % 2 ? armsUp : stance;
          return [left, centre, right];
        },
        close: () => undefined,
      });
    },
    { stance, armsUp, left: shift(stance, -0.3), right: shift(stance, 0.3), detectMs },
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
    await expect(learn.getByTestId('learn-list')).toContainText('None yet');
    // Saving needs the dance video only; the noraebang video is there to find it.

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
    await expect(learn.locator(`[data-testid="learn-item"][data-video-id="${DANCE}"]`)).toBeVisible();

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
    await installFakes(page, 90);
    await openAdmin(page, adminSession);
    await page.getByTestId('admin-nav-dance').click();
    const learn = page.getByTestId('dance-learn');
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
});
