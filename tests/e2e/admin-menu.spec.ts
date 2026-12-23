import { openAdmin } from '../support/e2e';
import { expect, test } from '../support/dance';

test.describe('side menu: karaoke videos, dance videos, dance motion', () => {
  test('playback test and lyrics are tabs of the karaoke video review, dance has two menus', async ({ page, adminSession, pageErrors }) => {
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await openAdmin(page, adminSession);
    await expect(page.getByTestId('admin-nav-review')).toHaveText('노래방영상검수');
    await expect(page.getByTestId('admin-nav-dance-videos')).toHaveText('안무영상검수');
    await expect(page.getByTestId('admin-nav-dance')).toHaveText('댄스모션검수');
    for (const id of ['playtest', 'lyrics', 'pronunciation']) await expect(page.getByTestId(`admin-nav-${id}`)).toHaveCount(0);

    await page.getByTestId('admin-nav-review').click();
    await expect(page.getByTestId('admin-sub').getByRole('link')).toHaveText(['영상 검수', '재생 테스트', '가사', '발음 가사']);
    for (const id of ['playtest', 'lyrics', 'pronunciation', 'review']) {
      await page.getByTestId(`admin-sub-${id}`).click();
      await expect(page.getByTestId(`admin-section-${id}`)).toBeVisible();
      await expect(page.getByTestId('admin-nav-review')).toHaveAttribute('aria-current', 'page');
    }
    // An address kept from before still opens its screen.
    await page.goto('/admin/#/lyrics');
    await expect(page.getByTestId('admin-section-lyrics')).toBeVisible();

    await page.getByTestId('admin-nav-dance-videos').click();
    // D-142: the collected videos are in no menu any more; the earlier screen links to them.
    await expect(page.getByTestId('dance-match')).toBeVisible();
    await expect(page.getByTestId('admin-sub-dance-inbox')).toHaveCount(0);
    await page.getByTestId('admin-nav-dance').click();
    await page.getByTestId('admin-sub-dance-learn').click();
    await page.getByTestId('dance-inbox-link').click();
    await expect(page.getByTestId('dance-tabs').getByRole('tab')).toHaveText([/① 곡 확인/, /② 곡 찾은 영상/, /③ 자동으로 거른 영상/, /등록한 채널/]);
    await expect(page.getByTestId('learn-auto-start')).toHaveCount(0);
    await page.getByTestId('admin-nav-dance').click();
    await expect(page.getByTestId('admin-sub').getByRole('link')).toHaveText(['동작 읽고 검사', '예전 화면·설정']);
    await expect(page.getByTestId('dance-motion')).toBeVisible();
    await page.getByTestId('admin-sub-dance-learn').click();
    await expect(page.getByTestId('dance-tabs').getByRole('tab')).toHaveText([/① 시간 맞춤/, /② 다시 볼 영상/, /검수 완료/, /익힐 차례/, /직접 익히기/, /설정/]);
    await expect(page.getByTestId('learn-auto-start')).toBeVisible();
    // Back in the first menu its own step is still open.
    await page.getByTestId('dance-tab-done').click();
    await page.goto('/admin/#/dance-inbox');
    await expect(page.getByTestId('admin-section-dance-inbox')).toBeVisible();
    await page.goto('/admin/#/dance-learn');
    await expect(page.getByTestId('dance-tab-done')).toHaveAttribute('aria-selected', 'true');
    expect(pageErrors).toEqual([]);
  });

  test('a screen shows its state in cards; the pressed one opens, nothing typed is lost (D-144) [F-M14-07]', async ({ page, adminSession, pageErrors }) => {
    await page.addInitScript(() => {
      localStorage.setItem('gk.admin.lang', 'ko');
      localStorage.setItem('gk.admin.board', localStorage.getItem('test.board') ?? 'one');
    });
    for (const [width, height] of [[1366, 768], [375, 812]] as const) {
      await page.setViewportSize({ width, height });
      await openAdmin(page, adminSession);
      for (const [section, first] of [['search', 'status'], ['review', ''], ['lyrics', 'lyrics-list'], ['pronunciation', 'pron-suggestions'], ['rooms', 'rooms-now'], ['qa', 'qa-decision'], ['settings', 'features']] as const) {
        await page.goto(`/admin/#/${section}`);
        const board = page.getByTestId('board');
        await expect(board).toBeVisible();
        // One part open at a time.
        await expect(board.locator('[data-testid^="board-panel-"]:visible')).toHaveCount(1);
        if (first) await expect(page.getByTestId(`board-panel-${first}`)).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${section} at ${width}`).toBeLessThanOrEqual(0);
        await page.screenshot({ path: `test-results/d144-${section}-${width}.png` });
      }
    }
    await page.goto('/admin/#/search');
    await page.getByTestId('board-card-preview').click();
    await page.getByTestId('preview-query').fill('아리랑');
    await page.getByTestId('board-card-playback').click();
    await expect(page.getByTestId('preview-query')).toBeHidden();
    await page.getByTestId('board-card-preview').click();
    await expect(page.getByTestId('preview-query')).toHaveValue('아리랑');
    await page.getByTestId('board-all').click();
    await expect(page.locator('[data-testid^="board-panel-"]:visible')).toHaveCount(6);
    expect(pageErrors).toEqual([]);
  });
});
