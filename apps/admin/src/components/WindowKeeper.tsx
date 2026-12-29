'use client';

import { useEffect, useRef, useState } from 'react';
import { START_WITHIN_MS, type Keeper } from '@/lib/window-renewal';

const placeOf = (keeper: Keeper): string => (keeper.share?.to === 'videos' ? 'dance-videos' : 'map');

/** D-219 — what is left of a page whose program was replaced: it keeps the shared tab, and shows the newer program over the whole window. */
export function WindowKeeper({ keeper }: { keeper: Keeper }) {
  const [{ round, place }, show] = useState(() => ({ round: 1, place: placeOf(keeper) }));
  const started = useRef(false);
  useEffect(() => {
    keeper.here = () => {
      started.current = true;
    };
    keeper.renew = (share, change) => {
      // Copied: what the frame made is gone with it.
      keeper.share = { stream: share.stream, to: share.to, ends: share.ends.map((end) => ({ ...end })) };
      keeper.changes[change] = (keeper.changes[change] ?? 0) + 1;
      // Not from within the frame that is taken away.
      setTimeout(() => show((before) => ({ round: before.round + 1, place: placeOf(keeper) })), 0);
    };
  }, [keeper]);
  useEffect(() => {
    started.current = false;
    const timer = setTimeout(() => {
      if (!started.current) show((before) => ({ ...before, round: before.round + 1 }));
    }, START_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [round]);
  // Its own address each time: browsers may refuse a frame with the address of the page around it.
  return <iframe key={round} title="Noraebang Admin" src={`${window.location.pathname}?window=${round}#/${place}`} allow="autoplay; display-capture; screen-wake-lock; fullscreen; encrypted-media; picture-in-picture" className="fixed inset-0 h-full w-full border-0 bg-canvas" data-testid="window-keeper" />;
}
