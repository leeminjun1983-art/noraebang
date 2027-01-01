'use client';

import { cn } from '@gk/ui';
import { PARTS, factoryLine, type PartId, type PartState, type Product } from '@/lib/board';
import type { MapSources } from '@/lib/map';
import { useTx } from '@/lib/tx';

const NAMES: Record<PartId, [string, string]> = { karaoke: ['노래방 영상', 'Karaoke video'], mv: ['뮤직비디오', 'Music video'], dance: ['검수된 춤', 'Checked dance'] };
const STATES: Record<PartState, { mark: string; ink: string; text: [string, string] }> = {
  ok: { mark: '✓', ink: 'text-success', text: ['있음', 'there'] },
  weak: { mark: '!', ink: 'text-warning', text: ['약함', 'weak'] },
  missing: { mark: '✕', ink: 'text-danger', text: ['없음', 'missing'] },
};

/** D-245: a finished set does without its music video: one that is not there yet is no fault. */
const LATER = { mark: '–', ink: 'text-muted', text: ['나중에 붙음', 'added later'] as [string, string] };

function Row({ product }: { product: Product }) {
  const tx = useTx();
  return (
    <li>
      <a href={product.href} className="gk-focusable flex min-h-11 flex-col justify-center gap-1 rounded-skin-sm px-3 py-2 hover:bg-surface-alt" data-testid="store-song" data-song={product.id}>
        <span className="break-words text-sm font-semibold" translate="no">{product.name}</span>
        <span className="flex flex-wrap gap-x-3 text-xs">
          {PARTS.map((part) => {
            const state = part === 'mv' && product.film ? LATER : STATES[product.parts[part]];
            return (
              <span key={part} className={cn('font-semibold', state.ink)} data-part={part} data-state={product.parts[part]}>
                <span aria-hidden="true">{state.mark}</span> {tx(...NAMES[part])}
                <span className="sr-only"> {tx(...state.text)}</span>
              </span>
            );
          })}
        </span>
        {product.faults.length > 0 ? <span className="text-sm text-warning">{product.faults.map((fault) => tx(...fault.text)).join(' · ')}{product.shown ? <span className="text-muted">{tx(' · 손님에게는 보이는 중', ' · visitors have it')}</span> : null}</span> : null}
      </a>
    </li>
  );
}

/** D-193 — 제품 창고와 검수 대상 창고: the songs that left the line, whole sets and those with something missing or weak. */
export function Stores({ sources }: { sources: MapSources }) {
  const tx = useTx();
  const line = factoryLine(sources);
  if (!line) return null;
  const stores = [
    { id: 'products', title: tx('제품 창고', 'Finished sets'), songs: line.products, edge: 'border-success', none: tx('아직 완성된 세트가 없습니다. 노래방 영상과 검수된 춤이 갖춰지면 들어옵니다. 뮤직비디오는 나중에 붙습니다.', 'No whole set yet. A song comes in with its karaoke video and checked dance; the music video is added later.') },
    { id: 'review', title: tx('검수 대상 창고', 'To be looked at'), songs: line.review, edge: line.review.length > 0 ? 'border-warning' : 'border-line', none: tx('검수할 것이 없습니다.', 'Nothing to look at.') },
  ];
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      {stores.map(({ id, title, songs, edge, none }) => (
        <section key={id} aria-label={title} className={cn('min-w-0 rounded-skin-md border-2 p-3', edge)} data-testid={`store-${id}`} data-count={songs.length}>
          <h2 className="font-display text-lg font-bold">
            {title} {songs.length}
          </h2>
          {songs.length === 0 ? <p className="mt-1 text-sm text-muted">{none}</p> : null}
          <ul className="mt-1 max-h-96 overflow-y-auto">
            {songs.map((product) => (
              <Row key={product.id} product={product} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
