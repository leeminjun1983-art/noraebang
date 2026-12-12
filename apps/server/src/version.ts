import type { Env } from './env';

// Injected by apps/server/build.mjs (esbuild `define`). Undefined when running from source with tsx.
declare const __APP_VERSION__: string | undefined;
declare const __GIT_SHA__: string | undefined;
declare const __BUILD_TIME__: string | undefined;

export interface BuildInfo {
  version: string;
  gitSha: string;
  buildTime: string;
}

const nonEmpty = (v: string | undefined) => (typeof v === 'string' && v.length > 0 ? v : undefined);

export function getBuildInfo(env: Pick<Env, 'APP_VERSION' | 'GIT_SHA' | 'BUILD_TIME'>): BuildInfo {
  return {
    version: env.APP_VERSION ?? nonEmpty(typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : undefined) ?? '0.0.0-dev',
    gitSha: env.GIT_SHA ?? nonEmpty(typeof __GIT_SHA__ !== 'undefined' ? __GIT_SHA__ : undefined) ?? 'dev',
    buildTime: env.BUILD_TIME ?? nonEmpty(typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : undefined) ?? '',
  };
}
