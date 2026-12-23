import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { installFakeYouTube } from './fake-youtube';

export const E2E_ADMIN_PASSWORD = 'e2e-admin-password-123';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SERVER_ENTRY = resolve(ROOT, 'apps/server/dist/index.js');

export interface TestServer {
  url: string;
  port: number;
  /** Lines the server wrote to stdout / stderr (for failure diagnostics). */
  logs: string[];
  /**
   * Where this worker's server looks for the QA report. It does not exist unless a test writes
   * it, so results of a real QA run never leak into the tests.
   */
  qaReportPath: string;
}

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolvePort(port));
    });
  });
}

async function waitForHealth(url: string, child: ChildProcess, logs: string[]): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Test server exited early (code ${child.exitCode}):\n${logs.join('')}`);
    try {
      const response = await fetch(`${url}/api/health`);
      if (response.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Test server did not become healthy:\n${logs.join('')}`);
}

export interface AdminClient {
  get: <T = unknown>(path: string) => Promise<T>;
  put: <T = unknown>(path: string, body: unknown) => Promise<T>;
  post: <T = unknown>(path: string, body?: unknown) => Promise<T>;
  delete: <T = unknown>(path: string) => Promise<T>;
  /** Set one operator setting (validated by the server like the dashboard does). */
  setSetting: (key: string, value: unknown) => Promise<void>;
}

/** The session cookie of one admin login, shared by the tests of a worker. */
export interface AdminSession {
  name: string;
  value: string;
}

/**
 * Log in once through the API and return the session cookie. The login endpoint allows only ten
 * attempts a minute per address (and locks after repeated failures), so tests must not log in
 * once each: all tests of a worker come from one address.
 */
async function createAdminSession(request: APIRequestContext, baseURL: string): Promise<AdminSession> {
  const login = await request.post(`${baseURL}/api/admin/login`, { headers: { 'x-gk-csrf': '1', origin: baseURL }, data: { password: E2E_ADMIN_PASSWORD } });
  expect(login.status(), 'admin login for test setup').toBe(200);
  const cookie = (await request.storageState()).cookies.find((entry) => entry.path === '/api/admin');
  if (!cookie) throw new Error('The admin login did not set a session cookie');
  return { name: cookie.name, value: cookie.value };
}

function createAdminClient(request: APIRequestContext, baseURL: string, session: AdminSession): AdminClient {
  const headers = { 'x-gk-csrf': '1', origin: baseURL, cookie: `${session.name}=${session.value}` };
  const parse = async <T>(response: Awaited<ReturnType<APIRequestContext['get']>>): Promise<T> => {
    const text = await response.text();
    if (!response.ok()) throw new Error(`Admin API ${response.url()} failed: ${response.status()} ${text}`);
    return (text ? JSON.parse(text) : undefined) as T;
  };
  return {
    get: async (path) => parse(await request.get(`${baseURL}/api/admin${path}`, { headers })),
    put: async (path, body) => parse(await request.put(`${baseURL}/api/admin${path}`, { headers, data: body })),
    post: async (path, body = {}) => parse(await request.post(`${baseURL}/api/admin${path}`, { headers, data: body })),
    delete: async (path) => parse(await request.delete(`${baseURL}/api/admin${path}`, { headers })),
    setSetting: async (key, value) => {
      await parse(await request.put(`${baseURL}/api/admin/settings/${encodeURIComponent(key)}`, { headers, data: { value } }));
    },
  };
}

/**
 * Collect what a page reports as broken: uncaught exceptions and console errors. `label` tells
 * the pages of one test apart (a TV and several phones).
 */
