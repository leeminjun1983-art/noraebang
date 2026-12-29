import { horizontalOverflow, openAdmin } from '../support/e2e';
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
    // D-142: the collected videos are in no menu any more; this screen links to them (D-154).
    await expect(page.getByTestId('dance-match')).toBeVisible();
    await expect(page.getByTestId('admin-sub-dance-inbox')).toHaveCount(0);
    await page.getByTestId('dance-inbox-link').click();
    await expect(page.getByTestId('dance-tabs').getByRole('tab')).toHaveText([/① 곡 확인/, /② 곡 찾은 영상/, /③ 자동으로 거른 영상/, /등록한 채널/]);
    // D-154: the motion review is one screen, without a second one beside it.
    await page.getByTestId('admin-nav-dance').click();
    await expect(page.getByTestId('dance-motion')).toBeVisible();
    await expect(page.getByTestId('admin-sub')).toHaveCount(0);
    for (const [id, name] of [['todo', '할 일'], ['settings', '설정']] as const) await expect(page.getByTestId(`motion-tab-${id}`)).toContainText(name);
    // D-188: the collected videos are under the settings, not beside the songs' own work.
    await expect(page.getByTestId('auto-scan')).toHaveCount(0);
    await page.getByTestId('motion-tab-settings').click();
    await expect(page.getByTestId('auto-scan')).toContainText('자동 스캔');
    // The address of the earlier screen, and the one of the settings.
    await page.goto('/admin/#/dance-learn');
    await expect(page.getByTestId('dance-motion')).toBeVisible();
    await page.goto('/admin/#/overview');
    await page.goto('/admin/#/dance/settings');
    await expect(page.getByTestId('dance-settings')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('the site map stays in the side menu, shows what is wrong and opens the screen it is on (D-148) [F-M14-07]', async ({ page, admin, adminSession, pageErrors }) => {
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1';
    await admin.post(`${url}/videos`, { text: 'https://youtu.be/fxdancecov1' });
    // A song nobody knows is on hold until the operator names it.
    await admin.post('/dance/work', { text: 'No Such Singer - No Such Song' });
    await admin.post('/dance/work/step', {});
    try {
      await openAdmin(page, adminSession);
      const link = page.getByTestId('admin-nav-map');
      await expect(link).toContainText('내가 볼 것');
      // Seen on every screen, also far down a long one.
      await page.goto('/admin/#/settings');
      await page.getByTestId('board-all').click();
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect(link).toBeInViewport({ ratio: 1 });
      await link.click();
      const map = page.getByTestId('site-map');
      const held = map.locator('[data-testid="map-node"][data-node="work"]');
      await expect(held).toHaveAttribute('data-tone', 'warning');
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await page.screenshot({ path: 'test-results/d148-map-1366.png', fullPage: true });
      // The problem opens the songs on hold at once.
      await held.getByTestId('map-issue').first().click();
      await expect(page.getByTestId('dance-match')).toContainText('No Such Song');
      // Dealt with: the map is read anew.
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`);
      await link.click();
      await expect(held).toHaveAttribute('data-issues', '0');
      await map.getByTestId('map-open-errors').click();
      await expect(page.getByTestId('admin-section-errors')).toBeVisible();
      await page.goBack();
      await expect(map).toBeVisible();
      await page.setViewportSize({ width: 375, height: 812 });
      await page.reload();
      await page.getByTestId('admin-tab-map').click();
      await expect(held).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: 'test-results/d148-map-375.png', fullPage: true });
      expect(pageErrors).toEqual([]);
    } finally {
      const { work } = await admin.get<{ work: { items: Array<{ id: number }> } }>('/dance/work');
      for (const { id } of work.items) await admin.delete(`/dance/work/${id}`).catch(() => undefined);
      await admin.delete(url);
    }
  });

  test('a working window opened before the last change of the program is told on the site map, on a phone too (D-201) [F-M12-93]', async ({ page, admin, adminSession, pageErrors }) => {
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAdmin(page, adminSession);
    await page.goto('/admin/#/map');
    const notice = page.getByTestId('site-map').getByTestId('old-window');
    await expect(page.getByTestId('map-reload')).toBeVisible();
    await expect(notice).toHaveCount(0);
    await admin.put('/running', { id: 'old-page', step: 'dance', name: '', build: 'before-the-change' });
    try {
      for (const [width, height] of [[1440, 900], [360, 740]] as const) {
        await page.setViewportSize({ width, height });
        await page.reload();
        await expect(notice).toContainText('새로고침하고 전원을 다시 켜');
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        await page.screenshot({ path: `test-results/d201-old-window-${width}.png` });
      }
      // D-219: one that takes up the new version by itself asks for nothing.
      await admin.put('/running', { id: 'old-page', step: 'dance', name: '', build: 'before-the-change', renews: true });
      for (const [width, height] of [[1440, 900], [360, 740]] as const) {
        await page.setViewportSize({ width, height });
        await page.reload();
        await expect(page.getByTestId('site-map').getByTestId('window-renews')).toContainText('하실 일은 없습니다');
        await expect(notice).toHaveCount(0);
        expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
        await page.screenshot({ path: `test-results/d219-renews-${width}.png` });
      }
    } finally {
      await admin.put('/running', { id: 'old-page', step: null });
    }
    expect(pageErrors).toEqual([]);
  });

  test('the mouse on the site map shows the factory; its machines name their songs and lead to them (D-164) [F-M14-07]', async ({ page, admin, adminSession, pageErrors }) => {
    await page.addInitScript(() => localStorage.setItem('gk.admin.lang', 'ko'));
    await page.setViewportSize({ width: 1366, height: 768 });
    const url = '/dance/finds/songs/fxdancekar1';
    await admin.post(`${url}/videos`, { text: 'https://youtu.be/fxdancecov1' });
    try {
      await openAdmin(page, adminSession);
      const link = page.getByTestId('admin-nav-map');
      const pop = page.getByTestId('factory-pop');
      await link.hover();
      await expect(pop).toBeVisible();
      expect(await pop.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      // The drawing never stands still, so the mouse goes to where the bin is.
      const bin = pop.getByTestId('factory-timing-waiting');
      await expect(bin).toHaveAttribute('data-count', '1');
      // D-166: a song is here and nothing works: the machine stands still and says why; then one works, then not.
      const machine = pop.getByTestId('factory-timing');
      await expect(machine).toHaveAttribute('data-state', 'stopped');
      await expect(machine).toContainText('전원');
      await expect(pop.getByTestId('factory-count')).toContainText('돌아가는 기계 없음');
      await expect(pop.getByTestId('factory-moving')).toHaveCount(0);
      await admin.put('/running', { id: 'other-window', step: 'timing', name: 'A song' });
      await expect(machine).toHaveAttribute('data-state', 'running', { timeout: 15_000 });
      await expect(pop.getByTestId('factory-count')).toHaveAttribute('data-running', '1');
      await expect(pop.getByTestId('factory-moving')).toHaveCount(1);
      // D-201: that window did not say which program it has, so it is one of before the last change.
      expect((await admin.get<{ running: Array<{ old?: boolean }> }>('/running')).running[0]?.old).toBe(true);
      await admin.put('/running', { id: 'other-window', step: null });
      await expect(machine).toHaveAttribute('data-state', 'stopped', { timeout: 15_000 });
      const box = (await bin.locator('.f-body').boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
      await expect(page.getByTestId('factory-tip')).toContainText('맞출 차례');
      await expect(pop).toBeVisible();
      await page.screenshot({ path: 'test-results/d164-factory-1366.png' });
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(page.getByTestId('match-pair')).toHaveAttribute('data-song', 'fxdancekar1');
      await expect(pop).toBeHidden();

      // Never over an open video.
      await page.goto('/admin/#/errors');
      await page.getByTestId('admin-section-errors').waitFor();
      await page.evaluate(() => {
        const frame = document.createElement('iframe');
        frame.id = 'test-video';
        frame.src = 'https://www.youtube.com/embed/x';
        document.querySelector('main')!.append(frame);
      });
      await link.hover();
      await expect(page.getByTestId('factory-blocked')).toBeVisible();
      await expect(pop).toBeHidden();
      await page.evaluate(() => document.getElementById('test-video')!.remove());
      await page.mouse.move(900, 500);
      await link.hover();
      await expect(pop).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(pop).toBeHidden();

      // Pressed: the same factory on a page of its own; on a phone the boxes say it.
      await link.click();
      await expect(page.getByTestId('site-map').getByTestId('factory')).toBeVisible();
      await expect(pop).toBeHidden();
      // D-197: a machine pressed opens: whether it runs, and its songs, which lead on.
      await page.getByTestId('site-map').getByTestId('factory-timing').click();
      const panel = page.getByTestId('machine-panel');
      await expect(panel).toHaveAttribute('data-machine', 'timing');
      await expect(panel).toHaveAttribute('data-state', 'stopped');
      await expect(panel.getByTestId('machine-waiting').locator('[data-song="fxdancekar1"] a')).toHaveAttribute('href', /dance-videos/);
      await page.screenshot({ path: 'test-results/d197-stopped-1366.png' });
      await page.goBack();
      await expect(page.getByTestId('site-map').getByTestId('factory')).toBeVisible();
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(page.getByTestId('strip-timing')).toBeVisible();
      await expect(page.getByTestId('factory')).toBeHidden();
      await expect(page.locator('[data-testid="map-node"][data-node="timing"]')).toBeVisible();
      expect(pageErrors).toEqual([]);
    } finally {
      await admin.put(`${url}/videos/fxdancecov1`, { verdict: '', offsetSec: 0, sound: '' });
      await admin.delete(url);
    }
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
