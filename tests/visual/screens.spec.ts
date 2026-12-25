import type { Page } from '@playwright/test';
import { SKIN_IDS } from '@gk/themes';
import { expect, openAdmin, searchBox, test, type AdminClient } from '../support/e2e';
import { finishFakeVideo, presetFakeYouTube } from '../support/fake-youtube';
import { auditLayout, captureScreen, hasVisibleFocus, PLAYER_EMBED, SCREEN_COMBINATIONS, useSkin, VIEWPORT_NAMES, VIEWPORTS, type ViewportName } from '../support/layout';
import { pauseSong, seekTo, videoIdOf } from '../support/stage';

/**
 * Screen checks (work order §19.4): every screen is opened at phone, tablet, PC and TV size,
 * in every language (default skin) and in every skin (Korean), and audited for sideways
 * scrolling, clipped or covered content, text contrast and touch target size.
 * Screenshots are kept in reports/screens/ as evidence.
 */

interface Screen {
  id: string;
  /** Path below /{locale}. */
  path: string;
  /** Bring the screen into the state to check; returns the selector to audit (or nothing = page). */
  open?: (page: Page) => Promise<string | void>;
  ready: string;
  /** Data the screen needs on the server (as the operator); returns how to remove it again. */
  prepare?: (admin: AdminClient, page: Page) => Promise<() => Promise<void>>;
}

const dialog = (opener: string, id: string) => async (page: Page) => {
  await page.getByTestId(opener).click();
  await expect(page.getByTestId(id)).toBeVisible();
  return `[data-testid="${id}"]`;
};

const isPhoneLayout = (page: Page) => page.getByTestId('bottom-nav').isVisible();

async function searchFor(page: Page, query: string): Promise<void> {
  await (await searchBox(page)).fill(query);
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', query);
}

/** Notifications disappear by themselves; wait so that they are not part of the audited screen. */
const toastsGone = (page: Page) => expect(page.getByTestId('toast')).toHaveCount(0);

/** One song on screen and three more reserved. */
async function startSinging(page: Page): Promise<void> {
  await searchFor(page, 'arirang');
  const results = page.getByTestId('search-result');
  await results.nth(0).getByTestId('play-now').click();
  await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
  for (const index of [1, 2, 3]) await results.nth(index).getByTestId('reserve').click();
  await expect(page.getByTestId('queue-count')).toHaveAttribute('data-count', '3');
  await toastsGone(page);
}

/** The switch of the side column: tablets list search / library / lyrics, wide screens search / library. */
const sideSwitch = async (page: Page) => page.getByTestId((await page.getByTestId('side-switch').isVisible()) ? 'side-switch' : 'browse-switch');

/** Bring the lyrics on screen: a tab on phones, a view of the side column on tablets, always there on wide screens. */
async function showLyrics(page: Page): Promise<void> {
  if (await isPhoneLayout(page)) await page.getByTestId('nav-lyrics').click();
  else if (await page.getByTestId('side-switch').isVisible()) await page.getByTestId('side-switch').locator('[data-value="lyrics"]').click();
  await expect(page.getByTestId('lyrics-panel')).toBeVisible();
}

/** A song with built-in lyrics on screen, original words and Latin-letter pronunciation together. */
async function singWithLyrics(page: Page): Promise<void> {
  await startSinging(page);
  await showLyrics(page);
  await expect(page.getByTestId('lyrics-panel')).toHaveAttribute('data-status', 'ready');
  await page.getByTestId('lyrics-mode').locator('[data-value="both"]').click();
  await page.getByTestId('lyrics-target').locator('[data-value="latin"]').click();
  await expect(page.getByTestId('lyrics-line-pron').first()).toBeVisible();
}

/** Words written for these checks (the operator's own work), one line every three seconds. */
const TIMED_SONG = { query: '별빛 정류장', title: '별빛 정류장 - 하늘소리 (노래방 반주)' };
const TIMED_LINES = ['별빛이 내리는 정류장에서', '마지막 버스를 기다려요', '주머니 속 작은 손난로처럼', '그대 이름을 꼭 쥐고서', '창밖으로 번지는 불빛들이', '우리 이야기를 싣고 가요', '내일은 조금 더 가까워질까', '같은 노래를 흥얼거리며'];

/**
 * The same screen is opened once per language and skin against one server. What the player reports
 * must not accumulate there, or the video of the first round would be listed as "cannot be played
 * here" (no play button) in the next one. Reporting itself is covered in tests/e2e/playable.spec.ts.
 */
async function withoutPlaybackReports(page: Page): Promise<void> {
  await page.route('**/api/playback', (route) => route.fulfill({ status: 204, body: '' }));
}

