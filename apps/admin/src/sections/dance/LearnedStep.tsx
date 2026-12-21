'use client';

import { useEffect, useState } from 'react';
import { PUBLISH_SCORE, cleanLearned, decodeLearned, scoreOf, type LearnedDance } from '@gk/dance-coach';
import { isAppError, parseYouTubeVideoId } from '@gk/shared-types';
import { Badge, Button, Notice } from '@gk/ui';
import { ConfirmButton } from '@/components/fields';
import { API_BASE, adminApi } from '@/lib/api';
import type { LearnedSummary, ListingCheck, SongLinkView } from '@/lib/learn/types';
import { useTx } from '@/lib/tx';
import { CheckView } from './CheckView';
import { ChecksTable } from './ChecksTable';
import { QualityPanel } from './QualityPanel';
import { LISTING_REASONS, VERSION_NAMES } from './texts';
import { youtubeUrl } from './VideoBox';
import { Workbench, type WorkRow } from './Workbench';

/** D-113: shown to visitors once one of its noraebang songs has its start checked. */
export const isPublished = (links: readonly SongLinkView[] | undefined): boolean => (links ?? []).some((link) => link.timingConfirmed === true);

const roundShift = (value: number) => Math.round(value * 100) / 100;

/**
 * D-122 — "① 시간 맞춤" (learned, its start against the noraebang video not checked yet) and
 * "검수 완료" (shown to visitors): one learned dance at a time in the four views, its start shift,
 * its quality graphs and its actions.
 */
