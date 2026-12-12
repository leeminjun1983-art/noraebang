import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const rootPackage = JSON.parse(readFileSync(resolve(here, '../../package.json'), 'utf8'));

/**
 * The web app is a static export: plain files that the API server (apps/server) or any CDN can
 * serve. Everything dynamic comes from the API (`/api/*`) and the room WebSocket (`/ws`).
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  output: 'export',
  trailingSlash: true,
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  outputFileTracingRoot: resolve(here, '../..'),
  turbopack: { root: resolve(here, '../..') },
  // One 404 page for the whole app (there are several root layouts: one per language).
  experimental: { globalNotFound: true },
  transpilePackages: [
    '@gk/shared-types',
    '@gk/settings',
    '@gk/themes',
    '@gk/i18n',
    '@gk/ui',
    '@gk/search',
    '@gk/youtube-player',
    '@gk/queue',
    '@gk/lyrics',
    '@gk/pronunciation',
    '@gk/rooms',
    '@gk/tv-remote',
    '@gk/microphone',
    '@gk/car-mode',
    '@gk/dance-coach',
    '@gk/dance-characters',
    '@gk/advertising',
    '@gk/user-prefs',
  ],
  env: {
    NEXT_PUBLIC_APP_VERSION: process.env.APP_VERSION ?? rootPackage.version,
    // Empty = same origin (the normal single-server deployment).
    NEXT_PUBLIC_API_BASE: process.env.NEXT_PUBLIC_API_BASE ?? '',
  },
};

export default nextConfig;
