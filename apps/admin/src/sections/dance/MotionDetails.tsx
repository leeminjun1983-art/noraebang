'use client';

import type { LearnedDance } from '@gk/dance-coach';
import { Badge, cn } from '@gk/ui';
import type { MotionItem } from '@/lib/learn/motion';
import type { ListingCheck } from '@/lib/learn/types';
import { useTx } from '@/lib/tx';
import { ChecksTable } from './ChecksTable';
import { QualityPanel } from './QualityPanel';
import { LISTING_REASONS, VERSION_NAMES } from './texts';
import { youtubeUrl } from './VideoBox';

/** D-154 — folded below the video: what is seldom needed, so that the one thing to do stands out. */
export function MotionDetails({ item, dance, listing, className }: { item: MotionItem; dance: LearnedDance | null; listing: Record<string, ListingCheck[]> | null; className?: string }) {
  const tx = useTx();
  const id = item.find.danceVideoId;
  const { learned } = item;
  const checks = learned?.quality?.checks ?? item.attempt?.checks ?? item.find.checks;
  const shownAs = listing?.[id] ?? [];
  return (
    <details className={className} data-testid="motion-details">
      <summary className="gk-focusable min-h-11 cursor-pointer py-2 text-sm">
        <b>{tx('자세히 보기', 'Details')}</b>{' '}
        <span className="text-muted">{tx('품질 점수 내용 · 손가락과 표정 · 영상 상태표 · 유튜브에서 보기 · 손님 목록에 나오는지', 'Quality parts · fingers and face · check sheet · YouTube · shown to visitors')}</span>
      </summary>
      <div className="grid items-start gap-6 pt-3 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <a href={youtubeUrl(id)} target="_blank" rel="noopener noreferrer" className="gk-focusable inline-flex min-h-11 items-center rounded-skin-md border border-line bg-surface-alt px-4 font-semibold" data-testid="motion-youtube">
              {tx('유튜브에서 보기', 'Open on YouTube')}
            </a>
            {learned ? (
              // D-116: videos learned into it from its own channel and from other channels.
              <span className="text-muted" data-testid="learn-item-learned" data-same={learned.sameChannel ?? 1} data-other={learned.otherChannels ?? 0}>
                {tx(`같은 채널 ${learned.sameChannel ?? 1}번 · 다른 채널 ${learned.otherChannels ?? 0}번 스캔`, `same channel ×${learned.sameChannel ?? 1} · other channels ×${learned.otherChannels ?? 0}`)}
              </span>
            ) : null}
            {(learned?.otherChannels ?? 0) > 0 ? (
              <span data-testid="learn-item-verified">
                <Badge tone="success">{tx('검증됨', 'Verified')}</Badge>
              </span>
            ) : null}
          </div>
          {learned ? <QualityPanel coverage={learned.coverage} quality={learned.quality} dance={dance} /> : null}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {checks ? <ChecksTable checks={checks} live testId="motion-checks" /> : null}
          {learned && listing ? (
            <div className="flex flex-col gap-1 text-sm">
              <h4 className="font-bold">{tx('손님 목록에 나오는지', 'Shown to visitors')}</h4>
              <ul className="flex flex-col gap-0.5 text-muted" data-testid="learn-item-listing">
                {shownAs.length === 0 ? <li>{tx('이 안무 영상과 이어진 노래방 영상이 없음 (목록에 안 나옴)', 'No noraebang video found this dance video (not listed)')}</li> : null}
                {shownAs.map((check) => (
                  <li key={check.songVideoId} data-testid="learn-listing-check" data-video-id={check.songVideoId} data-reason={check.reason}>
                    <span className="font-mono">{check.songVideoId}</span>
                    {check.version ? ` (${tx(...(VERSION_NAMES[check.version] ?? [check.version, check.version]))})` : ''} ·{' '}
                    <span className={cn(check.reason === 'standard_shown' ? 'text-success' : 'font-semibold text-fg')}>{tx(...(LISTING_REASONS[check.reason] ?? [check.reason, check.reason]))}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>
    </details>
  );
}
