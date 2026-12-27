'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon, cn } from '@gk/ui';
import { adminApi } from '@/lib/api';
import type { Running } from '@gk/dance-board';
import { buildMap, countIssues, type MapSources, type MapTone } from '@/lib/map';
import { useTx } from '@/lib/tx';
import { FactoryPop } from './Factory';
import { MapContext, useSiteMap } from './map-context';

/** Read again at most this often while moving between screens, and this often by itself. */
const FRESH_MS = 15_000;
const EVERY_MS = 3 * 60_000;

/** One request for everything; when it fails, the map says that nothing could be read. */
const UNREAD: MapSources = { status: null, search: null, review: null, pronunciation: null, rooms: null, work: null, finds: null, learned: null, links: null, attempts: null, repairs: null, problems: null, visitors: null, running: null };
const readSources = (): Promise<MapSources> => adminApi<MapSources>('/map').catch(() => UNREAD);

/** D-148 — keeps the map's state for the side menu and the map itself; `active` is the open screen. */
export function SiteMapProvider({ active, children }: { active: string; children: ReactNode }) {
  const [sources, setSources] = useState<MapSources | null>(null);
  const [readAt, setReadAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const last = useRef(0);
  const live = useRef(true);
  /** Who works, as last heard. */
  const known = useRef('');
  const reload = useCallback(async () => {
    last.current = Date.now();
    setLoading(true);
    const read = await readSources();
    if (!live.current) return;
    known.current = JSON.stringify(read.running);
    setSources(read);
    setReadAt(Date.now());
    setLoading(false);
  }, []);
  const askRunning = useCallback(async () => {
    const running = await adminApi<{ running: Running[] }>('/running').then((answer) => answer.running, () => null);
    if (!live.current) return;
    const text = JSON.stringify(running);
    // Not before the map itself was read: that brings it too.
    if (known.current === '' || text === known.current) return;
    known.current = text;
    setSources((before) => before && { ...before, running });
    // A step was ended or begun: the counts have changed with it.
    void reload();
  }, [reload]);
  useEffect(() => {
    live.current = true;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, EVERY_MS);
    return () => {
      live.current = false;
      clearInterval(timer);
    };
  }, [reload]);
  // The map itself is always read anew: something was just done on the screen before it.
  useEffect(() => {
    if (active === 'map' || Date.now() - last.current > FRESH_MS) void reload();
  }, [active, reload]);
  const lanes = useMemo(() => (sources ? buildMap(sources) : null), [sources]);
  const value = useMemo(() => ({ sources, lanes, readAt, loading, reload, askRunning }), [sources, lanes, readAt, loading, reload, askRunning]);
  return <MapContext.Provider value={value}>{children}</MapContext.Provider>;
}

export const DOTS: Record<MapTone, string> = { danger: 'bg-danger', warning: 'bg-warning', primary: 'bg-primary', success: 'bg-success', neutral: 'bg-line' };

/** Always at the top of the side menu: how many things need the operator, and the map in small. The mouse on it shows the factory (D-164). */
export function SiteMapLink({ current }: { current: boolean }) {
  const tx = useTx();
  const { sources, lanes, readAt } = useSiteMap();
  const issues = lanes ? countIssues(lanes) : null;
  return (
    <FactoryPop sources={current ? null : sources} readAt={readAt}>
    <a
      href="#/map"
      aria-current={current ? 'page' : undefined}
      data-testid="admin-nav-map"
      className={cn('gk-focusable flex flex-col gap-2 rounded-skin-md border-2 bg-surface p-3 text-fg hover:bg-surface-alt', current ? 'border-primary' : 'border-line')}
    >
      <span className="flex items-center gap-2 font-display text-lg font-bold">
        <Icon name="queue" />
        {tx('전체 맵', 'Site map')}
      </span>
      {issues ? (
        <span className="flex flex-wrap gap-x-3 text-sm font-semibold" data-testid="map-summary" data-danger={issues.danger} data-warning={issues.warning}>
          {issues.danger + issues.warning === 0 ? <span className="text-success">{tx('문제 없음', 'Nothing wrong')}</span> : null}
          {issues.danger > 0 ? <span className="text-danger">{tx(`문제 ${issues.danger}`, `${issues.danger} wrong`)}</span> : null}
          {issues.warning > 0 ? <span className="text-warning">{tx(`내가 볼 것 ${issues.warning}`, `${issues.warning} for you`)}</span> : null}
        </span>
      ) : null}
      {lanes?.map((lane) => (
        <span key={lane.id} className="flex items-center justify-between gap-2 text-xs text-muted">
          {tx(...lane.title)}
          <span className="flex gap-1" aria-hidden="true">
            {lane.nodes.map((node) => (
              <span key={node.id} className={cn('h-2.5 w-2.5 rounded-full', DOTS[node.tone])} />
            ))}
          </span>
        </span>
      ))}
    </a>
    </FactoryPop>
  );
}
