'use client';

import { Suspense, lazy } from 'react';
import { Spinner } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';

const Panel = lazy(() => import('./DancePanel').then((module) => ({ default: module.DancePanel })));

/**
 * The dance coach — its moves, the characters and the 3D engine — is downloaded when dance mode
 * is opened for the first time, never with the first screen (work order §3 "모바일 우선").
 */
export function LazyDancePanel(props: { compact?: boolean; className?: string }) {
  const t = useT();
  return (
    <Suspense
      fallback={
        <div className="flex justify-center p-6" data-testid="dance-loading">
          <Spinner label={t('common.loading')} />
        </div>
      }
    >
      <Panel {...props} />
    </Suspense>
  );
}
