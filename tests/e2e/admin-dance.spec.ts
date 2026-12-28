import type { Page } from '@playwright/test';
import { horizontalOverflow, openAdmin, type AdminSession } from '../support/e2e';
import { DANCE_SONG, choreography, dancePanel, danceStage, expect, test, useLegacyDance } from '../support/dance';
import { presetFakeYouTube } from '../support/fake-youtube';
import { playSong, videoIdOf } from '../support/stage';

/**
 * Choreography data and characters in the dashboard (work order §14.4, §15, §17): what the
 * operator registers is checked, needs a stated right, is written to the change history — and is
 * what dancers get afterwards.
 */

async function openSection(page: Page, session: AdminSession): Promise<void> {
  await openAdmin(page, session);
  await page.getByTestId('admin-nav-dance').click();
  // Registered choreography, characters and switches are in the settings tab; what is seldom touched is folded.
  await page.getByTestId('motion-tab-settings').click();
  await page.getByTestId('dance-handmade').locator('summary').click();
  await expect(page.getByTestId('dance-list')).toBeVisible();
}

interface PublicDance {
  support: string;
  choreography: { title: string; document: { bpm: number; sections: Array<{ name: string }> } } | null;
}

test.describe('Dance Coach in the dashboard [M12][M13][M14]', () => {
  // Registered choreography and the practice moves are the coach before D-104.
  test.beforeEach(async ({ admin }) => useLegacyDance(admin));

  test('the operator registers checked choreography with a stated right, dancers get it, and changes and removal follow [F-M14-10][F-M14-04][F-M12-08]', async ({ page, request, server, adminSession, danceAdmin, pageErrors }) => {
    void danceAdmin; // what this test registers is removed afterwards
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await page.goto('/en/');
    const video = await videoIdOf(page, DANCE_SONG.query, DANCE_SONG.title);
    const served = async () => (await (await request.get(`${server.url}/api/dance?videoId=${video}`)).json()) as PublicDance;
    expect((await served()).support).toBe('basic');

    await openSection(page, adminSession);
    await expect(page.getByTestId('dance-count')).toHaveText('0');
    await expect(page.getByTestId('dance-list-empty')).toBeVisible();

    await page.getByTestId('dance-add').click();
    const editor = page.getByTestId('dance-editor');
    // The move library names every move the data may use.
    await editor.getByTestId('dance-move-library').locator('summary').click();
    await expect(editor.getByTestId('dance-library-move')).toHaveCount(18);
    await expect(editor.locator('[data-testid="dance-library-move"][data-id="spin-point"]')).toContainText('hard');

    // The data is checked while it is typed: broken JSON, unknown moves and uneven difficulties are named with their place.
    const data = editor.getByTestId('dance-editor-document');
    await data.fill('{ "bpm": 100, ');
    await expect(editor.getByTestId('dance-editor-issues')).toHaveAttribute('data-state', 'syntax');
    await data.fill(JSON.stringify({ bpm: 500, durationSec: 60, sections: [{ name: 'Verse', startBeat: 0, moves: { easy: ['moonwalk'], medium: ['step-touch'], hard: ['step-turn', 'step-turn'] } }] }));
    const issues = editor.getByTestId('dance-editor-issues');
    await expect(issues).toHaveAttribute('data-state', 'invalid');
    await expect(issues).toContainText('bpm');
    await expect(issues).toContainText('sections.0.moves.easy.0');
    await expect(issues).toContainText('unknown move "moonwalk"');
    // Nothing invalid is stored.
    await editor.getByTestId('dance-editor-title').fill('Amazing Grace');
    await editor.getByTestId('dance-editor-save').click();
    await expect(editor.getByTestId('dance-editor-problems')).toContainText('Fix the problems in the choreography data first');
    expect((await served()).support).toBe('basic');

    // The example is a valid starting point.
    await data.fill('');
    await editor.getByTestId('dance-editor-example').click();
    const summary = editor.getByTestId('dance-editor-check-summary');
    await expect(summary).toHaveAttribute('data-state', 'ok');
    await expect(summary).toHaveAttribute('data-sections', '2');
    await expect(summary).toHaveAttribute('data-coverage', 'partial');

    // Without a video, a stated right and the confirmation nothing is stored.
    await editor.getByTestId('dance-editor-save').click();
    const problems = editor.getByTestId('dance-editor-problems');
    await expect(problems).toContainText('Name at least one YouTube video');
    await expect(problems).toContainText('Say why this choreography may be used');
    await expect(problems).toContainText('Tick the confirmation');
    expect((await served()).support).toBe('basic');

    await editor.getByTestId('dance-editor-videos-input').fill(`https://www.youtube.com/watch?v=${video}`);
    await editor.getByTestId('dance-editor-videos-add').click();
    await expect(editor.getByTestId('dance-editor-videos-list')).toContainText(video);
    await editor.getByTestId('dance-editor-rights').fill('Own work, made for the automated tests');
    await editor.getByTestId('dance-editor-save').click();
    await expect(problems).toContainText('Tick the confirmation');
    await expect(problems).not.toContainText('Say why');
    await editor.getByTestId('dance-editor-confirm').check();
    await editor.getByTestId('dance-editor-save').click();

    await expect(page.getByTestId('dance-saved')).toContainText('Amazing Grace');
    const row = page.getByTestId('dance-row');
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-coverage', 'partial');
    await expect(row.getByTestId('dance-row-title')).toHaveText('Amazing Grace');
    await expect(row.getByTestId('dance-row-video')).toHaveText(video);
    await expect(row).toContainText('100 BPM');
    await expect(page.getByTestId('dance-count')).toHaveText('1');
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    const stored = await served();
    expect(stored.support).toBe('partial');
    expect(stored.choreography?.document.sections.map((section) => section.name)).toEqual(['Verse', 'Chorus']);

    // A video has one choreography: the same video cannot be given to a second one.
    await page.getByTestId('dance-add').click();
    await editor.getByTestId('dance-editor-title').fill('Second');
    await editor.getByTestId('dance-editor-example').click();
    await editor.getByTestId('dance-editor-videos-input').fill(video);
    await editor.getByTestId('dance-editor-videos-add').click();
    await editor.getByTestId('dance-editor-rights').fill('Own work');
    await editor.getByTestId('dance-editor-confirm').check();
    await editor.getByTestId('dance-editor-save').click();
    await expect(editor.getByTestId('dance-editor-error')).toContainText('already belongs to other choreography');
    await editor.getByTestId('dance-editor-cancel').click();
    await expect(page.getByTestId('dance-row')).toHaveCount(1);

    // A dancer plays that video: the registered parts, their names and the tempo.
    await page.goto('/en/');
    await playSong(page, DANCE_SONG.query, DANCE_SONG.title);
    await page.getByTestId('dance-toggle').click();
    await expect(page.getByTestId('dance-support')).toHaveAttribute('data-support', 'partial');
    await expect(dancePanel(page)).toHaveAttribute('data-source', 'choreography');
    await expect(page.getByTestId('dance-section-0')).toContainText('Verse');
    await expect(page.getByTestId('dance-tempo-fixed')).toContainText('100 BPM');
    await expect(danceStage(page)).toBeVisible();

    // Change it: the confirmation is asked again, and the change is what dancers get.
    await openSection(page, adminSession);
    await page.getByTestId('dance-row-edit').click();
    await expect(editor.getByTestId('dance-editor-title')).toHaveValue('Amazing Grace');
    await expect(editor.getByTestId('dance-editor-confirm')).not.toBeChecked();
    await editor.getByTestId('dance-editor-document').fill(JSON.stringify(choreography({ bpm: 96, durationSec: 20, parts: 2 })));
    await expect(editor.getByTestId('dance-editor-check-summary')).toHaveAttribute('data-coverage', 'full');
    await editor.getByTestId('dance-editor-confirm').check();
    await editor.getByTestId('dance-editor-save').click();
    await expect(page.getByTestId('dance-row')).toHaveAttribute('data-coverage', 'full');
    expect((await served()).support).toBe('full');
    expect((await served()).choreography?.document.bpm).toBe(96);

    // Every change is in the history.
    await page.getByTestId('admin-nav-audit').click();
    await expect(page.locator('[data-testid="audit-entry"][data-action="dance.create"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="audit-entry"][data-action="dance.update"]')).toContainText('Choreography changed');

    // Remove it: the song is back to the practice moves.
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('motion-tab-settings').click();
    await page.getByTestId('dance-handmade').locator('summary').click();
    await page.getByTestId('dance-row-remove').click();
    await page.getByTestId('dance-row-remove-yes').click();
    await expect(page.getByTestId('dance-list-empty')).toBeVisible();
    await expect(page.getByTestId('dance-saved')).toContainText('basic practice moves');
    expect((await served()).support).toBe('basic');
    expect((await served()).choreography).toBeNull();
    expect(pageErrors).toEqual([]);
  });

  test('the operator switches Dance Coach off for one video and on again [F-M14-10][F-M12-08]', async ({ page, request, server, adminSession, danceAdmin }) => {
    void danceAdmin;
    await page.goto('/en/');
    const video = await videoIdOf(page, DANCE_SONG.query, DANCE_SONG.title);
    const support = async () => ((await (await request.get(`${server.url}/api/dance?videoId=${video}`)).json()) as PublicDance).support;
    await openSection(page, adminSession);
    await expect(page.getByTestId('dance-blocked-empty')).toBeVisible();
    // Only a video id is accepted.
    await page.getByTestId('dance-block-id').fill('not a video');
    await expect(page.getByTestId('dance-block-add')).toBeDisabled();
    await page.getByTestId('dance-block-id').fill(video);
    await page.getByTestId('dance-block-note').fill('Asked by the rights holder');
    await page.getByTestId('dance-block-add').click();
    const row = page.getByTestId('dance-blocked-row');
    await expect(row).toHaveAttribute('data-id', video);
    await expect(row).toContainText('Asked by the rights holder');
    await expect(row).toHaveCount(1);
    expect(await support()).toBe('none');

    await row.getByTestId('dance-blocked-remove').click();
    await expect(page.getByTestId('dance-blocked-empty')).toBeVisible();
    expect(await support()).toBe('basic');
    await page.getByTestId('admin-nav-audit').click();
    await expect(page.locator(`[data-testid="audit-entry"][data-action="dance.block"][data-target="${video}"]`)).toHaveCount(1);
    await expect(page.locator(`[data-testid="audit-entry"][data-action="dance.unblock"][data-target="${video}"]`)).toHaveCount(1);
  });

  test('characters and dance settings are managed, validated and restored to their defaults [F-M14-10][F-M14-04][F-M13-01]', async ({ page, request, server, adminSession, admin }) => {
    void admin; // settings are reset after the test
    const config = async () => ((await (await request.get(`${server.url}/api/config`)).json()) as { dance: { characters: { enabled: string[]; defaultId: string }; defaultBpm: number; prefer3d: boolean; cameraModelPath: string } }).dance;
    expect((await config()).characters.enabled).toHaveLength(22);

    await openSection(page, adminSession);
    // The basic dancer is the fallback and cannot be taken away.
    await expect(page.getByTestId('dance-character-basic')).toBeChecked();
    await page.getByTestId('dance-character-basic').click();
    await expect(page.getByTestId('dance-character-basic')).toBeChecked();

    await page.getByTestId('dance-character-default').selectOption('ninja');
    // Taking the standard character away falls back to the basic dancer.
    await page.getByTestId('dance-character-ninja').uncheck();
    await expect(page.getByTestId('dance-character-default')).toHaveValue('basic');
    await expect(page.getByTestId('dance-character-default').locator('option')).toHaveCount(21);
    await page.getByTestId('dance-character-default').selectOption('idol');
    await page.getByTestId('dance-config-more').locator('summary').click();
    await page.getByTestId('dance-default-bpm').fill('112');
    await page.getByTestId('dance-prefer-3d').click();
    await page.getByTestId('dance-camera-model').fill('/pose/pose_landmarker_lite.task');
    await page.getByTestId('setting-dance.config-save').click();
    await expect(page.getByTestId('setting-dance.config-saved')).toBeVisible();
    expect(await config()).toMatchObject({ characters: { enabled: ['basic', 'idol', 'haru', 'animal', 'bella', 'robot', 'mori', 'cherry', 'rena', 'luna', 'kai', 'teo', 'ming', 'elia', 'leo', 'zara', 'momo', 'neo', 'hangyeol', 'roy', 'jet'], defaultId: 'idol' }, defaultBpm: 112, prefer3d: false, cameraModelPath: '/pose/pose_landmarker_lite.task' });

    // The model may only come from this site: another host is refused and nothing changes.
    await page.getByTestId('dance-camera-model').fill('//evil.example/model.task');
    await page.getByTestId('setting-dance.config-save').click();
    await expect(page.getByTestId('setting-dance.config-issues')).toContainText('cameraModelPath');
    expect((await config()).cameraModelPath).toBe('/pose/pose_landmarker_lite.task');
    await page.getByTestId('setting-dance.config-discard').click();

    // Dancers get the operator's choice.
    await presetFakeYouTube(page, { defaultDuration: 60 });
    await page.goto('/en/');
    await playSong(page, DANCE_SONG.query, DANCE_SONG.title);
    await page.getByTestId('dance-toggle').click();
    await expect(danceStage(page)).toHaveAttribute('data-character', 'idol');
    await expect(danceStage(page)).toHaveAttribute('data-renderer', '2d');
    await expect(page.getByTestId('dance-character').locator('option')).toHaveCount(21);
    await expect(page.getByTestId('dance-tempo')).toHaveAttribute('data-bpm', '112');

    // Back to the defaults, recorded in the history.
    await openSection(page, adminSession);
    await page.getByTestId('setting-dance.config-restore').click();
    await page.getByTestId('setting-dance.config-restore-confirm').click();
    await expect(page.getByTestId('dance-character-ninja')).toBeChecked();
    expect(await config()).toMatchObject({ characters: { defaultId: 'basic' }, defaultBpm: 100, prefer3d: true, cameraModelPath: '' });
    await page.getByTestId('admin-nav-audit').click();
    await expect(page.locator('[data-testid="audit-entry"][data-target="dance.config"]').first()).toBeVisible();
  });
});

