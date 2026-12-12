import type { Env } from './env';

// Injected by apps/server/build.mjs (esbuild `define`). Undefined when running from source with tsx.
declare const __APP_VERSION__: string | undefined;
declare const __GIT_SHA__: string | undefined;
declare const __BUILD_TIME__: string | undefined;
declare const __SOURCE_FINGERPRINT__: string | undefined;

export interface BuildInfo {
  version: string;
  gitSha: string;
  buildTime: string;
  /** Hash of the source this build was made from ('' when running from source). */
  fingerprint: string;
}

const nonEmpty = (v: string | undefined) => (typeof v === 'string' && v.length > 0 ? v : undefined);

export function getBuildInfo(env: Pick<Env, 'APP_VERSION' | 'GIT_SHA' | 'BUILD_TIME' | 'SOURCE_FINGERPRINT'>): BuildInfo {
  return {
    version: env.APP_VERSION ?? nonEmpty(typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : undefined) ?? '0.0.0-dev',
    gitSha: env.GIT_SHA ?? nonEmpty(typeof __GIT_SHA__ !== 'undefined' ? __GIT_SHA__ : undefined) ?? 'dev',
    buildTime: env.BUILD_TIME ?? nonEmpty(typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : undefined) ?? '',
    fingerprint: env.SOURCE_FINGERPRINT ?? nonEmpty(typeof __SOURCE_FINGERPRINT__ !== 'undefined' ? __SOURCE_FINGERPRINT__ : undefined) ?? '',
  };
}
