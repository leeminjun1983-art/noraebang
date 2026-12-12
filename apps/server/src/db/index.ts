import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Db, Queryable, Row } from './types';

export type { Db, Queryable, Row } from './types';

export interface DbOptions {
  /** PostgreSQL connection string. When set, the `pg` driver is used. */
  databaseUrl?: string;
  /** Directory for the embedded database, or "memory" for a throw-away in-memory database. */
  pgliteDir?: string;
}

async function createPgDb(databaseUrl: string): Promise<Db> {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10, idleTimeoutMillis: 30_000 });
  // A pool emits 'error' for idle clients that lose their connection; without a listener Node would crash.
  pool.on('error', (error) => console.error('[db] idle client error:', error.message));
  return {
    kind: 'pg',
    async query<T extends Row>(sql: string, params: readonly unknown[] = []) {
      const result = await pool.query(sql, params as unknown[]);
      return result.rows as T[];
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async tx(fn) {
      const client = await pool.connect();
      const q: Queryable = {
        async query<T extends Row>(sql: string, params: readonly unknown[] = []) {
          const result = await client.query(sql, params as unknown[]);
          return result.rows as T[];
        },
        async exec(sql: string) {
          await client.query(sql);
        },
      };
      try {
        await client.query('BEGIN');
        const value = await fn(q);
        await client.query('COMMIT');
        return value;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

async function createPgliteDb(dir: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  let dataDir: string | undefined;
  if (dir !== 'memory') {
    dataDir = resolve(dir);
    mkdirSync(dataDir, { recursive: true });
  }
  const lite = await PGlite.create(dataDir);
  return {
    kind: 'pglite',
    async query<T extends Row>(sql: string, params: readonly unknown[] = []) {
      const result = await lite.query(sql, params as unknown[]);
      return result.rows as T[];
    },
    async exec(sql) {
      await lite.exec(sql);
    },
    async tx(fn) {
      return (await lite.transaction(async (t) => {
        const q: Queryable = {
          async query<T extends Row>(sql: string, params: readonly unknown[] = []) {
            const result = await t.query(sql, params as unknown[]);
            return result.rows as T[];
          },
          async exec(sql: string) {
            await t.exec(sql);
          },
        };
        return fn(q);
      })) as Awaited<ReturnType<typeof fn>>;
    },
    async close() {
      await lite.close();
    },
  };
}

export async function createDb(options: DbOptions): Promise<Db> {
  if (options.databaseUrl) return createPgDb(options.databaseUrl);
  return createPgliteDb(options.pgliteDir ?? 'memory');
}
