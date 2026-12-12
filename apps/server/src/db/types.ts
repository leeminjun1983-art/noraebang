/**
 * Minimal database interface implemented by two drivers:
 *  - `pg`     — PostgreSQL (production)
 *  - `pglite` — embedded Postgres-compatible engine (zero-setup development, tests, tiny deployments)
 *
 * Conventions that keep both drivers identical:
 *  - JSON parameters are passed as strings and cast in SQL (`$1::jsonb`);
 *  - identity/count columns are `integer` (never bigint) so they arrive as JS numbers;
 *  - `timestamptz` columns arrive as JS `Date`.
 */
export type Row = Record<string, unknown>;

export interface Queryable {
  query<T extends Row = Row>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  /** Run several statements without parameters (migrations). */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  readonly kind: 'pg' | 'pglite';
  /** Run `fn` inside a transaction; rolls back when it throws. */
  tx<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
