import type { Db } from '../db';
import { scrubSecrets } from '@gk/shared-types';

export interface ErrorLogInput {
  source: 'server' | 'client';
  level: 'error' | 'warn';
  module?: string;
  code?: string;
  message: string;
  context?: unknown;
}

export interface ErrorLogEntry extends Required<Omit<ErrorLogInput, 'context'>> {
  id: number;
  at: string;
  context: unknown;
  version: string;
}

const MAX_MESSAGE = 1_000;
const MAX_CONTEXT_BYTES = 4_096;
const MAX_ROWS = 5_000;

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/** Keep only JSON-safe context of bounded size; never store raw request bodies or secrets. */
export function sanitizeContext(context: unknown): unknown {
  if (context === undefined || context === null) return null;
  let json: string;
  try {
    json = JSON.stringify(context, (_key, value: unknown) => (typeof value === 'string' ? clip(scrubSecrets(value), 2_000) : value));
  } catch {
    return { note: 'context was not serializable' };
  }
  if (json === undefined) return null;
  if (Buffer.byteLength(json, 'utf8') > MAX_CONTEXT_BYTES) return { truncated: true, preview: json.slice(0, 1_000) };
  return JSON.parse(json) as unknown;
}

/**
 * M18 error log: server errors and client-reported errors, shown in the admin dashboard.
 * Recording never throws — logging must not create new failures.
 */
export class ErrorLogService {
  private writesSincePrune = 0;

  constructor(
    private readonly db: Db,
    private readonly version: string,
    private readonly onFailure: (error: unknown) => void = () => undefined,
  ) {}

  async record(input: ErrorLogInput): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO error_log (source, level, module, code, message, context, version)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
        [
          input.source,
          input.level,
          clip(input.module ?? '', 16),
          clip(input.code ?? '', 64),
          clip(scrubSecrets(input.message || '(no message)'), MAX_MESSAGE),
          JSON.stringify(sanitizeContext(input.context)),
          this.version,
        ],
      );
      if (++this.writesSincePrune >= 200) {
        this.writesSincePrune = 0;
        await this.prune();
      }
    } catch (error) {
      this.onFailure(error);
    }
  }

  async list(options: { limit?: number; source?: 'server' | 'client'; level?: 'error' | 'warn' } = {}): Promise<ErrorLogEntry[]> {
    const limit = Math.max(1, Math.min(500, Math.floor(options.limit ?? 100)));
    const where: string[] = [];
    const params: unknown[] = [limit];
    if (options.source) {
      params.push(options.source);
      where.push(`source = $${params.length}`);
    }
    if (options.level) {
      params.push(options.level);
      where.push(`level = $${params.length}`);
    }
    const rows = await this.db.query<{
      id: number; at: Date; source: 'server' | 'client'; level: 'error' | 'warn'; module: string; code: string; message: string; context: unknown; version: string;
    }>(`SELECT * FROM error_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT $1`, params);
    return rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
  }

  async stats(nowMs: number = Date.now()): Promise<{ lastHour: number; last24h: number; total: number }> {
    const rows = await this.db.query<{ last_hour: number; last_day: number; total: number }>(
      `SELECT
         count(*) FILTER (WHERE at > $1)::int AS last_hour,
         count(*) FILTER (WHERE at > $2)::int AS last_day,
         count(*)::int AS total
       FROM error_log`,
      [new Date(nowMs - 3_600_000), new Date(nowMs - 86_400_000)],
    );
    const row = rows[0];
    return { lastHour: row?.last_hour ?? 0, last24h: row?.last_day ?? 0, total: row?.total ?? 0 };
  }

  async clear(): Promise<void> {
    await this.db.query('DELETE FROM error_log');
  }

  private async prune(): Promise<void> {
    await this.db.query(
      'DELETE FROM error_log WHERE id <= (SELECT id FROM error_log ORDER BY id DESC OFFSET $1 LIMIT 1)',
      [MAX_ROWS],
    );
  }
}
