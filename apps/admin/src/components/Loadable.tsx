'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Notice, Spinner } from '@gk/ui';
import { adminApi } from '@/lib/api';
import { useTx } from '@/lib/tx';

export interface Loaded<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

/** Fetch an admin resource; `path` changes trigger a reload. */
export function useAdminData<T>(path: string): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const current = ++seq.current;
    setLoading(true);
    try {
      const next = await adminApi<T>(path);
      if (current !== seq.current) return;
      setData(next);
      setError(null);
    } catch (cause) {
      if (current !== seq.current) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (current === seq.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    void reload();
    return () => {
      seq.current += 1;
    };
  }, [reload]);

  return { data, loading, error, reload };
}

/** Standard loading / error wrapper so every section reports failures the same way. */
export function Loadable<T>({ state, children }: { state: Loaded<T>; children: (data: T) => ReactNode }) {
  const tx = useTx();
  if (state.error && !state.data) {
    return (
      <Notice tone="danger" title={tx('불러오지 못했습니다', 'Could not load')} action={<Button onClick={() => void state.reload()}>{tx('다시 시도', 'Try again')}</Button>}>
        {state.error}
      </Notice>
    );
  }
  if (!state.data) return <Spinner label={tx('불러오는 중…', 'Loading…')} />;
  return (
    <>
      {state.error ? <Notice tone="warning">{state.error}</Notice> : null}
      {children(state.data)}
    </>
  );
}

/** Longer explanations are folded, so that the state of things is what is seen first (D-144). */
const SHORT_TEXT = 70;
export function Help({ children, testId }: { children: ReactNode; testId?: string }) {
  const tx = useTx();
  return (
    <details className="mt-1 max-w-3xl text-sm text-muted" data-testid={testId}>
      <summary className="gk-focusable inline-flex min-h-11 cursor-pointer items-center rounded underline">{tx('도움말', 'Help')}</summary>
      {children}
    </details>
  );
}

export function SectionHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-bold">{title}</h1>
        {description && description.length <= SHORT_TEXT ? <p className="mt-1 max-w-3xl text-sm text-muted">{description}</p> : null}
        {description && description.length > SHORT_TEXT ? <Help>{description}</Help> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

/** Label / value list used for status summaries. */
export function Facts({ items }: { items: ReadonlyArray<{ label: string; value: ReactNode; testId?: string }> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
      {items.map((item) => (
        <div key={item.label} className="flex items-baseline justify-between gap-3 border-b border-line py-1.5">
          <dt className="text-sm text-muted">{item.label}</dt>
          <dd className="text-end font-semibold" data-testid={item.testId}>
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A titled block inside a form or panel. */
export function Group({ title, hint, children, testId }: { title: string; hint?: string; children: ReactNode; testId?: string }) {
  return (
    <section className="flex flex-col gap-3 rounded-skin-md border border-line p-3" data-testid={testId}>
      <div>
        <h3 className="font-display text-lg font-bold">{title}</h3>
        {hint ? <p className="text-sm text-muted">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}
