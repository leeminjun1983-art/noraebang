'use client';

import { useEffect } from 'react';
import { Icon, cn, type IconName } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { useFeature } from '@/state/config';
import { useSession } from '@/state/session';
import { useUi, type StageTab } from '@/state/ui';

/**
 * Bottom tabs of the phone layout (work order §3.1 "하단 탭 중심의 간단한 화면"). Larger screens
 * show every panel at once, so the tabs are hidden there.
 */
export function BottomNav() {
  const t = useT();
  const tab = useUi((state) => state.tab);
  const waiting = useSession((state) => state.queue.items.length);
  const libraryOn = useFeature('favorites');

  // Reserve room at the bottom of the page (and move the toasts up) while the tabs exist.
  useEffect(() => {
    document.documentElement.setAttribute('data-bottom-nav', '1');
    return () => document.documentElement.removeAttribute('data-bottom-nav');
  }, []);

  const items: Array<{ id: StageTab; icon: IconName; label: string; badge?: number }> = [
    { id: 'search', icon: 'search', label: t('nav.search') },
    { id: 'queue', icon: 'queue', label: t('nav.queue'), badge: waiting },
    ...(libraryOn ? [{ id: 'library' as const, icon: 'star' as const, label: t('nav.library') }] : []),
  ];

  return (
    <nav aria-label={t('nav.main')} data-testid="bottom-nav" className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface md:hidden">
      <ul className="mx-auto flex max-w-xl">
        {items.map((item) => {
          const active = item.id === tab;
          return (
            <li key={item.id} className="min-w-0 flex-1">
              <button
                type="button"
                aria-current={active ? 'page' : undefined}
                data-testid={`nav-${item.id}`}
                onClick={() => {
                  useUi.getState().show(item.id);
                  // Each tab starts at its top; the video (when there is one) stays on screen.
                  window.scrollTo({ top: 0 });
                }}
                className={cn('gk-focusable flex h-16 w-full flex-col items-center justify-center gap-0.5 px-1 text-xs font-semibold', active ? 'text-primary-text' : 'text-muted hover:text-fg')}
              >
                <span className="relative">
                  <Icon name={item.icon} size={24} />
                  {item.badge ? (
                    <span className="absolute -end-3 -top-1.5 min-w-5 rounded-skin-pill bg-primary px-1 text-center text-xs font-bold leading-5 text-on-primary" data-testid={`nav-${item.id}-badge`}>
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  ) : null}
                </span>
                <span className="max-w-full truncate">{item.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
