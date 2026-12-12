'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SettingIssue, SettingKey, SettingValue } from '@gk/settings';
import { isAppError } from '@gk/shared-types';
import { adminApi } from './api';

/** Same shape as the server's SettingMeta (apps/server/src/services/settings.ts). */
export interface SettingMeta<K extends SettingKey = SettingKey> {
  key: K;
  module: string;
  title: string;
  titleKo: string;
  description: string;
  descriptionKo: string;
  value: SettingValue<K>;
  defaultValue: SettingValue<K>;
  usingDefault: boolean;
  storedIssues: SettingIssue[];
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface SettingEditor<K extends SettingKey> {
  meta: SettingMeta<K> | null;
  /** The value being edited (not yet saved). */
  draft: SettingValue<K> | null;
  setDraft: (next: SettingValue<K>) => void;
  /** Shallow-merge a patch into the draft (for object-shaped settings). */
  patch: (partial: Partial<SettingValue<K>>) => void;
  dirty: boolean;
  loading: boolean;
  saving: boolean;
  /** Field-level validation problems returned by the server on the last save. */
  issues: SettingIssue[];
  error: string | null;
  savedAt: number | null;
  save: () => Promise<boolean>;
  discard: () => void;
  restoreDefault: () => Promise<boolean>;
  reload: () => Promise<void>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Load / edit / save one operator setting. Saving goes through server-side validation; when it is
 * rejected nothing changes on the server and the issues are shown next to the form.
 */
export function useSetting<K extends SettingKey>(key: K): SettingEditor<K> {
  const [meta, setMeta] = useState<SettingMeta<K> | null>(null);
  const [draft, setDraftState] = useState<SettingValue<K> | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [issues, setIssues] = useState<SettingIssue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const alive = useRef(true);

  const apply = useCallback((next: SettingMeta<K>) => {
    setMeta(next);
    setDraftState(next.value);
    setIssues([]);
    setError(null);
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const next = await adminApi<SettingMeta<K>>(`/settings/${encodeURIComponent(key)}`);
      if (alive.current) apply(next);
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [key, apply]);

  useEffect(() => {
    alive.current = true;
    void reload();
    return () => {
      alive.current = false;
    };
  }, [reload]);

  const run = useCallback(
    async (request: () => Promise<SettingMeta<K>>): Promise<boolean> => {
      setSaving(true);
      setError(null);
      setIssues([]);
      try {
        const next = await request();
        if (!alive.current) return true;
        apply(next);
        setSavedAt(Date.now());
        return true;
      } catch (cause) {
        if (!alive.current) return false;
        if (isAppError(cause) && cause.code === 'VALIDATION_FAILED' && Array.isArray(cause.details)) {
          setIssues(cause.details as SettingIssue[]);
        }
        setError(cause instanceof Error ? cause.message : String(cause));
        return false;
      } finally {
        if (alive.current) setSaving(false);
      }
    },
    [apply],
  );

  const save = useCallback(() => run(() => adminApi<SettingMeta<K>>(`/settings/${encodeURIComponent(key)}`, { method: 'PUT', body: { value: draft } })), [run, key, draft]);
  const restoreDefault = useCallback(() => run(() => adminApi<SettingMeta<K>>(`/settings/${encodeURIComponent(key)}/reset`, { method: 'POST', body: {} })), [run, key]);
  const discard = useCallback(() => {
    if (meta) apply(meta);
  }, [meta, apply]);
  const setDraft = useCallback((next: SettingValue<K>) => setDraftState(next), []);
  const patch = useCallback((partial: Partial<SettingValue<K>>) => setDraftState((current) => (current ? ({ ...(current as object), ...(partial as object) } as SettingValue<K>) : current)), []);

  const dirty = useMemo(() => meta !== null && draft !== null && !same(meta.value, draft), [meta, draft]);

  return { meta, draft, setDraft, patch, dirty, loading, saving, issues, error, savedAt, save, discard, restoreDefault, reload };
}
