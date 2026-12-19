'use client';

import { useEffect, useRef } from 'react';
import { Icon, cn, type IconName } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { useFeature } from '@/state/config';
import { LAYOUT_HEIGHTS, usePublishedHeight } from '@/shell/layout';
import { useLyrics } from '@/state/lyrics';
import { useSearch } from '@/state/search';
import { useSession } from '@/state/session';
import { goHome } from '@/state/nav-history';
import { SEARCH_INPUT_ID, useUi, type StageTab } from '@/state/ui';

function clearSearch(): void {
  if (useSearch.getState().status !== 'idle') useSearch.getState().clear();
}

/**
 * Bottom tabs of the phone layout (work order §3.1 "하단 탭 중심의 간단한 화면"). Larger screens
 * show every panel at once, so the tabs are hidden there.
 */
export function BottomNav({ tab, withDance = false, withHome = true }: { tab: StageTab; withDance?: boolean; /** A phone remote has no home screen of its own. */ withHome?: boolean }) {
  const t = useT();
  const lang = useLocale();
  const waiting = useSession((state) => state.queue.items.length);
  const libraryOn = useFeature('favorites');
  const lyricsOn = useFeature('lyrics');
  // A quiet hint that the song on screen has lyrics (the panel is one tap away, never forced open).
  const lyricsReady = useLyrics((state) => state.status === 'ready');

  // Reserve room at the bottom of the page (and move the toasts up) while the tabs exist.
  // Its real height (two-line labels, large system text) is published for the page, toasts and lyrics.
  // Hidden (tablet and up) they measure 0px, the same as the stylesheet's value there.
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-bottom-nav', '1');
    return () => root.removeAttribute('data-bottom-nav');
  }, []);
  usePublishedHeight(navRef, LAYOUT_HEIGHTS.bottomNav);

  const items: Array<{ id: StageTab; icon: IconName; label: string; badge?: number; dot?: string }> = [
    ...(withHome ? [{ id: 'home' as const, icon: 'home' as const, label: t('nav.home') }] : []),
    { id: 'search', icon: 'search', label: t('nav.search') },
    { id: 'queue', icon: 'queue', label: t('nav.queue'), badge: waiting },
    ...(lyricsOn ? [{ id: 'lyrics' as const, icon: 'lyrics' as const, label: t('nav.lyrics'), dot: lyricsReady && tab !== 'lyrics' ? t('nav.lyrics.available') : undefined }] : []),
    ...(withDance ? [{ id: 'dance' as const, icon: 'dance' as const, label: t('nav.dance.short') }] : []),
    ...(libraryOn ? [{ id: 'library' as const, icon: 'star' as const, label: t('nav.library') }] : []),
  ];

  return (
    <nav ref={navRef} aria-label={t('nav.main')} data-testid="bottom-nav" className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface md:hidden">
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
                  // "Search" from another tab comes back to the search as it was left; pressed again it
                  // starts a new one (results cleared, the box ready to type). "Home" is the home screen (D-099).
                  const again = item.id === 'search' && active;
                  if (item.id === 'home') goHome();
                  else if (again) clearSearch();
                  else useUi.getState().show(item.id);
                  // Each tab starts at its top; the video (when there is one) stays on screen.
                  window.scrollTo({ top: 0 });
                  if (again) document.getElementById(SEARCH_INPUT_ID)?.focus({ preventScroll: true });
                }}
                className={cn('gk-focusable flex min-h-16 w-full flex-col items-center justify-center gap-0.5 px-0.5 py-1 text-xs font-semibold', active ? 'text-primary-text' : 'text-muted hover:text-fg')}
              >
                <span className="relative">
                  <Icon name={item.icon} size={24} />
                  {item.badge ? (
                    <span className="absolute -end-3 -top-1.5 min-w-5 rounded-skin-pill bg-primary px-1 text-center text-xs font-bold leading-5 text-on-primary" data-testid={`nav-${item.id}-badge`}>
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  ) : null}
                  {item.dot ? (
                    <span className="absolute -end-1.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-primary" data-testid={`nav-${item.id}-dot`}>
                      <span className="sr-only">{item.dot}</span>
                    </span>
                  ) : null}
                </span>
                {/* Up to two lines, never cut with "…": long words (German, French, Russian, Arabic) wrap,
                    hyphenated where the browser knows the language, broken anywhere as a last resort. */}
                <span className="gk-nav-label max-w-full text-center leading-tight tracking-tight" lang={lang}>
                  {item.label}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
