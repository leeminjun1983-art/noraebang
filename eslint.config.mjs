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
    files: ['apps/web/**/*.{ts,tsx}', 'packages/{ui,user-prefs,themes,i18n}/src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'zod', message: 'Browser code must not bundle the validation library — use the plain guards.' },
            { name: '@gk/settings', message: 'Use @gk/settings/public in browser code.' },
            { name: '@gk/shared-types/schemas', message: 'Schemas are server-side — use the plain guards from @gk/shared-types.' },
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
