import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end and screen tests run against the real production build:
 * every worker starts its own server (apps/server/dist) with an in-memory database, so tests
 * never share state. Build first with `pnpm build` (the `pnpm qa` script does this).
 *
 * External services are replaced by test doubles (see tests/support):
 *  - search uses the built-in fixture provider (SEARCH_PROVIDER=fixture);
 *  - the YouTube IFrame API script is intercepted and replaced by a fake player.
 * What still needs real services or real devices is tracked in docs/DEVICE_TESTS.md.
 */
export default defineConfig({
  testDir: './tests',
  testMatch: ['e2e/**/*.spec.ts', 'visual/**/*.spec.ts'],
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.PW_WORKERS ? Number(process.env.PW_WORKERS) : 3,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: [
    ['list'],
    ['json', { outputFile: 'reports/raw/playwright.json' }],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  use: {
    trace: 'off',
    screenshot: 'only-on-failure',
    video: 'off',
    locale: 'en-US',
    timezoneId: 'America/New_York',
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
  },
  projects: [
    {
      name: 'e2e',
      testMatch: 'e2e/**/*.spec.ts',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 800 } },
    },
    {
      name: 'visual',
      testMatch: 'visual/**/*.spec.ts',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
