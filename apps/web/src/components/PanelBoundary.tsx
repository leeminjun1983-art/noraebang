'use client';

import type { ReactNode } from 'react';
import { Button, ErrorBoundary, Notice } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { reportError } from '@/lib/report-error';

/**
 * One feature panel (search, lyrics, dance …): when it fails while rendering, only this panel
 * shows an error with a retry button. The video and the reserved songs keep going.
 * `onRetry` runs before the panel is mounted again (a lazily loaded panel downloads anew).
 */
export function PanelBoundary({ name, onRetry, children }: { name: string; onRetry?: () => void; children: ReactNode }) {
  const t = useT();
  return (
    <ErrorBoundary
      onError={(error) => reportError(error, { module: 'CORE', code: 'PANEL_RENDER_ERROR', extra: { panel: name } })}
      fallback={(_error, reset) => (
        <Notice
          tone="danger"
          title={t('error.boundary.title')}
          testId={`panel-error-${name}`}
          action={
            <Button
              onClick={() => {
                onRetry?.();
                reset();
              }}
            >
              {t('error.boundary.retry')}
            </Button>
          }
        >
          {t('error.generic')}
        </Notice>
      )}
    >
      {children}
    </ErrorBoundary>
  );
}
