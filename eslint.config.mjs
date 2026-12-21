import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/.next/**',
      '**/out/**',
      '**/dist/**',
      '**/next-env.d.ts',
      'reports/**',
      'playwright-report/**',
      'test-results/**',
      'coverage/**',
      // copied from an installed package at build time
      'apps/web/public/pose/**',
      'apps/web/public/ort/**',
    ],
  },
  ...tseslint.configs.recommended,
  {
    // React rules only where React code lives (Playwright fixtures also have a `use` callback).
    files: ['apps/web/**/*.{ts,tsx}', 'apps/admin/**/*.{ts,tsx}', 'packages/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      'no-console': ['warn', { allow: ['warn', 'error', 'info'] }],
    },
  },
  {
    files: ['scripts/**/*.{mjs,ts}', 'apps/server/build.mjs', 'apps/server/src/cli/**/*.ts', '**/*.config.{js,mjs,ts}', 'tests/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // The browser bundle of the karaoke app stays free of the validation library (download size on
    // phones). Shared packages offer plain guards for the browser and strict schemas for the server.
    // Packages with a server part keep it in separate entry files (`server.ts`, `schemas.ts`,
    // `providers/`), which are the only places allowed to use it.
    files: [
      'apps/web/**/*.{ts,tsx}',
      'packages/{ui,user-prefs,themes,i18n,queue,youtube-player}/src/**/*.{ts,tsx}',
      'packages/search/src/*.ts',
    ],
    ignores: ['**/*.test.ts', 'packages/*/src/schemas.ts', 'packages/*/src/server.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'zod', message: 'Browser code must not bundle the validation library — use the plain guards.' },
            { name: '@gk/settings', message: 'Use @gk/settings/public in browser code.' },
          ],
          patterns: [
            { group: ['@gk/*/schemas', '@gk/*/server', '**/providers/*', './schemas', './server'], message: 'Server-side entry (validation schemas, external providers) — not for browser code.' },
            { group: ['node:*'], message: 'Browser code cannot use Node.js modules.' },
          ],
        },
      ],
    },
  },
  {
    // Tool configuration files that must stay CommonJS.
    files: ['**/*.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
);
