import type { ModuleId } from '@gk/shared-types';
import type { z } from 'zod';

/**
 * A setting is one JSON document that the operator can edit in the admin dashboard.
 * Rules that keep the service alive when a setting is wrong (work order §17):
 *  - every schema parses `{}` into a complete default value;
 *  - stored values are re-validated on every load; invalid values fall back to the defaults;
 *  - writes are validated with the same schema and rejected with field-level messages.
 */
export interface SettingDefinition<S extends z.ZodType = z.ZodType> {
  key: string;
  module: ModuleId;
  title: string;
  titleKo: string;
  description: string;
  descriptionKo: string;
  schema: S;
}

export function defineSetting<S extends z.ZodType>(def: SettingDefinition<S>): SettingDefinition<S> {
  return def;
}

export interface SettingIssue {
  path: string;
  message: string;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; issues: SettingIssue[] };

export function parseWith<S extends z.ZodType>(schema: S, raw: unknown): ParseResult<z.output<S>> {
  const result = schema.safeParse(raw);
  if (result.success) return { ok: true, value: result.data };
  return {
    ok: false,
    issues: result.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      message: issue.message,
    })),
  };
}

export interface LoadedSetting<T> {
  value: T;
  /** True when the stored value was missing or invalid and the defaults were used instead. */
  usedDefault: boolean;
  issues: SettingIssue[];
}

/** Load a stored value without ever throwing: invalid or missing data yields the defaults. */
export function loadWith<S extends z.ZodType>(schema: S, raw: unknown): LoadedSetting<z.output<S>> {
  if (raw !== undefined && raw !== null) {
    const parsed = parseWith(schema, raw);
    if (parsed.ok) return { value: parsed.value, usedDefault: false, issues: [] };
    return { value: schema.parse({}), usedDefault: true, issues: parsed.issues };
  }
  return { value: schema.parse({}), usedDefault: true, issues: [] };
}
