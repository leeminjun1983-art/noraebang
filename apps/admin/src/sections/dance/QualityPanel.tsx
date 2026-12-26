'use client';

import { PUBLISH_SCORE, WEAK_DETAIL, WEAK_SEEN, detailShare, rescanStretches, scoreOf, seenStretches, type LearnedDance, type LearnedQuality, type ScoreParts } from '@gk/dance-coach';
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
  const weak = dance ? rescanStretches(dance) : [];
  // D-123: the fingers and the face, beside the score (not part of it).
  const hands = quality?.hands ?? (dance?.handL || dance?.handR ? detailShare(dance.frames, dance.handL, dance.handR) : null);
  const face = quality?.face ?? (dance?.face ? detailShare(dance.frames, dance.face) : null);
  const handStrip = stretches.some((stretch) => stretch.hands !== undefined);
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

      <div className="flex flex-col gap-2 border-t border-line pt-3" data-testid="quality-detail" data-hands={hands === null ? '' : Math.round(hands * 100)} data-face={face === null ? '' : Math.round(face * 100)}>
        <h4 className="flex justify-between font-bold">
          <span>{tx('손가락 · 표정', 'Fingers · face')}</span>
          <span className="text-sm font-normal text-muted">{tx('점수와 따로', 'not in the score')}</span>
        </h4>
        {hands === null && face === null ? (
          <p className="text-sm text-muted">{tx('이 스캔에는 손가락·표정이 없습니다. 다시 스캔하면 함께 읽습니다.', 'This scan has no fingers or face. Scan it again to read them too.')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {[
              { key: 'hands', value: hands, ko: '손가락 읽힘', en: 'Fingers read' },
              { key: 'face', value: face, ko: '표정 읽힘', en: 'Face read' },
            ].map((row) => (
              <li key={row.key} className="flex flex-col gap-1" data-testid="quality-detail-row" data-part={row.key}>
                <span className="flex justify-between text-sm">
                  <span>{tx(row.ko, row.en)}</span>
                  <span className="font-bold">{row.value === null ? '–' : `${Math.round(row.value * 100)}%`}</span>
                </span>
                <span className="relative block h-3 rounded-skin-pill bg-surface-alt" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={row.value === null ? 0 : Math.round(row.value * 100)} aria-label={tx(row.ko, row.en)}>
                  <span className={cn('absolute inset-y-0 start-0 rounded-skin-pill', (row.value ?? 0) >= WEAK_DETAIL ? 'bg-accent' : 'bg-warning')} style={{ width: `${Math.round((row.value ?? 0) * 100)}%` }} />
                </span>
              </li>
            ))}
          </ul>
        )}
        {typeof quality?.second === 'number' ? (
          <p className="text-sm" data-testid="quality-second" data-second={Math.round(quality.second * 100)}>
            {tx(`두 번째 판독(RTMW)과 같은 자리로 읽힌 관절: ${Math.round(quality.second * 100)}%`, `Joints the second reading (RTMW) put in the same place: ${Math.round(quality.second * 100)}%`)}
          </p>
        ) : null}
        {typeof quality?.repaired === 'number' ? (
          <p className="text-sm" data-testid="quality-repaired" data-repaired={Math.round(quality.repaired * 100)}>
            {tx(`잘 안 보인 관절을 앞뒤 장면으로 보정: 장면의 ${Math.round(quality.repaired * 100)}%`, `Joints seen unsurely taken from the frames around them: ${Math.round(quality.repaired * 100)}% of frames`)}
          </p>
        ) : null}
        {typeof quality?.jumps === 'number' ? (
          <p className="text-sm" data-testid="quality-jumps" data-jumps={quality.jumps}>
            {quality.jumps > 0 ? tx(`점프: ${quality.jumps}번 읽음`, `Jumps read: ${quality.jumps}`) : tx('점프: 읽은 것 없음', 'Jumps read: none')}
          </p>
        ) : null}
        <p className="text-xs text-muted">{tx('손이나 얼굴이 화면에 너무 작게 나오면 읽지 않습니다(틀린 값보다 빈 값이 낫습니다).', 'A hand or face too small in the picture is not read (better none than a wrong value).')}</p>
      </div>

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
            {handStrip ? (
              <div className="flex h-6 items-end gap-px" data-testid="quality-hand-stretches" aria-hidden="true" title={tx('손가락 읽힘', 'Fingers read')}>
                {stretches.map((stretch) => (
                  <span
                    key={stretch.fromSec}
                    className={cn('min-w-0 flex-1 rounded-t-sm', (stretch.hands ?? 0) < WEAK_DETAIL ? 'bg-warning' : 'bg-primary')}
                    style={{ height: `${Math.max(8, Math.round((stretch.hands ?? 0) * 100))}%` }}
                    title={`${clock(stretch.fromSec)}–${clock(stretch.toSec)} · ${tx('손', 'hands')} ${Math.round((stretch.hands ?? 0) * 100)}%`}
                  />
                ))}
              </div>
            ) : null}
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
