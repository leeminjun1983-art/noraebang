'use client';

import { PUBLISH_SCORE, WEAK_SEEN, scoreOf, seenStretches, weakStretches, type LearnedDance, type LearnedQuality, type ScoreParts } from '@gk/dance-coach';
import { cn } from '@gk/ui';
import { useTx } from '@/lib/tx';

/** The four parts of the score and the most each can give (D-115). */
const PARTS: Array<{ key: keyof ScoreParts; max: number; ko: string; en: string }> = [
  { key: 'coverage', max: 40, ko: '몸 보임', en: 'Dancer seen' },
  { key: 'fit', max: 25, ko: '관절 정확도', en: 'Joints read surely' },
  { key: 'steady', max: 20, ko: '흔들림 없음', en: 'Steady' },
  { key: 'stable', max: 15, ko: '한 사람·한 카메라', en: 'One person, one camera' },
];

/** A part is good when it gives this share of its most (the same share as the publishing bar). */
const PART_GOOD = PUBLISH_SCORE / 100;

export const clock = (seconds: number): string => {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

/**
 * D-122 — how good a scan is, as graphs: the score with its four parts against the publishing
 * bar, and stretch by stretch along the video where the dancer was seen. The weak stretches are
 * looked at again, slower, the next time the video is scanned.
 */
export function QualityPanel({ coverage, quality, dance }: { coverage: number; quality: LearnedQuality | null | undefined; dance: LearnedDance | null }) {
  const tx = useTx();
  const scored = scoreOf(coverage, quality);
  const stretches = dance ? seenStretches(dance) : [];
  const weak = weakStretches(stretches);
  const passed = scored !== null && scored.score >= PUBLISH_SCORE;

  return (
    <section className="flex flex-col gap-4" data-testid="quality-panel" data-score={scored?.score ?? ''} aria-labelledby="quality-title">
      <h4 id="quality-title" className="font-bold">
        {tx('품질 점수', 'Quality score')}
      </h4>
      {scored ? (
        <>
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className={cn('font-display text-5xl font-bold', passed ? 'text-success' : 'text-warning')} data-testid="quality-score">
              {scored.score}
            </span>
            <span className="text-muted">{tx('점 / 100', '/ 100')}</span>
            <span className={cn('ms-auto text-sm', passed ? 'text-success' : 'text-warning')}>
              {passed ? tx(`공개 기준 ${PUBLISH_SCORE}점 통과`, `Passes the bar of ${PUBLISH_SCORE}`) : tx(`공개 기준 ${PUBLISH_SCORE}점 미만`, `Under the bar of ${PUBLISH_SCORE}`)}
            </span>
          </p>
          <ul className="flex flex-col gap-3" data-testid="quality-parts">
            {PARTS.map((part) => {
              const value = scored.parts[part.key];
              const share = value / part.max;
              const good = share >= PART_GOOD - 1e-9;
              return (
                <li key={part.key} className="flex flex-col gap-1" data-testid="quality-part" data-part={part.key} data-good={good}>
                  <span className="flex justify-between text-sm">
                    <span>{tx(part.ko, part.en)}</span>
                    <span className="font-bold">
                      {Math.round(value)}
                      <span className="font-normal text-muted">/{part.max}</span>
                    </span>
                  </span>
                  <span className="relative block h-3 rounded-skin-pill bg-surface-alt" role="meter" aria-valuemin={0} aria-valuemax={part.max} aria-valuenow={Math.round(value)} aria-label={tx(part.ko, part.en)}>
                    <span className={cn('absolute inset-y-0 start-0 rounded-skin-pill', good ? 'bg-success' : 'bg-warning')} style={{ width: `${Math.round(share * 100)}%` }} />
                    {/* The share a part needs to be good. */}
                    <span className="absolute -inset-y-1 w-0.5 bg-fg" style={{ insetInlineStart: `${PART_GOOD * 100}%` }} aria-hidden="true" />
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="text-sm text-muted">{tx('이 스캔은 점수를 잴 수 없습니다(예전 방식으로 익힘). 다시 스캔하면 점수가 생깁니다.', 'This scan has no score (learned the old way). Scan it again to get one.')}</p>
      )}

      <div className="flex flex-col gap-2 border-t border-line pt-3">
        <h4 className="flex justify-between font-bold">
          <span>{tx('구간별 보임', 'Seen along the video')}</span>
          <span className="text-sm font-normal text-muted">{tx('5초마다', 'every 5 s')}</span>
        </h4>
        {dance === null ? (
          <p className="text-sm text-muted" role="status">
            {tx('불러오는 중…', 'Loading…')}
          </p>
        ) : (
          <>
            <div className="flex h-20 items-end gap-px" data-testid="quality-stretches" data-count={stretches.length} data-weak={weak.length} aria-hidden="true">
              {stretches.map((stretch) => (
                <span
                  key={stretch.fromSec}
                  className={cn('min-w-0 flex-1 rounded-t-sm', stretch.seen < WEAK_SEEN ? 'bg-warning' : 'bg-accent')}
                  style={{ height: `${Math.max(4, Math.round(stretch.seen * 100))}%` }}
                  title={`${clock(stretch.fromSec)}–${clock(stretch.toSec)} · ${Math.round(stretch.seen * 100)}%`}
                />
              ))}
            </div>
            {stretches.length > 0 ? (
              <span className="flex justify-between text-sm text-muted">
                <span>{clock(stretches[0]!.fromSec)}</span>
                <span>{clock(stretches.at(-1)!.toSec)}</span>
              </span>
            ) : null}
            <p className="rounded-skin-sm bg-surface-alt p-3 text-sm" data-testid="quality-weak">
              {weak.length === 0 ? (
                <span className="text-success">{tx('약한 구간이 없습니다.', 'No weak stretch.')}</span>
              ) : (
                <>
                  <span className="font-bold text-warning">{tx('약한 구간', 'Weak')} {weak.map((stretch) => `${clock(stretch.fromSec)}–${clock(stretch.toSec)}`).join(', ')}</span>
                  <br />
                  <span className="text-muted">{tx('다시 스캔하면 이 구간을 천천히 다시 봅니다.', 'Scanning again looks at these stretches again, slower.')}</span>
                </>
              )}
            </p>
          </>
        )}
      </div>
    </section>
  );
}