async function playFromPlayerTests(page: Page, videoId: string): Promise<void> {
  await withoutPlaybackReports(page);
  await searchFor(page, 'player test');
  await page.locator(`[data-testid="search-result"][data-video-id="${videoId}"]`).getByTestId('play-now').click();
}

const SCREENS: Screen[] = [
  { id: 'home', path: '/', ready: 'app-header' },
  {
    id: 'search-results',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await searchFor(page, 'arirang');
      await expect(page.getByTestId('search-result')).toHaveCount(8);
    },
  },
  { id: 'playing', path: '/', ready: 'app-header', open: startSinging },
  {
    id: 'queue',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await startSinging(page);
      if (await isPhoneLayout(page)) await page.getByTestId('nav-queue').click();
      await page.getByTestId('queue-clear').click();
      await expect(page.getByTestId('queue-clear-confirm')).toBeVisible();
    },
  },
  {
    id: 'library',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await searchFor(page, 'arirang');
      for (const index of [0, 1]) await page.getByTestId('search-result').nth(index).getByTestId('favorite-toggle').click();
      if (await isPhoneLayout(page)) await page.getByTestId('nav-library').click();
      else await (await sideSwitch(page)).locator('[data-value="library"]').click();
      await expect(page.getByTestId('library-song')).toHaveCount(2);
      await toastsGone(page);
    },
  },
  {
    id: 'finished',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await searchFor(page, 'arirang');
      await page.getByTestId('search-result').first().getByTestId('play-now').click();
      await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
      await finishFakeVideo(page);
      await expect(page.getByTestId('player-finished')).toBeVisible();
    },
  },
  {
    id: 'player-error',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await playFromPlayerTests(page, 'ERR100notfd');
      // Keep the notice on screen: without this the song is skipped after a countdown.
      await page.getByTestId('player-error-stay').click();
      await expect(page.getByTestId('player-error-countdown')).toHaveCount(0);
    },
  },
  {
    id: 'autoplay-blocked',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await playFromPlayerTests(page, 'BLOCKEDauto');
      await expect(page.getByTestId('autoplay-blocked')).toBeVisible();
    },
  },
  { id: 'lyrics', path: '/', ready: 'app-header', open: singWithLyrics },
  {
    // Timed lyrics: sync controls in the toolbar and a marked line in the middle of the list.
    id: 'lyrics-synced',
    path: '/',
    ready: 'app-header',
    prepare: async (admin, page) => {
      const videoId = await videoIdOf(page, TIMED_SONG.query, TIMED_SONG.title);
      const created = await admin.post<{ id: string }>('/lyrics', {
        title: '별빛 정류장',
        artist: '하늘소리',
        language: 'ko',
        lrc: TIMED_LINES.map((text, index) => `[00:${String(2 + index * 3).padStart(2, '0')}.00]${text}`).join('\n'),
        videoIds: [videoId],
        rights: 'own-work',
        attribution: 'Words written for the automated tests',
        rightsConfirmed: true,
      });
      return async () => {
        await admin.delete(`/lyrics/${created.id}`);
      };
    },
    open: async (page) => {
      await searchFor(page, TIMED_SONG.query);
      await page.getByTestId('search-result').filter({ hasText: TIMED_SONG.title }).first().getByTestId('play-now').click();
      await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
      await showLyrics(page);
      await expect(page.getByTestId('lyrics-panel')).toHaveAttribute('data-synced', 'true');
      await page.getByTestId('lyrics-target').locator('[data-value="latin"]').click();
      await expect(page.getByTestId('lyrics-line-pron').first()).toBeVisible();
      if (await isPhoneLayout(page)) await page.getByTestId('lyrics-offset-later').click();
      await pauseSong(page);
      await seekTo(page, 12.5);
      await expect(page.getByTestId('lyrics-lines')).toHaveAttribute('data-active-index', '3');
      await toastsGone(page);
    },
  },
  {
    id: 'lyrics-none',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await searchFor(page, 'neon skyline');
      // An official video: no registered lyrics and none in the picture.
      await page.locator('[data-testid="search-result"][data-kind="official_mv"]').first().getByTestId('play-now').click();
      await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
      await showLyrics(page);
      await expect(page.getByTestId('lyrics-none')).toBeVisible();
    },
  },
  {
    // A backing video without registered lyrics: the words are in the picture.
    id: 'lyrics-in-video',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await searchFor(page, 'neon skyline');
      await page.locator('[data-testid="search-result"][data-kind="karaoke"]').first().getByTestId('play-now').click();
      await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
      await showLyrics(page);
      await expect(page.getByTestId('lyrics-in-video')).toBeVisible();
    },
  },
  {
    // The player refused the video: playable alternatives in the notice, the refused card marked in the list.
    id: 'player-alternatives',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await withoutPlaybackReports(page);
      await searchFor(page, 'quartz harbor');
      await page.locator('[data-testid="search-result"][data-video-id="ERR150lantn"]').getByTestId('play-now').click();
      await expect(page.getByTestId('player-alternative')).toHaveCount(3);
      await expect(page.locator('[data-testid="search-result"][data-video-id="ERR150lantn"]')).toHaveAttribute('data-playback', 'blocked');
    },
  },
  {
    // Videos only guessed from their channel: marked, but still playable (long badge + note in every language).
    id: 'search-maybe-blocked',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await page.route('**/api/search?*', async (route) => {
        const response = await route.fetch();
        const body = (await response.json()) as { results?: Array<{ videoId: string; playback?: string; trusted?: boolean }> };
        for (const video of body.results ?? []) {
          if (video.videoId.startsWith('ERR')) Object.assign(video, { playback: 'suspect', trusted: false });
        }
        await route.fulfill({ response, json: body });
      });
      await searchFor(page, 'quartz harbor');
      await expect(page.getByTestId('song-suspect')).toHaveCount(2);
      await expect(page.locator('[data-testid="search-result"][data-video-id="ERR150lantn"]').getByTestId('play-now')).toBeVisible();
    },
  },
  {
    // The song is being sung on YouTube itself: notice with the time left and its three actions.
    id: 'player-on-youtube',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await withoutPlaybackReports(page);
      await page.context().route('https://www.youtube.com/watch**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>YouTube</title>' }));
      await searchFor(page, 'quartz harbor');
      await page.locator('[data-testid="search-result"][data-video-id="ERR150lantn"]').getByTestId('play-now').click();
      const [tab] = await Promise.all([page.context().waitForEvent('page'), page.getByTestId('player-error-open').click()]);
      await tab.close();
      await expect(page.getByTestId('player-external-remaining')).toBeVisible();
    },
  },
  {
    id: 'search-suggestions',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      // Searched twice by earlier visitors → offered to everybody, whatever the country.
      for (let i = 0; i < 2; i += 1) await page.request.get('/api/search?q=neon%20skyline&country=US');
      await (await searchBox(page)).click();
      await (await searchBox(page)).pressSequentially('ne', { delay: 30 });
      await expect(page.getByTestId('search-suggestion').first()).toBeVisible();
      // An open list lies over the page like a menu: the box and its list are what is checked.
      return '[data-testid="search-form"]';
    },
  },
  {
    // Japanese lyrics: readings above the words (furigana) and a pronunciation line below them.
    id: 'lyrics-furigana',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await searchFor(page, 'さくらさくら');
      await page.getByTestId('search-result').filter({ hasText: '【カラオケ】さくらさくら / 日本古謡' }).first().getByTestId('play-now').click();
      await expect(page.getByTestId('player-status')).toHaveAttribute('data-status', 'playing');
      await showLyrics(page);
      await expect(page.getByTestId('lyrics-panel')).toHaveAttribute('data-status', 'ready');
      await page.getByTestId('lyrics-mode').locator('[data-value="both"]').click();
      await expect(page.getByTestId('lyrics-lines').locator('rt').first()).toBeVisible();
      // A Japanese reader needs no pronunciation line under Japanese lyrics; every other language gets one.
      const lang = await page.locator('html').getAttribute('lang');
      if (lang !== 'ja') await expect(page.getByTestId('lyrics-line-pron').first()).toBeVisible();
      await toastsGone(page);
    },
  },
  {
    id: 'lyrics-settings',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await singWithLyrics(page);
      return dialog('lyrics-settings-open', 'lyrics-settings')(page);
    },
  },
  {
    id: 'lyrics-suggest',
    path: '/',
    ready: 'app-header',
    open: async (page) => {
      await singWithLyrics(page);
      return dialog('pron-suggest-open', 'suggest-dialog')(page);
    },
  },
  { id: 'settings', path: '/', ready: 'app-header', open: dialog('open-settings', 'settings-dialog') },
  { id: 'language', path: '/', ready: 'app-header', open: dialog('open-language', 'language-dialog') },
  { id: 'not-found', path: '/no-such-page/', ready: 'not-found' },
];