export function trackPageErrors(page: Page, errors: string[], label = ''): void {
  const prefix = label ? `[${label}] ` : '';
  page.on('pageerror', (error) => errors.push(`${prefix}pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // Expected: failed HTTP responses are asserted by the tests themselves.
    if (text.startsWith('Failed to load resource')) return;
    errors.push(`${prefix}console.error: ${text}`);
  });
}

interface WorkerFixtures {
  server: TestServer;
  /** One admin login per worker (see createAdminSession). Tests that sign out must log in themselves. */
  adminSession: AdminSession;
}

interface TestFixtures {
  /** Logged-in admin API client for test setup; settings are restored to defaults afterwards. */
  admin: AdminClient;
  /** Browser console errors and uncaught exceptions seen during the test. */
  pageErrors: string[];
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  server: [
    async ({}, use, workerInfo) => {
      if (!existsSync(SERVER_ENTRY)) throw new Error('apps/server/dist/index.js is missing — run "pnpm build" before the e2e tests.');
      const port = await freePort();
      const url = `http://127.0.0.1:${port}`;
      const logs: string[] = [];
      const scratch = mkdtempSync(join(tmpdir(), 'gk-e2e-'));
      const qaReportPath = join(scratch, 'qa-report.json');
      const child = spawn(process.execPath, [SERVER_ENTRY], {
        cwd: ROOT,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          PORT: String(port),
          HOST: '127.0.0.1',
          PUBLIC_BASE_URL: url,
          PGLITE_DIR: 'memory',
          DATABASE_URL: '',
          ADMIN_PASSWORD: E2E_ADMIN_PASSWORD,
          SEARCH_PROVIDER: 'fixture',
          // Tests speak for a second visitor with an X-Forwarded-For header (a refusal needs two reporters).
          TRUST_PROXY: '1',
          // All tests of a worker come from one address; the limit itself is tested in tests/integration.
          SEARCH_RATE_LIMIT_PER_MINUTE: '5000',
          ROOM_RATE_LIMIT_PER_MINUTE: '5000',
          LYRICS_RATE_LIMIT_PER_MINUTE: '5000',
          API_RATE_LIMIT_PER_MINUTE: '50000',
          ROOM_WRONG_CODE_LIMIT: '5000',
          YOUTUBE_API_KEY: '',
          LOG_LEVEL: 'warn',
          QA_REPORT_PATH: qaReportPath,
          E2E_WORKER: String(workerInfo.workerIndex),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stdout?.on('data', (chunk: Buffer) => logs.push(chunk.toString()));
      child.stderr?.on('data', (chunk: Buffer) => logs.push(chunk.toString()));
      try {
        await waitForHealth(url, child, logs);
        await use({ url, port, logs, qaReportPath });
      } finally {
        rmSync(scratch, { recursive: true, force: true });
        child.kill('SIGTERM');
        await new Promise<void>((done) => {
          if (child.exitCode !== null) return done();
          const timer = setTimeout(() => {
            child.kill('SIGKILL');
            done();
          }, 3000);
          child.once('exit', () => {
            clearTimeout(timer);
            done();
          });
        });
      }
    },
    { scope: 'worker', timeout: 60_000 },
  ],

  adminSession: [
    async ({ playwright, server }, use) => {
      const request = await playwright.request.newContext();
      try {
        await use(await createAdminSession(request, server.url));
      } finally {
        await request.dispose();
      }
    },
    { scope: 'worker' },
  ],

  baseURL: async ({ server }, use) => {
    await use(server.url);
  },

  admin: async ({ playwright, server, adminSession }, use) => {
    const request = await playwright.request.newContext();
    const client = createAdminClient(request, server.url, adminSession);
    await use(client);
    // Leave the worker's server clean for the next test.
    await client.post('/settings/reset-all', { confirm: 'RESET' });
    await request.dispose();
  },

  pageErrors: async ({ page }, use) => {
    const errors: string[] = [];
    trackPageErrors(page, errors);
    await use(errors);
  },

  page: async ({ page, server, adminSession, playwright }, use, testInfo) => {
    await installFakeYouTube(page);
    // The tests of a worker share one server: what earlier tests played (playback reports) and
    // searched (suggestions) must not change the ranking or the suggestions of this test.
    const setup = await playwright.request.newContext();
    try {
      const client = createAdminClient(setup, server.url, adminSession);
      await client.post('/playback/clear', {});
      await client.post('/search/terms/clear', {});
    } finally {
      await setup.dispose();
    }
    const logStart = server.logs.length;
    await use(page);
    // Failure evidence (work order §19.7): keep what the server logged during the failed test.
    if (testInfo.status !== testInfo.expectedStatus) {
      const lines = server.logs.slice(logStart).join('');
      await testInfo.attach('server-log', { body: lines || '(the server logged nothing during this test)', contentType: 'text/plain' });
    }
  },
});

export { expect };

/** True when the page can be scrolled sideways (content wider than the viewport). */
export async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);
}

/**
 * Open the dashboard as the signed-in operator, using the worker's session instead of the login
 * form. Use this wherever the login itself is not what the test is about.
 */
export async function openAdmin(page: Page, session: AdminSession, path = '/admin/'): Promise<void> {
  // Test servers listen on 127.0.0.1 (see the `server` fixture); cookies do not depend on the port.
  await page.context().addCookies([{ name: session.name, value: session.value, domain: '127.0.0.1', path: '/api/admin', httpOnly: true, sameSite: 'Strict' }]);
  // Every part of a screen open, as after "모두 펼치기" (D-144); a test of the cards themselves sets "one".
  await page.addInitScript(() => localStorage.getItem('gk.admin.board') ?? localStorage.setItem('gk.admin.board', 'all'));
  await page.goto(path);
  await expect(page.getByTestId('status-server')).toBeVisible();
}

/** Log in through the dashboard's login form (a session of its own, safe to sign out of). */
export async function loginToAdmin(page: Page): Promise<void> {
  await page.goto('/admin/');
  await page.getByTestId('admin-password').fill(E2E_ADMIN_PASSWORD);
  await page.getByTestId('admin-login').click();
  await expect(page.getByTestId('status-server')).toBeVisible();
}

/**
 * The search box. A phone opens on its home screen, which has none (D-099): the search tab is
 * opened first, as a person would. Elsewhere the box is already there and nothing changes.
 */
export async function searchBox(page: Page): Promise<Locator> {
  const input = page.getByTestId('search-input');
  if (!(await input.isVisible()) && (await page.getByTestId('nav-search').isVisible())) await page.getByTestId('nav-search').click();
  return input;
}
