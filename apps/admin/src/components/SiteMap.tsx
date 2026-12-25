'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon, cn } from '@gk/ui';
import { adminApi } from '@/lib/api';
import { buildMap, countIssues, type MapLane, type MapSources, type MapTone } from '@/lib/map';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';
import { LiveBoard } from './LiveBoard';

/** Read again at most this often while moving between screens, and this often by itself. */
const FRESH_MS = 15_000;
const EVERY_MS = 3 * 60_000;

interface MapValue {
  sources: MapSources | null;
  lanes: MapLane[] | null;
  readAt: number | null;
  loading: boolean;
  reload: () => Promise<void>;
}
const MapContext = createContext<MapValue>({ sources: null, lanes: null, readAt: null, loading: false, reload: async () => undefined });
export const useSiteMap = () => useContext(MapContext);

/** One request for everything; when it fails, the map says that nothing could be read. */
const UNREAD: MapSources = { status: null, search: null, review: null, pronunciation: null, rooms: null, work: null, finds: null, learned: null, links: null, attempts: null };
const readSources = (): Promise<MapSources> => adminApi<MapSources>('/map').catch(() => UNREAD);

/** D-148 — keeps the map's state for the side menu and the map itself; `active` is the open screen. */
export function SiteMapProvider({ active, children }: { active: string; children: ReactNode }) {
  const [lanes, setLanes] = useState<MapLane[] | null>(null);
  const [read, setRead] = useState<MapSources | null>(null);
  const [readAt, setReadAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const last = useRef(0);
  const live = useRef(true);
  const reload = useCallback(async () => {
    last.current = Date.now();
    setLoading(true);
    const sources = await readSources();
    if (!live.current) return;
    setRead(sources);
    setLanes(buildMap(sources));
    setReadAt(Date.now());
    setLoading(false);
  }, []);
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
  const value = useMemo(() => ({ sources: read, lanes, readAt, loading, reload }), [read, lanes, readAt, loading, reload]);
  return <MapContext.Provider value={value}>{children}</MapContext.Provider>;
}

export const DOTS: Record<MapTone, string> = { danger: 'bg-danger', warning: 'bg-warning', primary: 'bg-primary', success: 'bg-success', neutral: 'bg-line' };

/** Always at the top of the side menu: how many things need the operator, and the map in small. */
export function SiteMapLink({ current }: { current: boolean }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const { sources, lanes, readAt } = useSiteMap();
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const turn = (to: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(to), to ? 120 : 250);
  };
  const issues = lanes ? countIssues(lanes) : null;
  return (
    <div onPointerEnter={() => turn(true)} onPointerLeave={() => turn(false)}>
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
    {open && sources ? (
      <div className="fixed bottom-3 end-3 start-64 top-[4.5rem] z-40 overflow-y-auto rounded-skin-lg border-2 border-primary bg-canvas p-4 shadow-skin-lg" data-testid="live-board-pop">
        <LiveBoard sources={sources} readAt={readAt ? formatDateTime(readAt, lang) : ''} />
      </div>
    ) : null}
    </div>
  );
}
