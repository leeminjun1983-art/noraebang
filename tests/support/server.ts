import { randomBytes } from 'node:crypto';
import { buildApp, type BuildAppOptions, type FastifyInstance, type InjectOptions, type LightMyRequestResponse } from '../../apps/server/src/app';
import type { ServerContext } from '../../apps/server/src/context';
import { createDb, type Db } from '../../apps/server/src/db';
import { migrate } from '../../apps/server/src/db/migrations';
import { loadEnv, type Env } from '../../apps/server/src/env';

export const TEST_ADMIN_PASSWORD = 'correct-horse-battery-staple';

export interface TestServer {
  app: FastifyInstance;
  ctx: ServerContext;
  db: Db;
  env: Env;
  /** Log in as admin and return a request helper that sends the session cookie + CSRF header. */
  admin(options?: { fresh?: boolean }): Promise<(options: InjectOptions) => Promise<LightMyRequestResponse>>;
  close(): Promise<void>;
}

export interface TestServerOptions {
  env?: Record<string, string | undefined>;
  app?: Partial<Omit<BuildAppOptions, 'env' | 'db'>>;
  /** Reuse an existing database (e.g. to simulate a server restart). */
  db?: Db;
}

/**
 * When TEST_DATABASE_URL is set the whole integration suite runs against real PostgreSQL
 * (each test server gets its own schema, dropped on close). Otherwise the embedded engine is used.
 */
async function createIsolatedPgDb(baseUrl: string): Promise<{ db: Db; drop: () => Promise<void> }> {
  const schema = `t_${randomBytes(6).toString('hex')}`;
  const adminDb = await createDb({ databaseUrl: baseUrl });
  await adminDb.exec(`CREATE SCHEMA "${schema}"`);
  const url = new URL(baseUrl);
  url.searchParams.set('options', `-c search_path=${schema}`);
  const db = await createDb({ databaseUrl: url.toString() });
  return {
    db,
    async drop() {
      await db.close();
      await adminDb.exec(`DROP SCHEMA "${schema}" CASCADE`);
      await adminDb.close();
    },
  };
}

/** In-process server with a throw-away database. Nothing listens on a port unless a test asks. */
export async function createTestServer(options: TestServerOptions = {}): Promise<TestServer> {
  const { env, fatal } = loadEnv({
    NODE_ENV: 'test',
    PGLITE_DIR: 'memory',
    ADMIN_PASSWORD: TEST_ADMIN_PASSWORD,
    SEARCH_PROVIDER: 'fixture',
    // Point at directories that do not exist so tests never depend on a previous build.
    STATIC_WEB_DIR: '/nonexistent/web',
    STATIC_ADMIN_DIR: '/nonexistent/admin',
    ...options.env,
  });
  if (fatal.length > 0) throw new Error(`Invalid test env: ${fatal.join('; ')}`);
  const ownsDb = !options.db;
  let dropPg: (() => Promise<void>) | null = null;
  let db: Db;
  if (options.db) {
    db = options.db;
  } else if (process.env.TEST_DATABASE_URL) {
    const isolated = await createIsolatedPgDb(process.env.TEST_DATABASE_URL);
    db = isolated.db;
    dropPg = isolated.drop;
  } else {
    db = await createDb({ pgliteDir: 'memory' });
  }
  await migrate(db);
  const { app, ctx } = await buildApp({ env, db, logger: false, rateLimitMax: 100_000, settingsCacheTtlMs: 0, ...options.app });
  await app.ready();
  let adminCookie: string | null = null;

  return {
    app,
    ctx,
    db,
    env,
    /**
     * A logged-in admin request helper. The session is created once per test server and reused
     * (the login endpoint is rate limited); pass `{ fresh: true }` to force a new login.
     */
    async admin(options: { fresh?: boolean } = {}) {
      if (!adminCookie || options.fresh) {
        const login = await app.inject({
          method: 'POST',
          url: '/api/admin/login',
          headers: { 'x-gk-csrf': '1' },
          payload: { password: env.ADMIN_PASSWORD ?? TEST_ADMIN_PASSWORD },
        });
        if (login.statusCode !== 200) throw new Error(`admin login failed: ${login.statusCode} ${login.body}`);
        const cookie = login.cookies.find((c) => c.name === 'gk_admin');
        if (!cookie) throw new Error('admin login did not set a cookie');
        adminCookie = cookie.value;
      }
      const value = adminCookie;
      return (request: InjectOptions) =>
        app.inject({
          ...request,
          headers: { 'x-gk-csrf': '1', ...(request.headers as Record<string, string> | undefined) },
          cookies: { gk_admin: value, ...(request.cookies ?? {}) },
        });
    },
    async close() {
      await app.close();
      if (dropPg) await dropPg();
      else if (ownsDb) await db.close();
    },
  };
}
