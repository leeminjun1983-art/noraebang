'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button, cn } from '@gk/ui';
import { hashFocus } from '@/lib/focus';
import { useTx } from '@/lib/tx';

export interface BoardCard {
  id: string;
  title: string;
  /** The one number or word that tells the state. */
  value: ReactNode;
  /** One short line: what it means, what to do. */
  detail?: ReactNode;
  tone?: 'success' | 'warning' | 'danger';
  content: ReactNode;
}

const TONES = { success: 'text-success', warning: 'text-warning', danger: 'text-danger' } as const;
/** "all": every block open, one below the other (kept on this device). */
const STORAGE_KEY = 'gk.admin.board';

/** A long list, scrolled inside its own box instead of making the page long. */
export const LIST_BOX = 'max-h-[26rem] overflow-y-auto overscroll-contain';

/**
 * D-144 — a screen at a glance: a row of cards with the state of each part; the pressed one opens
 * below. The parts stay in the page while closed, so what is typed or running is not lost.
 */
export function Board({ cards, initial }: { cards: readonly BoardCard[]; initial?: string }) {
  const tx = useTx();
  // The address may name the card to open (D-148).
  const [open, setOpen] = useState(() => cards.find((card) => card.id === hashFocus()[0])?.id ?? initial ?? cards[0]?.id);
  const [all, setAll] = useState(false);
  useEffect(() => {
    try {
      setAll(window.localStorage.getItem(STORAGE_KEY) === 'all');
    } catch {
      // not kept — fine
    }
  }, []);
  const toggleAll = () => {
    setAll(!all);
    try {
      window.localStorage.setItem(STORAGE_KEY, all ? 'one' : 'all');
    } catch {
      // not kept — fine
    }
  };
  const current = cards.some((card) => card.id === open) ? open : cards[0]?.id;
  return (
    <div className="flex flex-col gap-4" data-testid="board">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]">
        {cards.map((card) => {
          const shown = all || card.id === current;
          return (
            <button
              key={card.id}
              type="button"
              aria-expanded={shown}
              aria-controls={`board-${card.id}`}
              onClick={() => {
                setOpen(card.id);
                if (all) document.getElementById(`board-${card.id}`)?.scrollIntoView({ block: 'start' });
              }}
              className={cn('gk-focusable flex min-w-0 flex-col gap-0.5 rounded-skin-md border bg-surface p-3 text-start hover:bg-surface-alt', shown && !all ? 'border-primary' : 'border-line')}
              data-testid={`board-card-${card.id}`}
            >
              <span className="text-sm font-semibold text-muted">{card.title}</span>
              <span className={cn('font-display text-xl font-bold tabular-nums', card.tone && TONES[card.tone])}>{card.value}</span>
              {card.detail ? <span className="text-xs text-muted">{card.detail}</span> : null}
            </button>
          );
        })}
      </div>
      {cards.map((card) => (
        <div key={card.id} id={`board-${card.id}`} className={cn('min-w-0 scroll-mt-32 flex-col gap-4', all || card.id === current ? 'flex' : 'hidden')} data-testid={`board-panel-${card.id}`}>
          {card.content}
        </div>
      ))}
      <div>
        <Button size="sm" variant="ghost" onClick={toggleAll} data-testid="board-all">
          {all ? tx('누른 칸만 보기', 'Show only the pressed card') : tx('모두 펼치기', 'Open all')}
        </Button>
      </div>
    </div>
  );
}
