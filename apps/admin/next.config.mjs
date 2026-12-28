import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const rootPackage = JSON.parse(readFileSync(resolve(here, '../../package.json'), 'utf8'));

/**
 * Admin dashboard: a static export served by the API server under /admin/.
 * All data comes from the authenticated /api/admin/* endpoints.
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  output: 'export',
  basePath: '/admin',
  trailingSlash: true,
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  outputFileTracingRoot: resolve(here, '../..'),
  turbopack: { root: resolve(here, '../..') },
  transpilePackages: [
    '@gk/shared-types',
    '@gk/settings',
    '@gk/themes',
    '@gk/i18n',
    '@gk/ui',
    '@gk/search',
    '@gk/lyrics',
    '@gk/pronunciation',
    '@gk/rooms',
    '@gk/dance-board',
    '@gk/dance-coach',
    '@gk/dance-characters',
    '@gk/advertising',
    '@gk/microphone',
    '@gk/quality-check',
    '@gk/youtube-player',
  ],
  env: {
    NEXT_PUBLIC_APP_VERSION: process.env.APP_VERSION ?? rootPackage.version,
    NEXT_PUBLIC_BUILD: process.env.SOURCE_FINGERPRINT ?? '',
    NEXT_PUBLIC_API_BASE: process.env.NEXT_PUBLIC_API_BASE ?? '',
  },
};

export default nextConfig;
