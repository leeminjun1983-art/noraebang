import { defineConfig } from 'vitest/config';

/**
 * Two test projects:
 *  - unit:        pure module logic, colocated with each package (`src/**\/*.test.ts`) + tests/unit
 *  - integration: server + database + WebSocket, in tests/integration
 * Browser-level tests (E2E / visual) are run by Playwright, see playwright.config.ts.
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['packages/*/src/**/*.test.ts', 'apps/server/src/**/*.test.ts', 'tests/unit/**/*.test.ts'],
          testTimeout: 20_000,
        },
      },
      {
        test: {
          name: 'integration',
          environment: 'node',
          include: ['tests/integration/**/*.test.ts'],
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
