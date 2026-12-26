'use client';

import { useEffect, useRef, useState } from 'react';
import { AD_PROVIDERS, isExternalAdLink, pickSlotItem, resolveAdProvider, slotItems, type AdSlotId, type BuiltinPromotion } from '@gk/advertising';
import { cn, Icon } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { ConnectDialog } from '@/components/ConnectDialog';
import { useLayout } from '@/shell/layout';
import { useConfig, useFeature } from '@/state/config';

const linkClass = 'gk-focusable inline-flex min-h-11 items-center gap-1.5 rounded-skin-md border border-line bg-surface px-3 text-sm font-semibold hover:border-primary-text';

/**
 * M15 — one promotion space (work order §18). It is an ordinary block in the page flow of the
 * search panel or the queue panel: it has no fixed or absolute position, so it cannot lie over
 * the video, the lyrics or a control, and it is never part of the player. With ads switched off,
 * the slot switched off or nothing to show, it renders nothing and takes no space.
 */
export function AdSlot({ slot, className }: { slot: AdSlotId; className?: string }) {
  const t = useT();
  const locale = useLocale();
  const adsEnabled = useFeature('ads');
  const roomsOn = useFeature('rooms');
  const danceOn = useFeature('danceCoach');
  const config = useConfig((state) => state.config.ads);
  // A phone is not the TV: there the promotion of the TV screen says how to connect one.
  const phone = useLayout('phone');
  const [howOpen, setHowOpen] = useState(false);
  const available = (promotion: BuiltinPromotion) => (promotion.messageKey === 'dance' ? danceOn : roomsOn);
  const items = slotItems(config, slot, { adsEnabled, locale, available });
  const provider = resolveAdProvider(config, AD_PROVIDERS, adsEnabled && config.slots[slot]);

  // The promotions of a slot take turns. The first one is shown until the page has been open for
  // `rotateSec`; the slot is drawn again only when the turn changes (not every second). Turns are
  // counted, not measured, so a timer that fires a little early cannot skip one.
  const [turn, setTurn] = useState(0);
  const rotates = items.length > 1;
  const rotateMs = Math.max(1, config.rotateSec) * 1000;
  useEffect(() => {
    if (!rotates) return;
    const timer = window.setInterval(() => setTurn((count) => count + 1), rotateMs);
    return () => window.clearInterval(timer);
  }, [rotates, rotateMs]);
  const item = pickSlotItem(items, turn * rotateMs, config.rotateSec);

  // An external provider fills a box of its own inside the slot — only one that is part of this build and configured.
  const box = useRef<HTMLDivElement>(null);
  const providerReady = provider.status === 'ready' ? provider : null;
  const providerId = providerReady?.provider.id;
  const clientId = providerReady?.clientId;
  useEffect(() => {
    if (!providerReady || !box.current) return;
    try {
      const remove = providerReady.provider.mount(box.current, slot, { clientId: providerReady.clientId, locale });
      return typeof remove === 'function' ? remove : undefined;
    } catch {
      // A provider that fails leaves its box empty; the rest of the screen is unaffected.
      return undefined;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId, clientId, slot, locale]);

  if (!item && !providerReady) return null;

  let title = '';
  let body = '';
  let href = '';
  let linkLabel = '';
  let id = '';
  if (item?.kind === 'builtin') {
    const key = item.promotion.messageKey;
    id = item.promotion.id;
    title = t(`ads.builtin.${key}.title`);
    body = t(`ads.builtin.${key}.body`);
    if (item.promotion.href === 'tv') {
      href = `/${locale}/tv/`;
      linkLabel = t('ads.builtin.tv.link');
    }
  } else if (item) {
    id = item.promotion.id;
    title = item.promotion.title;
    body = item.promotion.body;
    href = item.promotion.linkUrl;
    linkLabel = item.promotion.linkLabel || t('ads.more');
  }
  const external = isExternalAdLink(href);

  return (
    <aside className={cn('gk-ad-slot flex flex-col gap-2 rounded-skin-md border border-dashed border-line bg-surface-alt/60 p-3', className)} aria-label={t('ads.region')} data-testid={`ad-slot-${slot}`} data-ad-slot={slot} data-ad-id={id} data-ad-kind={item?.kind ?? 'provider'}>
      {/* Always labelled, so it is never mistaken for a search result or a queue entry. */}
      <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted rtl:tracking-normal" data-testid="ad-label">
        <Icon name="info" size={14} />
        {providerReady && !item ? t('ads.label') : t('ads.promo')}
      </p>
      {item ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-48">
            <p className="font-semibold leading-snug" dir="auto" data-testid="ad-title">
              {title}
            </p>
            {body ? (
              <p className="text-sm text-muted" dir="auto" data-testid="ad-body">
                {body}
              </p>
            ) : null}
          </div>
          {item.kind === 'builtin' && item.promotion.href === 'tv' && phone ? (
            <button type="button" className={linkClass} data-testid="ad-connect" onClick={() => setHowOpen(true)}>
              {t('connect.how')}
            </button>
          ) : href ? (
            <a href={href} className={linkClass} data-testid="ad-link" {...(external ? { target: '_blank', rel: 'noopener noreferrer nofollow sponsored' } : {})}>
              {linkLabel}
              {external ? <span className="sr-only">{t('ads.newTab')}</span> : null}
            </a>
          ) : null}
        </div>
      ) : null}
      {/* Outside the promotion: its turn may end while the dialog is open. */}
      <ConnectDialog kind="tv" open={howOpen} onClose={() => setHowOpen(false)} />
      {providerReady ? <div ref={box} data-testid="ad-provider-box" data-provider={providerId} /> : null}
    </aside>
  );
}