for (const viewport of VIEWPORT_NAMES) {
  test.describe(`screens at ${viewport} size`, () => {
    test.use({ viewport: VIEWPORTS[viewport], hasTouch: viewport === 'phone' || viewport === 'tablet' });

    for (const screen of SCREENS) {
      test(`"${screen.id}" has no layout problems in any language or skin (${viewport}) [F-M16-06][F-M11-05]`, async ({ page, admin }, testInfo) => {
        test.slow();
        // Songs keep playing while a screen is checked (the test double's default is 8 seconds).
        await presetFakeYouTube(page, { defaultDuration: 3600 });
        const problems: string[] = [];
        let cleanup: (() => Promise<void>) | undefined;
        try {
          for (const { locale, skin } of SCREEN_COMBINATIONS) {
            await page.goto(`/${locale}/`);
            // Cleared where the app does not run: the song of the round before goes on in the page above,
            // and what it writes after the clearing (a refused video) would change this round.
            await page.goto('/api/health');
            await useSkin(page, skin);
            await page.goto(`/${locale}${screen.path}`);
            await expect(page.getByTestId(screen.ready)).toBeVisible();
            await expect(page.locator('html')).toHaveAttribute('data-skin', skin);
            if (screen.prepare && !cleanup) cleanup = await screen.prepare(admin, page);
            const root = (await screen.open?.(page)) ?? undefined;
            await captureScreen(page, testInfo, viewport, `${screen.id}.${locale}.${skin}`);
            const found = await auditLayout(page, { root, touch: viewport === 'phone' || viewport === 'tablet', ignore: [PLAYER_EMBED] });
            for (const problem of found) problems.push(`[${locale} · ${skin}] ${problem.kind}: ${problem.detail}`);
          }
        } finally {
          await cleanup?.();
        }
        expect(problems, problems.join('\n')).toEqual([]);
      });
    }
  });
}

