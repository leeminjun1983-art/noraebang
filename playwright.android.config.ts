import { defineConfig, devices } from '@playwright/test';

/**
 * The Android trial app (apps/android, D-256) on an emulator, in a room of the real site: this browser
 * is the TV. Only .github/workflows/android.yml runs it, because it needs `adb` and the built app.
 */
export default defineConfig({
  testDir: './tests/android',
  outputDir: './test-results',
  workers: 1,
  timeout: 240_000,
  expect: { timeout: 30_000 },
  reporter: 'list',
  use: { ...devices['Desktop Chrome'], locale: 'en-US', timezoneId: 'America/New_York', trace: 'off' },
});
