import type { Locator, Page } from '@playwright/test';
import { expect, horizontalOverflow, openAdmin, type AdminSession } from '../support/e2e';
import { presetFakeYouTube } from '../support/fake-youtube';
import { test } from '../support/lyrics';
import { pauseSong, playSong, seekTo, videoIdOf } from '../support/stage';

/**
 * Lyrics and pronunciation lyrics in the dashboard (work order §7, §8, §17): registering lyrics
 * the service may show, the built-in songs, the converters, corrections and suggestions from
 * singers. Every test checks what the operator sees and what singers get afterwards.
 */

const STARLIGHT = '별빛 정류장 - 하늘소리 (노래방 반주)';
const NEON = 'Aurora Lane - Neon Skyline (Karaoke Version)';

async function openSection(page: Page, session: AdminSession, section: 'lyrics' | 'pronunciation'): Promise<void> {
  await openAdmin(page, session);
  await page.getByTestId('admin-nav-review').click();
  await page.getByTestId(`admin-sub-${section}`).click();
  await expect(page.getByTestId(`admin-section-${section}`)).toBeVisible();
  await expect(page.getByTestId(section === 'lyrics' ? 'lyrics-status' : 'pron-status')).toBeVisible();
}

const adapterRow = (page: Page, id: string): Locator => page.locator(`[data-testid="pron-adapter"][data-id="${id}"]`);
const corrections = (page: Page, panel: 'pron-words' | 'pron-lines'): Locator => page.getByTestId(panel).getByTestId('pron-override');

interface PublicLyrics {
  lyrics: { id: string; synced: boolean; lines: Array<{ text: string }>; source: { rights: string; attribution: string } } | null;
  matchedBy: string | null;
  pronunciation: Array<{ target: string; level: string }> | null;
}

