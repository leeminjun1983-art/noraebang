import { AsyncLocalStorage } from 'node:async_hooks';
import type { Db } from '../db';

export interface ApiUsageRow {
  day: string;
  provider: string;
  endpoint: string;
  calls: number;
  units: number;
  errors: number;
}

/** D-203: which work of the site spent it. */
export interface WorkUsageRow {
  day: string;
  provider: string;
  work: string;
  /** Calls of `search.list`: YouTube allows about a hundred a day (D-202). */
  searches: number;
  /** Units of everything else, which has an allowance of its own. */
  lookups: number;
}

const working = new AsyncLocalStorage<string>();
/** Everything called in here, timers started in here included, is counted for that work. The innermost name counts. */
export const asWork = <T>(work: string, run: () => T): T => working.run(work, run);
/** A request: of a visitor, of the program on the operator's screen, or a press of the operator. */
export const workOfRequest = (url: string): string =>
  !url.startsWith('/api/admin/') ? 'visitor' : url.startsWith('/api/admin/dance/work') ? 'laptop' : 'operator';

/** The work that is going on now; empty outside of any. */
export const currentWork = (): string => working.getStore() ?? '';
/** D-210: what the site does by itself, the program on the operator's screen included. A visitor and a press of the operator are people. */
export const isProgramWork = (work: string): boolean => !['', 'other', 'visitor', 'operator'].includes(work);

/** YouTube API quota resets at midnight Pacific Time, so usage is bucketed by the Pacific date. */
export function quotaDay(nowMs: number = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(nowMs),
  );
}

const HOUR_MS = 3_600_000;
const LAST_HOURS = 2;
/** The last two hours of the provider's day: what is not used by then is lost (D-210, D-211). */
export const inLastHours = (nowMs: number): boolean => quotaDay(nowMs + LAST_HOURS * HOUR_MS) !== quotaDay(nowMs);
/** Whole hours until those last hours begin; 0 in them. */
export function hoursToLastHours(nowMs: number): number {
  let hours = 0;
  while (hours < 24 && !inLastHours(nowMs + hours * HOUR_MS)) hours += 1;
  return hours;
}

/**
 * D-202 — since 2026-06-01 YouTube counts searches apart from everything else: `search.list` has a
 * daily allowance of its own, and look-ups (charts, video details, channel lists) have another. A
 * day's searches used up says nothing about look-ups, so they are counted apart here as well.
 */
export type QuotaPool = 'search' | 'lookup';
export const poolOf = (endpoint: string): QuotaPool => (endpoint.startsWith('search.list') ? 'search' : 'lookup');

/**
 * M14 "API 사용량": counts external API calls and quota units per day so the operator can see
 * how close the service is to the provider's daily limit, and so the server can stop calling
 * before the budget is exceeded.
 */