test.describe('Second reading of dance videos on this laptop [M12 D-124]', () => {
  test('the operator picks the model file kept in this browser and switches the second reading on [F-M12-39]', async ({ page, adminSession, pageErrors }) => {
    await openSection(page, adminSession);
    const card = page.getByTestId('second-reader');
    await expect(card).toBeVisible();
    await expect(card.getByTestId('second-reader-model')).toHaveAttribute('data-size', '0');
    await expect(card.getByTestId('second-reader-download')).toHaveAttribute('href', /dw-ll_ucoco_384\.onnx$/);
    // A file that is not the whole-body model is refused.
    await card.getByTestId('second-reader-file').setInputFiles({ name: 'small.onnx', mimeType: 'application/octet-stream', buffer: Buffer.alloc(1024) });
    await expect(card).toContainText('Wrong size');
    await card.getByTestId('second-reader-file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.alloc(1024) });
    await expect(card).toContainText('Pick an .onnx file');
    await expect(card.getByTestId('second-reader-model')).toHaveAttribute('data-size', '0');
    // Off by default; the choice stays on this laptop.
    const toggle = card.getByTestId('second-reader-on');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(await page.evaluate(() => window.localStorage.getItem('gk.admin.secondReader'))).toBe('on');
    expect(pageErrors).toEqual([]);
  });
});