test.describe('lyrics in the dashboard [M05][M14]', () => {
  test('the operator registers timed lyrics for a video, singers get them, and changes and removal follow [F-M05-08][F-M14-10][F-M14-04]', async ({ page, request, server, adminSession, lyricsAdmin, pageErrors }) => {
    void lyricsAdmin; // what this test registers is removed afterwards
    await presetFakeYouTube(page, { defaultDuration: 240 });
    await page.goto('/en/');
    const video = await videoIdOf(page, '별빛 정류장', STARLIGHT);
    const served = async () => ((await (await request.get(`${server.url}/api/lyrics?videoId=${video}`)).json()) as PublicLyrics).lyrics;
    expect(await served()).toBeNull();

    await openSection(page, adminSession, 'lyrics');
    // No lyrics provider for commercial songs is connected, and the screen says so.
    await expect(page.getByTestId('lyrics-provider-missing')).toContainText('external service setup needed');
    await expect(page.getByTestId('lyrics-count')).toHaveText('0');
    await expect(page.getByTestId('lyrics-list-empty')).toBeVisible();

    await page.getByTestId('lyrics-add').click();
    await page
      .getByTestId('lyrics-editor-lrc')
      .fill(['[ti:별빛 정류장]', '[ar:하늘소리]', '[00:02.00]별빛이 내리는 정류장에서', '[00:05.00]마지막 버스를 기다려요', '[00:08.00]주머니 속 작은 손난로처럼', '시간이 없는 줄'].join('\n'));
    // Title and artist written in the text fill the empty fields, and the text is checked while it is typed.
    await expect(page.getByTestId('lyrics-editor-title')).toHaveValue('별빛 정류장');
    await expect(page.getByTestId('lyrics-editor-artist')).toHaveValue('하늘소리');
    await expect(page.getByTestId('lyrics-editor-check-summary')).toHaveAttribute('data-synced', 'true');
    await expect(page.getByTestId('lyrics-editor-check-summary')).toHaveAttribute('data-lines', '3');
    await expect(page.getByTestId('lyrics-editor-warnings')).toContainText('1 line(s) without a time were left out');

    // Nothing is stored without a stated right to show the words.
    await page.getByTestId('lyrics-editor-save').click();
    await expect(page.getByTestId('lyrics-editor-problems')).toContainText('Choose why these lyrics may be shown');
    await expect(page.getByTestId('lyrics-editor-problems')).toContainText('Enter the credit shown with the lyrics');
    await expect(page.getByTestId('lyrics-editor-problems')).toContainText('Tick the confirmation');
    expect(await served()).toBeNull();

    await page.getByTestId('lyrics-editor-rights').selectOption('own-work');
    await page.getByTestId('lyrics-editor-attribution').fill('Words written for the automated tests');
    // Videos are named by link or id; anything else is refused and stays in the field to be corrected.
    await page.getByTestId('lyrics-editor-videos-input').fill(`https://www.youtube.com/watch?v=${video} example.com/some-page`);
    await page.getByTestId('lyrics-editor-videos-add').click();
    await expect(page.getByTestId('lyrics-editor-videos-list')).toContainText(video);
    await expect(page.getByTestId('lyrics-editor-videos-rejected')).toContainText('example.com/some-page');
    await expect(page.getByTestId('lyrics-editor-videos-input')).toHaveValue('example.com/some-page');
    await page.getByTestId('lyrics-editor-videos-input').fill('');
    // The confirmation is never ticked for the operator.
    await page.getByTestId('lyrics-editor-save').click();
    await expect(page.getByTestId('lyrics-editor-problems')).toContainText('Tick the confirmation');
    await expect(page.getByTestId('lyrics-editor-problems')).not.toContainText('Choose why');
    expect(await served()).toBeNull();
    await page.getByTestId('lyrics-editor-confirm').check();
    await page.getByTestId('lyrics-editor-save').click();

    await expect(page.getByTestId('lyrics-saved')).toContainText('별빛 정류장 — 하늘소리');
    await expect(page.getByTestId('lyrics-saved-warnings')).toContainText('without a time');
    const row = page.getByTestId('lyrics-row');
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-synced', 'true');
    await expect(row.getByTestId('lyrics-row-title')).toHaveText('별빛 정류장 — 하늘소리');
    await expect(row.getByTestId('lyrics-row-videos')).toContainText(video);
    await expect(page.getByTestId('lyrics-count')).toHaveText('1');
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    // A singer plays that video: the words follow the song and carry their credit.
    await page.goto('/en/');
    await playSong(page, '별빛 정류장', STARLIGHT);
    const panel = page.getByTestId('lyrics-panel');
    await expect(panel).toHaveAttribute('data-status', 'ready');
    await expect(panel).toHaveAttribute('data-synced', 'true');
    await pauseSong(page);
    await seekTo(page, 5.5);
    await expect(page.getByTestId('lyrics-lines').locator('[data-active="true"]').getByTestId('lyrics-line-original')).toHaveText('마지막 버스를 기다려요');
    await expect(page.getByTestId('lyrics-source')).toContainText('Words written for the automated tests');

    // A change: the lyrics open as they were stored, and the right is confirmed again for the new text.
    await openSection(page, adminSession, 'lyrics');
    await page.getByTestId('lyrics-edit').click();
    const editor = page.getByTestId('lyrics-editor-lrc');
    await expect(editor).toHaveValue(/\[00:05\.00\]마지막 버스를 기다려요/);
    await expect(page.getByTestId('lyrics-editor-rights')).toHaveValue('own-work');
    await expect(page.getByTestId('lyrics-editor-videos-list')).toContainText(video);
    await expect(page.getByTestId('lyrics-editor-confirm')).not.toBeChecked();
    await editor.fill((await editor.inputValue()).replace('마지막 버스를 기다려요', '첫 버스를 기다려요'));
    await page.getByTestId('lyrics-editor-confirm').check();
    await page.getByTestId('lyrics-editor-save').click();
    await expect(page.getByTestId('lyrics-saved')).toBeVisible();
    expect((await served())!.lines.map((line) => line.text)).toEqual(['별빛이 내리는 정류장에서', '첫 버스를 기다려요', '주머니 속 작은 손난로처럼']);

    // Removal is asked twice, and the video is without lyrics again.
    await page.getByTestId('lyrics-delete').click();
    expect(await served()).not.toBeNull();
    await page.getByTestId('lyrics-delete-yes').click();
    await expect(page.getByTestId('lyrics-removed')).toContainText('별빛 정류장');
    await expect(page.getByTestId('lyrics-list-empty')).toBeVisible();
    expect(await served()).toBeNull();

    // Every step is part of the change history.
    await page.getByTestId('admin-nav-audit').click();
    await expect(page.getByTestId('audit-entry').first()).toHaveAttribute('data-action', 'lyrics.delete');
    const actions = await page.getByTestId('audit-entry').evaluateAll((entries) => entries.map((entry) => entry.getAttribute('data-action')));
    expect(actions.slice(0, 3)).toEqual(['lyrics.delete', 'lyrics.update', 'lyrics.create']);
    expect(pageErrors).toEqual([]);
  });

  test('built-in songs can be read, bound to a video that does not name them, and switched off [F-M14-10][F-M14-03]', async ({ page, request, server, adminSession, lyricsAdmin, pageErrors }) => {
    void lyricsAdmin; // bindings made by this test are removed afterwards
    await page.goto('/en/');
    const video = await videoIdOf(page, 'neon skyline', NEON);
    const lookup = async (query: string) => (await (await request.get(`${server.url}/api/lyrics?${query}`)).json()) as PublicLyrics;
    const byTitle = `title=${encodeURIComponent('아리랑')}&artist=${encodeURIComponent('민요')}`;
    expect((await lookup(`videoId=${video}`)).lyrics).toBeNull();
    expect((await lookup(byTitle)).lyrics?.id).toBe('builtin:arirang');

    await openSection(page, adminSession, 'lyrics');
    await expect(page.getByTestId('lyrics-builtin-count')).toHaveText('7');
    await expect(page.getByTestId('builtin-row')).toHaveCount(7);
    const grace = page.locator('[data-testid="builtin-row"][data-id="builtin:amazing-grace"]');
    await expect(grace).toContainText('public domain');
    await grace.getByTestId('builtin-words-toggle').click();
    await expect(grace.getByTestId('builtin-words')).toContainText('Amazing grace! How sweet the sound');

    // A video whose title names another song gets these lyrics once the operator binds it.
    await grace.getByTestId('builtin-bind-toggle').click();
    await grace.getByTestId('builtin-videos-input').fill(video);
    await grace.getByTestId('builtin-videos-add').click();
    await expect(grace.getByTestId('builtin-videos-list')).toContainText(video);
    await expect.poll(async () => (await lookup(`videoId=${video}`)).lyrics?.id).toBe('builtin:amazing-grace');
    expect((await lookup(`videoId=${video}`)).matchedBy).toBe('video');
    await grace.getByRole('button', { name: `Remove: ${video}` }).click();
    await expect(grace.getByTestId('builtin-videos-list')).not.toContainText(video);
    await expect.poll(async () => (await lookup(`videoId=${video}`)).lyrics).toBeNull();

    // Switched off: songs are no longer recognised by their title.
    await expect(page.getByTestId('lyrics-builtin-enabled')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('lyrics-builtin-enabled').click();
    await page.getByTestId('setting-lyrics.config-save').click();
    await expect(page.getByTestId('setting-lyrics.config-saved')).toBeVisible();
    expect((await lookup(byTitle)).lyrics).toBeNull();
    expect(pageErrors).toEqual([]);
  });

  test('the lyrics provider is shown as it is: not connected — or, once one is connected to the server, with its name and a switch [F-M14-10][F-M14-03]', async ({ page, admin, adminSession, pageErrors }) => {
    await openSection(page, adminSession, 'lyrics');
    await expect(page.getByTestId('lyrics-provider-missing')).toContainText('not connected');
    await expect(page.getByTestId('lyrics-provider-connected')).toHaveCount(0);
    await expect(page.getByTestId('lyrics-provider-enabled')).toHaveCount(0);

    // No provider can be connected to the test server (it needs a contract), so the screen is shown
    // the answer a server with a connected provider gives; the switch itself is saved for real.
    await page.route('**/api/admin/lyrics', async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { status: { licensedProvider: { configured: boolean; id: string | null; name: string | null; enabled: boolean } } };
      body.status.licensedProvider = { ...body.status.licensedProvider, configured: true, id: 'stand-in', name: 'Stand-in Lyrics' };
      await route.fulfill({ response, json: body });
    });
    await page.reload();
    await expect(page.getByTestId('admin-section-lyrics')).toBeVisible();
    const connected = page.getByTestId('lyrics-provider-connected');
    await expect(connected).toHaveAttribute('data-enabled', 'true');
    await expect(connected).toContainText('Lyrics provider: Stand-in Lyrics — connected');
    await expect(connected).toContainText('never stored in the database');
    await expect(page.getByTestId('lyrics-provider-missing')).toHaveCount(0);

    const toggle = page.getByTestId('lyrics-provider-enabled');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await page.getByTestId('setting-lyrics.config-save').click();
    await expect(page.getByTestId('setting-lyrics.config-saved')).toBeVisible();
    expect((await admin.get<{ value: { builtinEnabled: boolean; providerEnabled: boolean } }>('/settings/lyrics.config')).value).toEqual({ builtinEnabled: true, providerEnabled: false });

    await page.reload();
    await expect(connected).toHaveAttribute('data-enabled', 'false');
    await expect(connected).toContainText('connected, switched off');
    await expect(page.getByTestId('lyrics-provider-enabled')).toHaveAttribute('aria-checked', 'false');
    expect(await horizontalOverflow(page)).toBe(0);
    expect(pageErrors).toEqual([]);
  });
});

