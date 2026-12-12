import {
  defaultSetting,
  loadSetting,
  parseSetting,
  SETTING_KEYS,
  SETTINGS,
  type ParseResult,
  type SettingIssue,
  type SettingKey,
  type SettingValue,
} from '@gk/settings';
import type { Db } from '../db';

export interface SettingMeta<K extends SettingKey = SettingKey> {
  key: K;
  module: string;
  title: string;
  titleKo: string;
  description: string;
  descriptionKo: string;
  value: SettingValue<K>;
  defaultValue: SettingValue<K>;
  /** True when no valid stored value exists and the defaults are in effect. */
  usingDefault: boolean;
  /** Validation problems of the stored value (it is ignored while these exist). */
  storedIssues: SettingIssue[];
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface AuditEntry {
  id: number;
  at: string;
  actor: string;
  action: string;
  target: string;
  before: unknown;
  after: unknown;
  note: string;
}

interface CacheEntry {
  at: number;
  meta: SettingMeta;
}

export interface SettingsServiceOptions {
  /** How long a loaded value is reused. Short, so several server instances converge quickly. */
  cacheTtlMs?: number;
  now?: () => number;
  onProblem?: (message: string, detail?: unknown) => void;
}

/**
 * Stores operator settings in the database with validation, change history and safe fallbacks.
 * A broken stored value or an unreachable database never takes the service down — the built-in
 * defaults are served instead (work order §17).
 */
export class SettingsService {
  private readonly cache = new Map<SettingKey, CacheEntry>();
  private readonly ttl: number;
  private readonly now: () => number;
  private readonly onProblem: (message: string, detail?: unknown) => void;

  constructor(
    private readonly db: Db,
    options: SettingsServiceOptions = {},
  ) {
    this.ttl = options.cacheTtlMs ?? 5_000;
    this.now = options.now ?? Date.now;
    this.onProblem = options.onProblem ?? (() => undefined);
  }

  private describe<K extends SettingKey>(key: K) {
    const def = SETTINGS[key];
    return { key, module: def.module, title: def.title, titleKo: def.titleKo, description: def.description, descriptionKo: def.descriptionKo };
  }

  async getMeta<K extends SettingKey>(key: K): Promise<SettingMeta<K>> {
    const cached = this.cache.get(key);
    if (cached && this.now() - cached.at < this.ttl) return cached.meta as unknown as SettingMeta<K>;

    let raw: unknown;
    let updatedAt: string | null = null;
    let updatedBy: string | null = null;
    let reachable = true;
    try {
      const rows = await this.db.query<{ value: unknown; updated_at: Date; updated_by: string }>(
        'SELECT value, updated_at, updated_by FROM settings WHERE key = $1',
        [key],
      );
      const row = rows[0];
      if (row) {
        raw = row.value;
        updatedAt = new Date(row.updated_at).toISOString();
        updatedBy = row.updated_by;
      }
    } catch (error) {
      reachable = false;
      this.onProblem(`settings: could not read "${key}", using defaults`, error);
    }

    const loaded = loadSetting(key, raw);
    if (raw !== undefined && loaded.usedDefault) {
      this.onProblem(`settings: stored value for "${key}" is invalid, using defaults`, loaded.issues);
    }
    const meta: SettingMeta<K> = {
      ...this.describe(key),
      value: loaded.value,
      defaultValue: defaultSetting(key),
      usingDefault: loaded.usedDefault,
      storedIssues: loaded.issues,
      updatedAt,
      updatedBy,
    };
    // Do not cache a failed read for the full TTL — retry soon.
    this.cache.set(key, { at: reachable ? this.now() : this.now() - this.ttl + 1_000, meta: meta as unknown as SettingMeta });
    return meta;
  }

  async get<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
    return (await this.getMeta(key)).value;
  }

  async listMeta(): Promise<SettingMeta[]> {
    return Promise.all(SETTING_KEYS.map((key) => this.getMeta(key) as Promise<SettingMeta>));
  }

  /** Validate and store a new value. Invalid input is rejected and nothing changes. */
  async set<K extends SettingKey>(key: K, raw: unknown, actor: string, note = ''): Promise<ParseResult<SettingValue<K>>> {
    const parsed = parseSetting(key, raw);
    if (!parsed.ok) return parsed;
    const before = (await this.readRaw(key)) ?? null;
    await this.db.tx(async (tx) => {
      await tx.query(
        `INSERT INTO settings (key, value, updated_at, updated_by) VALUES ($1, $2::jsonb, now(), $3)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [key, JSON.stringify(parsed.value), actor],
      );
      await tx.query(
        `INSERT INTO audit_log (actor, action, target, before_value, after_value, note)
         VALUES ($1, 'setting.update', $2, $3::jsonb, $4::jsonb, $5)`,
        [actor, key, JSON.stringify(before), JSON.stringify(parsed.value), note],
      );
    });
    this.cache.delete(key);
    return parsed;
  }

  /** Restore one setting to its built-in default (work order §17 "기본값 복구"). */
  async reset<K extends SettingKey>(key: K, actor: string): Promise<SettingValue<K>> {
    const before = (await this.readRaw(key)) ?? null;
    await this.db.tx(async (tx) => {
      await tx.query('DELETE FROM settings WHERE key = $1', [key]);
      await tx.query(
        `INSERT INTO audit_log (actor, action, target, before_value, after_value) VALUES ($1, 'setting.reset', $2, $3::jsonb, NULL)`,
        [actor, key, JSON.stringify(before)],
      );
    });
    this.cache.delete(key);
    return defaultSetting(key);
  }

  async resetAll(actor: string): Promise<void> {
    await this.db.tx(async (tx) => {
      await tx.query('DELETE FROM settings');
      await tx.query(`INSERT INTO audit_log (actor, action, target) VALUES ($1, 'setting.reset_all', '*')`, [actor]);
    });
    this.cache.clear();
  }

  async audit(limit = 100, target?: string): Promise<AuditEntry[]> {
    const capped = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = await this.db.query<{
      id: number; at: Date; actor: string; action: string; target: string; before_value: unknown; after_value: unknown; note: string;
    }>(
      target
        ? 'SELECT * FROM audit_log WHERE target = $2 ORDER BY id DESC LIMIT $1'
        : 'SELECT * FROM audit_log ORDER BY id DESC LIMIT $1',
      target ? [capped, target] : [capped],
    );
    return rows.map((r) => ({
      id: r.id,
      at: new Date(r.at).toISOString(),
      actor: r.actor,
      action: r.action,
      target: r.target,
      before: r.before_value,
      after: r.after_value,
      note: r.note,
    }));
  }

  /** Append an audit entry for actions that are not setting changes (login, data edits …). */
  async recordAudit(actor: string, action: string, target = '', detail?: { before?: unknown; after?: unknown; note?: string }): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO audit_log (actor, action, target, before_value, after_value, note) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)`,
        [actor, action, target, JSON.stringify(detail?.before ?? null), JSON.stringify(detail?.after ?? null), detail?.note ?? ''],
      );
    } catch (error) {
      this.onProblem('settings: could not write audit entry', error);
    }
  }

  invalidate(key?: SettingKey): void {
    if (key) this.cache.delete(key);
    else this.cache.clear();
  }

  private async readRaw(key: SettingKey): Promise<unknown> {
    const rows = await this.db.query<{ value: unknown }>('SELECT value FROM settings WHERE key = $1', [key]);
    return rows[0]?.value;
  }
}
