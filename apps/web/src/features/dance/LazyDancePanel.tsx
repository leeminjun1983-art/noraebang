'use client';

import { Suspense, lazy, useState } from 'react';
import { Spinner } from '@gk/ui';
import { PanelBoundary } from '@/components/PanelBoundary';
import { useT } from '@/i18n/I18nProvider';

// A failed download is remembered by `lazy`, so a retry makes a new one.
const load = () => lazy(() => import('./DancePanel').then((module) => ({ default: module.DancePanel })));
let shared = load();

/**
 * The dance coach — its moves, the characters and the 3D engine — is downloaded when dance mode
 * is opened for the first time, never with the first screen (work order §3 "모바일 우선").
 * When the download fails (offline, or an old page after a new release) only this panel says so
 * and offers to try again; the video keeps playing.
 */
export function LazyDancePanel(props: { compact?: boolean; className?: string }) {
  const t = useT();
  const [Panel, setPanel] = useState(() => shared);
  return (
    <PanelBoundary
      name="dance"
      onRetry={() => {
        shared = load();
        setPanel(() => shared);
      }}
    >
      <Suspense
        fallback={
          <div className="flex justify-center p-6" data-testid="dance-loading">
            <Spinner label={t('common.loading')} />
          </div>
        }
      >
        <Panel {...props} />
      </Suspense>
    </PanelBoundary>
  );
}