const ADMIN_SECTIONS = ['overview', 'map', 'features', 'search', 'review', 'playtest', 'lyrics', 'pronunciation', 'dance-videos', 'dance-inbox', 'dance', 'dance/settings', 'dance-songs', 'rooms', 'skins', 'qa', 'errors', 'usage', 'audit', 'settings'];

for (const viewport of ['phone', 'tablet', 'pc'] as ViewportName[]) {
  test.describe(`admin screens at ${viewport} size`, () => {
    test.use({ viewport: VIEWPORTS[viewport], hasTouch: viewport !== 'pc' });

    test(`the dashboard has no layout problems in Korean or English (${viewport}) [F-M16-06][F-M14-07]`, async ({ page, request, server, adminSession }, testInfo) => {
      test.slow();
      // A room is open, so the room list is checked with an entry in it.
      const opened = await request.post(`${server.url}/api/rooms`, { data: { name: 'Screen', device: 'screen' }, headers: { origin: server.url } });
      expect(opened.status()).toBe(201);
      const problems: string[] = [];
      const touch = viewport !== 'pc';
      const languages = ['ko', 'en'];
      const useLanguage = async (lang: string): Promise<void> => {
        await page.evaluate((value) => localStorage.setItem('gk.admin.lang', value), lang);
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
      };

      // The sign-in screen: this browser has no session yet.
      await page.goto('/admin/');
      for (const lang of languages) {
        await useLanguage(lang);
        await expect(page.getByTestId('admin-login-form')).toBeVisible();
        await captureScreen(page, testInfo, viewport, `admin-login.${lang}`);
        for (const problem of await auditLayout(page, { touch })) problems.push(`[login · ${lang}] ${problem.kind}: ${problem.detail}`);
      }

      // The dashboard, with the session this worker's tests share (signing in is tested in tests/e2e/admin.spec.ts).
      await openAdmin(page, adminSession);
      for (const lang of languages) {
        await useLanguage(lang);
        for (const section of ADMIN_SECTIONS) {
          // From another screen: an address is read when its screen opens.
          if (section.includes('/')) await page.goto('/admin/#/overview');
          await page.goto(`/admin/#/${section}`);
          const shown = page.getByTestId(`admin-section-${section.split('/')[0]}`);
          await expect(shown).toBeVisible();
          // Wait for the section's data instead of auditing a spinner.
          await expect(shown.locator('[role="status"]')).toHaveCount(0);
          await captureScreen(page, testInfo, viewport, `admin-${section.replace('/', '-')}.${lang}`);
          for (const problem of await auditLayout(page, { touch })) problems.push(`[${section} · ${lang}] ${problem.kind}: ${problem.detail}`);
        }
      }
      expect(problems, problems.join('\n')).toEqual([]);
    });
  });
}

test.describe('keyboard focus', () => {
  test('focused controls are clearly marked in every skin [F-M11-02]', async ({ page }) => {
    for (const skin of SKIN_IDS) {
      await page.goto('/en/');
      await useSkin(page, skin);
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-skin', skin);
      for (const id of ['open-language', 'open-settings']) {
        expect(await hasVisibleFocus(page, `[data-testid="${id}"]`), `${id} in ${skin}`).toBe(true);
      }
    }
  });
});
