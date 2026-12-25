'use client';

import { createContext, useContext } from 'react';
import type { MapLane, MapSources } from '@/lib/map';

interface MapValue {
  sources: MapSources | null;
  lanes: MapLane[] | null;
  readAt: number | null;
  loading: boolean;
  reload: () => Promise<void>;
  /** D-166: asks only who works now; when that changed, all is read again. */
  askRunning: () => Promise<void>;
}
export const MapContext = createContext<MapValue>({ sources: null, lanes: null, readAt: null, loading: false, reload: async () => undefined, askRunning: async () => undefined });
export const useSiteMap = () => useContext(MapContext);