test.describe('pronunciation lyrics in the dashboard [M06][M14]', () => {
  test('converters are listed with their real support level, can be tried on a text and switched off [F-M14-10][F-M06-07][F-M06-13][F-M06-12]', async ({ page, request, server, adminSession, lyricsAdmin, pageErrors }) => {
    void lyricsAdmin; // settings changed here are restored afterwards
    await openSection(page, adminSession, 'pronunciation');
    // No accuracy is promised, and only the pairs that exist are listed.
    await expect(page.getByTestId('pron-status-disclaimer')).toContainText('accuracy is not guaranteed');
    await expect(page.getByTestId('pron-adapter')).toHaveCount(6);
    await expect(adapterRow(page, 'ko-katakana')).toContainText('Limited');
    await expect(adapterRow(page, 'en-hangul')).toContainText('Pronunciation dictionary');
    await expect(adapterRow(page, 'ko-latin')).toContainText('Sound rules');
    for (const id of ['ja-hangul', 'ja-latin', 'ko-latin', 'ko-katakana', 'en-hangul', 'zh-latin']) await expect(adapterRow(page, id)).toHaveAttribute('data-enabled', 'true');

    // Try a text: dictionary words are converted, words the dictionary lacks are guessed and named.
    await page.getByTestId('pron-preview-adapter').selectOption('en-hangul');
    await page.getByTestId('pron-preview-text').fill('Amazing grace\nxyzzyq flurbo');
    await page.getByTestId('pron-preview-run').click();
    await expect(page.getByTestId('pron-preview-result')).toHaveAttribute('data-level', 'supported');
    await expect(page.getByTestId('pron-preview-converted').first()).toHaveText('어메이징 그레이스');
    await expect(page.getByTestId('pron-preview-guessed')).toContainText('xyzzyq, flurbo');
    await expect(page.getByTestId('pron-preview-limits')).toContainText('guessed from their spelling');

    // A converter that is switched off is "not supported" for singers; the original words are shown.
    const jasmine = `${server.url}/api/lyrics?title=${encodeURIComponent('茉莉花')}&artist=${encodeURIComponent('民歌')}`;
    const pinyin = async () => ((await (await request.get(jasmine)).json()) as PublicLyrics).pronunciation?.find((pair) => pair.target === 'latin')?.level;
    expect(await pinyin()).toBe('supported');
    await page.getByTestId('pron-adapter-switch-zh-latin').click();
    await page.getByTestId('setting-pronunciation.config-save').click();
    await expect(page.getByTestId('setting-pronunciation.config-saved')).toBeVisible();
    expect(await pinyin()).toBe('unsupported');
    await page.getByTestId('pron-status-reload').click();
    await expect(adapterRow(page, 'zh-latin')).toHaveAttribute('data-enabled', 'false');
    await expect(adapterRow(page, 'zh-latin')).toContainText('Switched off');
    await page.getByTestId('pron-preview-adapter').selectOption('zh-latin');
    await page.getByTestId('pron-preview-text').fill('好一朵茉莉花');
    await page.getByTestId('pron-preview-run').click();
    await expect(page.getByTestId('pron-preview-off')).toBeVisible();
    await expect(page.getByTestId('pron-preview-converted')).toHaveText('好一朵茉莉花');

    // The script an app language starts with is the operator's choice (the app language decides, not the location).
    await page.getByTestId('pron-default-new-code').fill('t1');
    await page.getByTestId('pron-default-add').click();
    await expect(page.getByTestId('admin-section-pronunciation')).toContainText('A language code has 2–3 letters');
    await page.getByTestId('pron-default-new-code').fill('th');
    await page.getByTestId('pron-default-new-script').selectOption('hangul');
    await page.getByTestId('pron-default-add').click();
    await expect(page.locator('[data-testid="pron-default-row"][data-language="th"]')).toContainText('Thai (th)');
    await page.getByTestId('pron-default-ja').selectOption('latin');
    await page.getByTestId('setting-pronunciation.config-save').click();
    await expect(page.getByTestId('setting-pronunciation.config-saved')).toBeVisible();
    const config = (await (await request.get(`${server.url}/api/config`)).json()) as { pronunciation: unknown };
    expect(config.pronunciation).toEqual({ disabledAdapters: ['zh-latin'], defaults: { ko: 'hangul', ja: 'latin', th: 'hangul' }, fallback: 'latin' });
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(pageErrors).toEqual([]);
  });

  test('a word and a line corrected in the dashboard are what singers get, and removing a correction brings the converter back [F-M06-10][F-M14-10]', async ({ page, request, server, adminSession, lyricsAdmin, pageErrors }) => {
    // Spanish has no converter: used further down. Corrections made here are removed afterwards.
    await lyricsAdmin.register({ title: 'Canción de prueba', artist: 'Pruebas', language: 'es', lrc: 'Una línea escrita para las pruebas', videoIds: [] });
    const pronounce = async (id: string, target: string) =>
      ((await (await request.get(`${server.url}/api/lyrics/${id}/pronunciation?target=${target}`)).json()) as { lines: Array<{ text: string; corrected: boolean }> }).lines;
    expect((await pronounce('builtin:amazing-grace', 'hangul'))[0]!.text).toBe('어메이징 그레이스! 하우 스위트 더 사운드');

    await openSection(page, adminSession, 'pronunciation');
    await expect(page.getByTestId('pron-word-count')).toHaveText('0');

    // One word, wherever it is sung. More than one word is a line correction, and the screen says so.
    await page.getByTestId('pron-word-adapter').selectOption('en-hangul');
    await page.getByTestId('pron-word-source').fill('two words');
    await page.getByTestId('pron-word-replacement').fill('투 워즈');
    await page.getByTestId('pron-word-save').click();
    await expect(page.getByTestId('pron-word-error')).toContainText('one word without spaces');
    await expect(corrections(page, 'pron-words')).toHaveCount(0);
    await page.getByTestId('pron-word-source').fill('Grace');
    await page.getByTestId('pron-word-replacement').fill('그레이쓰');
    await page.getByTestId('pron-word-note').fill('house style');
    await page.getByTestId('pron-word-save').click();
    await expect(page.getByTestId('pron-word-saved')).toContainText('grace → 그레이쓰');
    await expect(corrections(page, 'pron-words')).toHaveCount(1);
    await expect(corrections(page, 'pron-words')).toContainText('English → Hangul');
    await expect(corrections(page, 'pron-words')).toContainText('house style');
    await expect(page.getByTestId('pron-word-count')).toHaveText('1');
    expect((await pronounce('builtin:amazing-grace', 'hangul'))[0]).toMatchObject({ text: '어메이징 그레이쓰! 하우 스위트 더 사운드', corrected: false });
    // The text tool applies word corrections too.
    await page.getByTestId('pron-preview-adapter').selectOption('en-hangul');
    await page.getByTestId('pron-preview-text').fill('Amazing grace');
    await page.getByTestId('pron-preview-run').click();
    await expect(page.getByTestId('pron-preview-converted')).toHaveText('어메이징 그레이쓰');

    // One line of one song: chosen from the song's lines, starting from what singers see now.
    await page.getByTestId('pron-line-song').selectOption('builtin:arirang');
    await expect(page.getByTestId('pron-line-target')).toHaveValue('latin');
    await page.getByTestId('pron-line-original').selectOption('아리랑 아리랑 아라리요');
    await expect(page.getByTestId('pron-line-shown')).toHaveText('arirang arirang arariyo');
    await expect(page.getByTestId('pron-line-replacement')).toHaveValue('arirang arirang arariyo');
    await page.getByTestId('pron-line-replacement').fill('A-ri-rang, a-ri-rang, a-ra-ri-yo');
    await page.getByTestId('pron-line-save').click();
    await expect(page.getByTestId('pron-line-saved')).toBeVisible();
    await expect(corrections(page, 'pron-lines')).toHaveCount(1);
    await expect(corrections(page, 'pron-lines')).toContainText('아리랑 — 한국 민요');
    await expect(corrections(page, 'pron-lines').getByTestId('pron-override-replacement')).toHaveText('A-ri-rang, a-ri-rang, a-ra-ri-yo');
    await expect(page.getByTestId('pron-line-count')).toHaveText('1');
    // The line is sung twice in the song: both get the hand-written text, the other lines stay converted.
    const arirang = await pronounce('builtin:arirang', 'latin');
    expect(arirang.filter((line) => line.corrected).map((line) => line.text)).toEqual(['A-ri-rang, a-ri-rang, a-ra-ri-yo', 'A-ri-rang, a-ri-rang, a-ra-ri-yo']);
    expect(arirang[1]).toMatchObject({ text: 'arirang gogaero neomeoganda', corrected: false });
    await expect(page.getByTestId('pron-line-original').locator('option', { hasText: '아리랑 아리랑 아라리요' })).toContainText('(corrected)');

    // Only scripts with a converter are offered; a song in a language without one cannot get line corrections.
    await page.getByTestId('pron-line-song').selectOption({ label: 'Twinkle Twinkle Little Star — Nursery rhyme' });
    await expect(page.getByTestId('pron-line-target')).toHaveValue('hangul');
    await expect(page.getByTestId('pron-line-target').locator('option')).toHaveCount(1);
    await page.getByTestId('pron-line-song').selectOption({ label: 'Canción de prueba — Pruebas' });
    await expect(page.getByTestId('pron-line-unsupported')).toBeVisible();
    await expect(page.getByTestId('pron-line-target')).toHaveCount(0);
    await expect(page.getByTestId('pron-line-original')).toHaveCount(0);

    // Removing the word correction (asked twice) brings the converter's own text back.
    await corrections(page, 'pron-words').getByTestId('pron-override-delete').click();
    await expect(corrections(page, 'pron-words')).toHaveCount(1);
    await corrections(page, 'pron-words').getByTestId('pron-override-delete-yes').click();
    await expect(corrections(page, 'pron-words')).toHaveCount(0);
    await expect(page.getByTestId('pron-word-count')).toHaveText('0');
    expect((await pronounce('builtin:amazing-grace', 'hangul'))[0]!.text).toBe('어메이징 그레이스! 하우 스위트 더 사운드');

    await page.getByTestId('admin-nav-audit').click();
    await expect(page.getByTestId('audit-entry').first()).toHaveAttribute('data-action', 'pronunciation.override_delete');
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(pageErrors).toEqual([]);
  });

  test('suggestions from singers are reviewed in the dashboard: an accepted one, edited or not, becomes a line correction [F-M06-11][F-M14-10]', async ({ page, request, server, adminSession, lyricsAdmin, pageErrors }) => {
    void lyricsAdmin; // corrections and waiting suggestions of this test are removed afterwards
    const suggest = (lineIndex: number, suggestion: string) =>
      request.post(`${server.url}/api/lyrics/builtin:amazing-grace/suggestions`, { headers: { origin: server.url }, data: { lineIndex, target: 'hangul', suggestion } });
    expect((await suggest(1, '댓 세이브드 어 렛치 라이크 미')).status()).toBe(201);
    expect((await suggest(2, '아이 원스 워즈 로스트 벗 나우 앰 파운드')).status()).toBe(201);

    await openSection(page, adminSession, 'pronunciation');
    await expect(page.getByTestId('pron-pending-count')).toHaveText('2');
    const waiting = page.locator('[data-testid="pron-suggestion"][data-status="pending"]');
    await expect(waiting).toHaveCount(2);
    const first = waiting.filter({ hasText: 'That saved a wretch like me!' });
    await expect(first).toContainText('Amazing Grace — Traditional hymn');
    await expect(first).toContainText('line 2');
    await expect(first.getByTestId('pron-suggestion-shown')).toHaveText('댓 세이브드 어 레치 라이크 미!');
    await expect(first.getByTestId('pron-suggestion-text')).toHaveValue('댓 세이브드 어 렛치 라이크 미');

    // The operator may improve the text before accepting it.
    await first.getByTestId('pron-suggestion-text').fill('댓 세이브드 어 렛치 라이크 미!');
    await first.getByTestId('pron-suggestion-accept').click();
    await expect(waiting).toHaveCount(1);
    await expect(page.getByTestId('pron-pending-count')).toHaveText('1');
    await expect(corrections(page, 'pron-lines')).toHaveCount(1);
    await expect(corrections(page, 'pron-lines').getByTestId('pron-override-source')).toHaveText('That saved a wretch like me!');
    await expect(corrections(page, 'pron-lines').getByTestId('pron-override-replacement')).toHaveText('댓 세이브드 어 렛치 라이크 미!');

    // The other one is rejected: nothing changes for singers.
    await waiting.getByTestId('pron-suggestion-reject').click();
    await expect(page.getByTestId('pron-suggestions-empty')).toBeVisible();
    await expect(page.getByTestId('pron-pending-count')).toHaveText('0');
    await expect(corrections(page, 'pron-lines')).toHaveCount(1);
    const lines = ((await (await request.get(`${server.url}/api/lyrics/builtin:amazing-grace/pronunciation?target=hangul`)).json()) as { lines: Array<{ text: string; corrected: boolean }> }).lines;
    expect(lines[1]).toMatchObject({ text: '댓 세이브드 어 렛치 라이크 미!', corrected: true });
    expect(lines[2]).toMatchObject({ text: '아이 원스 워즈 로스트, 벗 나우 앰 파운드;', corrected: false });

    // Decided suggestions can be looked up.
    await page.getByTestId('pron-suggestions-filter').locator('[data-value="accepted"]').click();
    const accepted = page.locator('[data-testid="pron-suggestion"][data-status="accepted"]').filter({ hasText: 'That saved a wretch like me!' });
    await expect(accepted.first()).toBeVisible();
    await expect(accepted.first().getByTestId('pron-suggestion-accept')).toHaveCount(0);
    await page.getByTestId('pron-suggestions-filter').locator('[data-value="rejected"]').click();
    await expect(page.locator('[data-testid="pron-suggestion"][data-status="rejected"]').filter({ hasText: '아이 원스 워즈 로스트 벗 나우 앰 파운드' }).first()).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(pageErrors).toEqual([]);
  });
});