export class ApiUsageService {
  private readonly counters = new Map<string, number>();
  private countersDay = '';
  /** Rows being written: calls are recorded without waiting for the database. */
  private readonly writing = new Set<Promise<void>>();

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
    private readonly onFailure: (error: unknown) => void = () => undefined,
  ) {}

  private rollover(): string {
    const day = quotaDay(this.now());
    if (day !== this.countersDay) {
      this.counters.clear();
      this.countersDay = day;
    }
    return day;
  }

  /** Load today's totals from the database (call once at startup). */
  async warmUp(): Promise<void> {
    const day = this.rollover();
    try {
      const rows = await this.db.query<{ provider: string; endpoint: string; units: number }>(
        'SELECT provider, endpoint, sum(units)::int AS units FROM api_usage WHERE day = $1 GROUP BY provider, endpoint',
        [day],
      );
      const totals = new Map<string, number>();
      for (const row of rows) {
        const key = `${row.provider}|${poolOf(row.endpoint)}`;
        totals.set(key, (totals.get(key) ?? 0) + row.units);
      }
      for (const [key, units] of totals) this.counters.set(key, units);
      const visitors = await this.db.query<{ provider: string; searches: number }>("SELECT provider, searches FROM api_usage_work WHERE day = $1 AND work = 'visitor'", [day]);
      for (const row of visitors) this.counters.set(`${row.provider}|visitor`, Number(row.searches));
    } catch (error) {
      this.onFailure(error);
    }
  }

  /** Units used today of one of a provider's allowances, or of both (in-memory, includes calls not yet flushed). */
  unitsToday(provider: string, pool?: QuotaPool): number {
    this.rollover();
    if (!pool) return this.unitsToday(provider, 'search') + this.unitsToday(provider, 'lookup');
    return this.counters.get(`${provider}|${pool}`) ?? 0;
  }

  /** D-210: searches visitors made today. */
  visitorSearchesToday(provider: string): number {
    this.rollover();
    return this.counters.get(`${provider}|visitor`) ?? 0;
  }

  record(provider: string, endpoint: string, units: number, ok: boolean): Promise<void> {
    const written = this.write(provider, endpoint, units, ok, working.getStore() ?? 'other').finally(() => this.writing.delete(written));
    this.writing.add(written);
    return written;
  }

  private async write(provider: string, endpoint: string, units: number, ok: boolean, work: string): Promise<void> {
    const day = this.rollover();
    const key = `${provider}|${poolOf(endpoint)}`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + units);
    if (work === 'visitor' && units > 0 && poolOf(endpoint) === 'search') this.counters.set(`${provider}|visitor`, (this.counters.get(`${provider}|visitor`) ?? 0) + 1);
    try {
      await this.db.query(
        `INSERT INTO api_usage (day, provider, endpoint, calls, units, errors) VALUES ($1, $2, $3, 1, $4, $5)
         ON CONFLICT (day, provider, endpoint) DO UPDATE
           SET calls = api_usage.calls + 1, units = api_usage.units + EXCLUDED.units, errors = api_usage.errors + EXCLUDED.errors`,
        [day, provider, endpoint, units, ok ? 0 : 1],
      );
      if (units > 0)
        await this.db.query(
          `INSERT INTO api_usage_work (day, provider, work, searches, lookups) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (day, provider, work) DO UPDATE SET searches = api_usage_work.searches + EXCLUDED.searches, lookups = api_usage_work.lookups + EXCLUDED.lookups`,
          [day, provider, work, ...(poolOf(endpoint) === 'search' ? [1, 0] : [0, units])],
        );
    } catch (error) {
      this.onFailure(error);
    }
  }

  /** Calls of one kind since the first of this month. */
  async callsThisMonth(provider: string, endpoint: string): Promise<number> {
    await this.settled();
    const rows = await this.db.query<{ calls: number }>('SELECT COALESCE(sum(calls), 0)::int AS calls FROM api_usage WHERE provider = $1 AND endpoint = $2 AND day >= $3', [provider, endpoint, `${quotaDay(this.now()).slice(0, 7)}-01`]);
    return rows[0]?.calls ?? 0;
  }

  /** Waits until every call recorded so far is in the database. */
  async settled(): Promise<void> {
    await Promise.all(this.writing);
  }

  /** D-203: the same days by the work that spent it, the most first. */
  async byWork(days = 14): Promise<WorkUsageRow[]> {
    await this.settled();
    const since = quotaDay(this.now() - (Math.max(1, Math.min(90, Math.floor(days))) - 1) * 86_400_000);
    return this.db.query<WorkUsageRow & Record<string, unknown>>('SELECT day, provider, work, searches, lookups FROM api_usage_work WHERE day >= $1 ORDER BY day DESC, searches DESC, lookups DESC, work', [since]);
  }

  async list(days = 14): Promise<ApiUsageRow[]> {
    // What was called just now is counted too, also when the database is slow to write it.
    await this.settled();
    const capped = Math.max(1, Math.min(90, Math.floor(days)));
    const since = quotaDay(this.now() - (capped - 1) * 86_400_000);
    return this.db.query<ApiUsageRow & Record<string, unknown>>(
      'SELECT day, provider, endpoint, calls, units, errors FROM api_usage WHERE day >= $1 ORDER BY day DESC, provider, endpoint',
      [since],
    );
  }
}