export function LearnedStep({
  mode,
  list,
  links,
  listing,
  busy,
  onChanged,
  onAutoTiming,
  onRescan,
}: {
  mode: 'timing' | 'done';
  list: LearnedSummary[] | null;
  links: Record<string, SongLinkView[]>;
  listing: Record<string, ListingCheck[]> | null;
  /** A scan or a timing runs: buttons that need the shared tab wait. */
  busy: boolean;
  onChanged: () => Promise<void>;
  /** D-120: the start found from the sound of the two videos. */
  onAutoTiming: (targets: Array<{ item: LearnedSummary; songVideoId: string }>) => void;
  /** D-122: scanned again, the weak stretches slower. */
  onRescan: (item: LearnedSummary, dance: LearnedDance | null) => void;
}) {
  const tx = useTx();
  const items = (list ?? []).filter((item) => !item.mergedInto && isPublished(links[item.danceVideoId]) === (mode === 'done'));
  const [selected, setSelected] = useState<string | null>(null);
  const item = items.find((entry) => entry.danceVideoId === selected) ?? items[0] ?? null;
  const itemLinks = item ? (links[item.danceVideoId] ?? []) : [];
  const [songVideoId, setSongVideoId] = useState<string | null>(null);
  const link = itemLinks.find((entry) => entry.songVideoId === songVideoId) ?? itemLinks.find((entry) => (mode === 'done' ? entry.timingConfirmed : !entry.timingConfirmed)) ?? itemLinks[0] ?? null;
  const [shift, setShift] = useState(0);
  const [dance, setDance] = useState<LearnedDance | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger' | 'info'; text: string } | null>(null);
  const [linkText, setLinkText] = useState('');

  // The chosen link's saved shift, whenever another dance or link is shown (or it was saved).
  useEffect(() => {
    setShift(link?.offsetSec ?? 0);
  }, [item?.danceVideoId, link?.songVideoId, link?.offsetSec]);
  useEffect(() => {
    setMessage(null);
    setSongVideoId(null);
  }, [item?.danceVideoId]);

  // The learned moves (for the figure, the character and the graph "seen along the video").
  const itemId = item?.danceVideoId ?? null;
  useEffect(() => {
    setDance(null);
    if (!itemId) return;
    let live = true;
    void fetch(`${API_BASE}/api/dance/learned?videoId=${encodeURIComponent(itemId)}`, { cache: 'no-store' })
      .then((response) => response.json())
      .then((body: unknown) => {
        const decoded = decodeLearned(body);
        if (live && decoded) setDance(cleanLearned(decoded));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [itemId, item?.learnedAt]);

  const score = item ? (scoreOf(item.coverage, item.quality)?.score ?? null) : null;
  const publishable = score !== null && score >= PUBLISH_SCORE;
  const rows: WorkRow[] = items.map((entry) => {
    const entryScore = scoreOf(entry.coverage, entry.quality)?.score ?? null;
    const entryLinks = links[entry.danceVideoId] ?? [];
    return {
      id: entry.danceVideoId,
      title: entry.title,
      sub: mode === 'done' ? tx(`손님에게 공개 중 · 노래방 ${entryLinks.filter((one) => one.timingConfirmed).length}곡`, `Shown · ${entryLinks.filter((one) => one.timingConfirmed).length} song(s)`) : entryLinks.length === 0 ? tx('노래방 곡 연결 필요', 'Needs a noraebang song') : tx('시작 시간 확인 필요', 'Start to check'),
      score: entryScore,
      scoreOk: entryScore !== null && entryScore >= PUBLISH_SCORE,
    };
  });

  const save = async (body: { offsetSec?: number; timingConfirmed?: boolean }, done: string) => {
    if (!item || !link) return;
    try {
      await adminApi(`/dance/learned/${item.danceVideoId}/songs/${link.songVideoId}`, { method: 'PUT', body });
      setMessage({ tone: 'success', text: done });
      await onChanged();
    } catch (error) {
      setMessage({ tone: 'danger', text: `${tx('저장하지 못했습니다', 'Could not save')}: ${isAppError(error) ? error.message : String(error)}` });
    }
  };
  const linkedId = parseYouTubeVideoId(linkText.trim());

  const main = item ? (
    <>
      <h3 className="flex flex-wrap items-baseline gap-x-3 font-display text-xl font-bold">
        <span translate="no">{item.title || item.danceVideoId}</span>
        {/* D-116: videos learned into it from its own channel and from other channels. */}
        <span className="text-sm font-normal text-muted" data-testid="learn-item-learned" data-same={item.sameChannel ?? 1} data-other={item.otherChannels ?? 0}>
          {tx(`같은 채널 ${item.sameChannel ?? 1}번 · 다른 채널 ${item.otherChannels ?? 0}번`, `same channel ×${item.sameChannel ?? 1} · other channels ×${item.otherChannels ?? 0}`)}
        </span>
        {(item.otherChannels ?? 0) > 0 ? (
          <span data-testid="learn-item-verified">
            <Badge tone="success">{tx('검증됨', 'Verified')}</Badge>
          </span>
        ) : null}
        {mode === 'done' ? (
          <span data-testid="learned-status">
            <Badge tone="success">{tx('손님에게 공개 중', 'Shown to visitors')}</Badge>
          </span>
        ) : null}
      </h3>
      {itemLinks.length > 1 ? (
        <label className="flex flex-wrap items-center gap-2 text-sm">
          {tx('노래방 영상', 'Noraebang video')}
          <select value={link?.songVideoId ?? ''} onChange={(event) => setSongVideoId(event.target.value)} className="gk-focusable min-h-11 rounded-skin-sm border border-line bg-surface px-2 text-fg" data-testid="learned-link-pick">
            {itemLinks.map((entry) => (
              <option key={entry.songVideoId} value={entry.songVideoId}>
                {(entry.title || entry.songVideoId) + (entry.timingConfirmed ? tx(' (공개 중)', ' (shown)') : '')}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <CheckView songVideoId={link?.songVideoId ?? null} danceVideoId={item.danceVideoId} offsetSec={shift} dance={dance} />
      {link ? (
        <div className="flex flex-wrap items-center gap-3 rounded-skin-md border border-line bg-surface p-3" data-testid="learned-timing">
          <span className="flex flex-col">
            <span className="font-bold">{tx('시간 맞춤', 'Start shift')}</span>
            <span className="text-sm text-muted">{tx('인형이 노래방 영상과 같이 춤추면 맞은 거예요', 'Right when the figure dances with the noraebang video')}</span>
          </span>
          <span className="ms-auto flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => setShift(roundShift(shift - 0.1))} aria-label={tx('0.1초 앞으로', '0.1 s earlier')} data-testid="learn-offset-down">
              −0.1
            </Button>
            <label className="flex items-center gap-1">
              <span className="sr-only">{tx('시간 맞춤(초)', 'Start shift (s)')}</span>
              <input
                type="number"
                step={0.05}
                min={-120}
                max={120}
                value={shift}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Number.isFinite(value) && Math.abs(value) <= 120) setShift(roundShift(value));
                }}
                className="gk-focusable min-h-11 w-24 rounded-skin-sm border border-line bg-canvas px-2 text-center font-mono text-lg font-bold text-primary-text"
                data-testid="learn-offset"
              />
              <span className="text-sm text-muted">{tx('초', 's')}</span>
            </label>
            <Button variant="secondary" onClick={() => setShift(roundShift(shift + 0.1))} aria-label={tx('0.1초 뒤로', '0.1 s later')} data-testid="learn-offset-up">
              +0.1
            </Button>
            <Button variant="ghost" disabled={shift === (link.offsetSec ?? 0)} onClick={() => void save({ offsetSec: shift }, tx('시간 맞춤을 저장했습니다.', 'The start shift was saved.'))} data-testid="learn-offset-save">
              {tx('저장', 'Save')}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => onAutoTiming([{ item, songVideoId: link.songVideoId }])} data-testid="learn-timing-auto">
              {tx('소리로 자동 맞추기', 'Time from the sound')}
            </Button>
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 rounded-skin-md border border-warning bg-surface p-3" data-testid="learned-add-link">
          <span className="font-bold">{tx('노래방 영상을 연결하세요', 'Link a noraebang video')}</span>
          <input
            value={linkText}
            onChange={(event) => setLinkText(event.target.value)}
            placeholder={tx('노래방 영상 링크', 'Noraebang video link')}
            aria-label={tx('노래방 영상 링크', 'Noraebang video link')}
            className="gk-focusable min-h-11 min-w-[14rem] flex-1 rounded-skin-sm border border-line bg-canvas px-2 font-mono text-fg"
            data-testid="learn-link-input"
          />
          <Button
            variant="primary"
            disabled={!linkedId || linkedId === item.danceVideoId}
            onClick={async () => {
              if (!linkedId) return;
              await adminApi(`/dance/learned/${item.danceVideoId}/songs`, { method: 'POST', body: { songVideoId: linkedId } });
              setLinkText('');
              await onChanged();
            }}
            data-testid="learn-link-add"
          >
            {tx('연결', 'Link')}
          </Button>
        </div>
      )}
      {listing ? (
        <div className="flex flex-col gap-1 text-sm">
          <h4 className="font-bold">{tx('손님 목록에 나오는지', 'Shown to visitors')}</h4>
          <ul className="flex flex-col gap-0.5 text-muted" data-testid="learn-item-listing">
            {(listing[item.danceVideoId] ?? []).length === 0 ? (
              <li>{tx('이 안무 영상을 찾은 노래방 영상이 없음 (목록에 안 나옴)', 'No noraebang video found this dance video (not listed)')}</li>
            ) : (
              listing[item.danceVideoId]!.map((check) => {
                const reason = LISTING_REASONS[check.reason] ?? [check.reason, check.reason];
                const version = check.version ? (VERSION_NAMES[check.version] ?? [check.version, check.version]) : null;
                return (
                  <li key={check.songVideoId} data-testid="learn-listing-check" data-video-id={check.songVideoId} data-reason={check.reason}>
                    <span className="font-mono">{check.songVideoId}</span>
                    {version ? ` (${tx(version[0], version[1])})` : ''} · <span className={check.reason === 'standard_shown' ? 'text-success' : 'font-semibold text-fg'}>{tx(reason[0], reason[1])}</span>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      ) : null}
      {message ? (
        <Notice tone={message.tone} testId="learned-message">
          {message.text}
        </Notice>
      ) : null}
    </>
  ) : (
    <p className="text-muted">{mode === 'done' ? tx('아직 공개한 안무가 없습니다.', 'Nothing shown to visitors yet.') : tx('시간을 맞출 안무가 없습니다.', 'No dance waits for its start.')}</p>
  );

  const exclude = item ? (
    <ConfirmButton
      label={tx('목록에서 빼기', 'Take off the list')}
      confirmLabel={tx('정말 빼기 (익힌 안무도 지움)', 'Really (removes what was learned)')}
      onConfirm={async () => {
        await adminApi(`/dance/exclude/${item.danceVideoId}`, { method: 'POST', body: { songVideoId: link?.songVideoId ?? '', title: item.title } });
        await onChanged();
      }}
      testId="learned-exclude"
    />
  ) : null;

  const actions = item ? (
    <>
      {exclude}
      <span className="ms-auto" />
      <Button variant="secondary" disabled={busy} onClick={() => onRescan(item, dance)} data-testid="learned-rescan">
        {tx('다시 스캔', 'Scan again')}
      </Button>
      <a href={youtubeUrl(item.danceVideoId)} target="_blank" rel="noopener noreferrer" className="gk-focusable inline-flex min-h-11 items-center rounded-skin-md border border-line bg-surface-alt px-4 font-semibold" data-testid="learned-youtube">
        {tx('유튜브에서 보기', 'Open on YouTube')}
      </a>
      {mode === 'timing' ? (
        <Button
          variant="primary"
          disabled={!link || !publishable}
          title={publishable ? undefined : tx(`품질 ${PUBLISH_SCORE}점 미만이라 공개할 수 없습니다`, `Under ${PUBLISH_SCORE}, it cannot be published`)}
          onClick={() => void save({ offsetSec: shift, timingConfirmed: true }, tx('공개했습니다. 검수 완료로 옮겼습니다.', 'Shown to visitors; moved to Done.'))}
          data-testid="learn-timing-confirm"
        >
          {tx('✓ 완료 · 손님에게 공개', '✓ Done · show to visitors')}
        </Button>
      ) : (
        <Button variant="secondary" disabled={!link?.timingConfirmed} onClick={() => void save({ timingConfirmed: false }, tx('공개를 멈추고 시간 맞춤으로 돌려보냈습니다.', 'No longer shown; back to the start check.'))} data-testid="learned-unpublish">
          {tx('공개 멈추기', 'Stop showing')}
        </Button>
      )}
    </>
  ) : null;

  const timingTargets = mode === 'timing' ? items.flatMap((entry) => (links[entry.danceVideoId] ?? []).filter((one) => !one.timingConfirmed).map((one) => ({ item: entry, songVideoId: one.songVideoId }))) : [];
  return (
    <Workbench
      testId={mode === 'done' ? 'learn-list' : 'learn-timing'}
      hint={mode === 'done' ? tx('손님 댄스 코치에서 쓰고 있는 안무입니다.', 'Dances the visitors’ coach uses now.') : tx('익히기는 끝났고 시작 시간만 확인하면 공개돼요.', 'Learned; check the start and it is shown.')}
      rows={rows}
      selected={item?.danceVideoId ?? null}
      onSelect={setSelected}
      empty={mode === 'done' ? tx('아직 없습니다.', 'None yet.') : tx('없습니다.', 'Nothing.')}
      head={
        timingTargets.length > 0 ? (
          <Button variant="secondary" disabled={busy} onClick={() => onAutoTiming(timingTargets)} data-testid="learn-timing-auto-all" data-count={timingTargets.length}>
            {tx(`모두 소리로 시간 맞추기 (${timingTargets.length}곡)`, `Time all from the sound (${timingTargets.length})`)}
          </Button>
        ) : null
      }
      main={main}
      side={
        item ? (
          <div className="flex flex-col gap-6">
            <QualityPanel coverage={item.coverage} quality={item.quality} dance={dance} />
            <ChecksTable checks={item.quality?.checks} />
          </div>
        ) : null
      }
      actions={actions}
    />
  );
}
