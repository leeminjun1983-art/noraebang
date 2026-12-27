import { z } from 'zod';

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const csv = z.preprocess(
  (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v),
  z.array(z.string()),
);
const flag = z.preprocess((v) => (typeof v === 'string' ? ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()) : v), z.boolean());

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  PUBLIC_BASE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  CORS_ORIGINS: csv.default([]),
  TRUST_PROXY: flag.default(false),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z.preprocess(emptyToUndefined, z.string().optional()),
  PGLITE_DIR: z.string().default('./data/pglite'),

  ADMIN_PASSWORD: z.preprocess(emptyToUndefined, z.string().optional()),
  ADMIN_PASSWORD_HASH: z.preprocess(emptyToUndefined, z.string().optional()),

  /** Opens the read-only scan report (D-182); without it the report does not exist. */
  REPORT_KEY: z.preprocess(emptyToUndefined, z.string().trim().optional()),
  /** Opens the read-only factory status, and nothing else (D-195); without it the status does not exist. */
  STATUS_KEY: z.preprocess(emptyToUndefined, z.string().trim().optional()),

  YOUTUBE_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  SEARCH_PROVIDER: z.enum(['youtube', 'fixture']).default('youtube'),
  /** Searches (and link look-ups) one network address may make per minute. */
  SEARCH_RATE_LIMIT_PER_MINUTE: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100_000).default(30)),

  /** Lyrics one network address may load per minute (pronunciation: three quarters of it). */
  LYRICS_RATE_LIMIT_PER_MINUTE: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100_000).default(120)),
  /** All API requests of one address per minute. */
  API_RATE_LIMIT_PER_MINUTE: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100_000).default(600)),

  /** Rooms one network address may open per minute (joining: six times as many). */
  ROOM_RATE_LIMIT_PER_MINUTE: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100_000).default(10)),
  /** Wrong room codes or links one network address may try in ten minutes before it has to wait. */
  ROOM_WRONG_CODE_LIMIT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100_000).default(10)),
  /** Room connections (screens and phones) one network address may hold at the same time. */
  ROOM_CONNECTIONS_PER_ADDRESS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100_000).default(80)),

  /** The address a sleeping host is kept awake by (D-175). Set by itself on Render. */
  KEEP_AWAKE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),

  ICE_SERVERS: csv.default(['stun:stun.l.google.com:19302']),

  STATIC_WEB_DIR: z.preprocess(emptyToUndefined, z.string().optional()),
  STATIC_ADMIN_DIR: z.preprocess(emptyToUndefined, z.string().optional()),
  QA_REPORT_PATH: z.preprocess(emptyToUndefined, z.string().optional()),

  APP_VERSION: z.preprocess(emptyToUndefined, z.string().optional()),
  GIT_SHA: z.preprocess(emptyToUndefined, z.string().optional()),
  BUILD_TIME: z.preprocess(emptyToUndefined, z.string().optional()),
  SOURCE_FINGERPRINT: z.preprocess(emptyToUndefined, z.string().optional()),
});

export type Env = z.infer<typeof EnvSchema>;

export const MIN_ADMIN_PASSWORD_LENGTH = 12;
export const MIN_REPORT_KEY_LENGTH = 24;

export interface EnvLoadResult {
  env: Env;
  /** Problems that must stop a production start (work order §19.6 "필수 설정 누락"). */
  fatal: string[];
  /** Things the operator should know about but that do not stop the server. */
  warnings: string[];
}

const blank = (value: string | undefined) => value === undefined || value.trim() === '';

/**
 * Values a hosting platform already provides, used when the operator did not set ours:
 * Render gives every web service its public address and the commit it was built from.
 */
function withPlatformDefaults(source: Record<string, string | undefined>): Record<string, string | undefined> {
  return {
    ...source,
    PUBLIC_BASE_URL: blank(source.PUBLIC_BASE_URL) ? source.RENDER_EXTERNAL_URL : source.PUBLIC_BASE_URL,
    KEEP_AWAKE_URL: blank(source.KEEP_AWAKE_URL) ? source.RENDER_EXTERNAL_URL : source.KEEP_AWAKE_URL,
    GIT_SHA: blank(source.GIT_SHA) || source.GIT_SHA === 'unknown' ? (source.RENDER_GIT_COMMIT ?? source.GIT_SHA) : source.GIT_SHA,
  };
}

export function loadEnv(source: Record<string, string | undefined> = process.env): EnvLoadResult {
  const parsed = EnvSchema.safeParse(withPlatformDefaults(source));
  if (!parsed.success) {
    const fatal = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    // Return defaults so callers can still print a helpful message.
    return { env: EnvSchema.parse({}), fatal, warnings: [] };
  }
  const env = parsed.data;
  const fatal: string[] = [];
  const warnings: string[] = [];
  const production = env.NODE_ENV === 'production';

  const hasAdmin = !!env.ADMIN_PASSWORD || !!env.ADMIN_PASSWORD_HASH;
  if (env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.length < MIN_ADMIN_PASSWORD_LENGTH) {
    (production ? fatal : warnings).push(`ADMIN_PASSWORD must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters`);
  }
  if (!hasAdmin) {
    (production ? fatal : warnings).push(
      'ADMIN_PASSWORD (or ADMIN_PASSWORD_HASH) is not set — the admin dashboard is disabled',
    );
  }
  if (env.REPORT_KEY && env.REPORT_KEY.length < MIN_REPORT_KEY_LENGTH) {
    // Too easy to guess: the report stays closed, the service itself goes on.
    warnings.push(`REPORT_KEY must be at least ${MIN_REPORT_KEY_LENGTH} characters — the scan report is closed`);
    env.REPORT_KEY = undefined;
  }
  if (env.STATUS_KEY && (env.STATUS_KEY.length < MIN_REPORT_KEY_LENGTH || [env.REPORT_KEY, env.ADMIN_PASSWORD].includes(env.STATUS_KEY))) {
    // It is given to another site: it must open nothing but the status.
    warnings.push(`STATUS_KEY must be at least ${MIN_REPORT_KEY_LENGTH} characters and differ from REPORT_KEY and the admin password — the factory status is closed`);
    env.STATUS_KEY = undefined;
  }
  if (production && env.SEARCH_PROVIDER === 'fixture') {
    fatal.push('SEARCH_PROVIDER=fixture is test data and must not be used in production');
  }
  if (env.SEARCH_PROVIDER === 'youtube' && !env.YOUTUBE_API_KEY) {
    warnings.push('YOUTUBE_API_KEY is not set — song search is unavailable (users can still add songs by link)');
  }
  if (production && !env.DATABASE_URL) {
    warnings.push(`DATABASE_URL is not set — using the embedded database at ${env.PGLITE_DIR} (single instance only)`);
  }
  return { env, fatal, warnings };
}
