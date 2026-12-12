import type { Db } from './types';

export interface Migration {
  id: string;
  sql: string;
}

/**
 * Schema migrations, applied in order and recorded in `schema_migrations`.
 * Never edit a migration that has been deployed — append a new one.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    id: '001_foundation',
    sql: `
      CREATE TABLE settings (
        key text PRIMARY KEY,
        value jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        updated_by text NOT NULL DEFAULT 'system'
      );

      CREATE TABLE audit_log (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        at timestamptz NOT NULL DEFAULT now(),
        actor text NOT NULL,
        action text NOT NULL,
        target text NOT NULL DEFAULT '',
        before_value jsonb,
        after_value jsonb,
        note text NOT NULL DEFAULT ''
      );
      CREATE INDEX audit_log_at_idx ON audit_log (at DESC);

      CREATE TABLE admin_sessions (
        token_hash text PRIMARY KEY,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        ip text NOT NULL DEFAULT '',
        user_agent text NOT NULL DEFAULT ''
      );

      CREATE TABLE error_log (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        at timestamptz NOT NULL DEFAULT now(),
        source text NOT NULL,
        level text NOT NULL,
        module text NOT NULL DEFAULT '',
        code text NOT NULL DEFAULT '',
        message text NOT NULL,
        context jsonb,
        version text NOT NULL DEFAULT ''
      );
      CREATE INDEX error_log_at_idx ON error_log (at DESC);

      CREATE TABLE api_usage (
        day text NOT NULL,
        provider text NOT NULL,
        endpoint text NOT NULL,
        calls integer NOT NULL DEFAULT 0,
        units integer NOT NULL DEFAULT 0,
        errors integer NOT NULL DEFAULT 0,
        PRIMARY KEY (day, provider, endpoint)
      );
    `,
  },
  {
    id: '002_search',
    sql: `
      -- M02: answers of the search provider, kept for a limited time (never longer than 30 days).
      CREATE TABLE search_cache (
        key text PRIMARY KEY,
        provider text NOT NULL,
        endpoint text NOT NULL,
        payload jsonb NOT NULL,
        created_at timestamptz NOT NULL,
        expires_at timestamptz NOT NULL
      );
      CREATE INDEX search_cache_expires_idx ON search_cache (expires_at);
    `,
  },
];

export async function migrate(db: Db, migrations: readonly Migration[] = MIGRATIONS): Promise<string[]> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  const done = new Set((await db.query<{ id: string }>('SELECT id FROM schema_migrations')).map((r) => r.id));
  const applied: string[] = [];
  for (const migration of migrations) {
    if (done.has(migration.id)) continue;
    // Each migration is atomic: either all of its statements apply, or none.
    try {
      await db.tx(async (tx) => {
        await tx.exec(migration.sql);
        await tx.query('INSERT INTO schema_migrations (id) VALUES ($1)', [migration.id]);
      });
    } catch (error) {
      throw new Error(`Migration ${migration.id} failed: ${(error as Error).message}`, { cause: error });
    }
    applied.push(migration.id);
  }
  return applied;
}
