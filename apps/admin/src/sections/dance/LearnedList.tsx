'use client';

import { useState } from 'react';
import { PUBLISH_SCORE, scoreOf } from '@gk/dance-coach';
import { parseYouTubeVideoId } from '@gk/shared-types';
import { Badge, Button } from '@gk/ui';
import { ConfirmButton } from '@/components/fields';
import { adminApi } from '@/lib/api';
import type { LearnedSummary, ListingCheck, SongLinkView } from '@/lib/learn/types';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';
import { Pager, pageOf } from './Pager';
import { LISTING_REASONS, VERSION_NAMES, qualityText, scoreText } from './texts';

/** D-113: shown to visitors once one of its noraebang songs has its start checked. */
export const isPublished = (links: readonly SongLinkView[] | undefined): boolean => (links ?? []).some((link) => link.timingConfirmed === true);

interface Props {
  list: LearnedSummary[] | null;
  links: Record<string, SongLinkView[]>;
  listing: Record<string, ListingCheck[]> | null;
  /** Plays the learned moves with their dance video in the player above. */
  onShow: (item: LearnedSummary) => void;
  /** D-113: plays the noraebang video with the learned moves shifted by `offsetSec`, to check the start. */
  onShowWithSong: (item: LearnedSummary, songVideoId: string, offsetSec: number) => void;
  onChanged: () => Promise<void>;
  /** D-120: finds the start of these links from the sound of the two videos (timing list only). */
  onAutoTiming?: (targets: Array<{ item: LearnedSummary; songVideoId: string }>) => void;
  /** D-120: a timing (or a scan) is running: the sound buttons wait. */
  busy?: boolean;
  /**
   * D-113 — 'done' (검수 완료): shown to visitors (a song's start checked). 'timing' (in pending
   * review): learned, but no song's start checked yet.
   */
  mode: 'done' | 'timing';
}

const matches = (item: LearnedSummary, links: SongLinkView[], words: string[]): boolean => {
  const text = [item.title, item.danceVideoId, ...links.flatMap((link) => [link.title, link.songVideoId])].join(' ').toLowerCase();
  return words.every((word) => text.includes(word));
};

/**
 * The learned choreography (검수 완료, or waiting for its start to be checked): found with a search
 * box, a page of 20 at a time; a row opens to show its quality, its linked noraebang videos with
 * their start shift, and why the visitors' list shows it or not.
 */
export function LearnedList({ list, links, listing, onShow, onShowWithSong, onChanged, onAutoTiming, busy = false, mode }: Props) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // D-116: a video merged into another learned dance is only its source: not listed on its own.
  const inMode = (list ?? []).filter((item) => !item.mergedInto && isPublished(links[item.danceVideoId]) === (mode === 'done'));
  const sameTotal = inMode.reduce((sum, item) => sum + (item.sameChannel ?? 1), 0);
  const otherTotal = inMode.reduce((sum, item) => sum + (item.otherChannels ?? 0), 0);
  const found = inMode.filter((item) => matches(item, links[item.danceVideoId] ?? [], words));
  const { shown, current, pages, first } = pageOf(found, page);
  const timingTargets = mode === 'timing' ? inMode.flatMap((item) => (links[item.danceVideoId] ?? []).filter((link) => !link.timingConfirmed).map((link) => ({ item, songVideoId: link.songVideoId }))) : [];
  const heading = mode === 'done' ? tx('검수 완료', 'Done') : tx('① 시간 맞춤 필요', '① Start to check');

  return (
    <section className="flex flex-col gap-3" data-testid={mode === 'done' ? 'learn-list' : 'learn-timing'} aria-labelledby={`learn-list-title-${mode}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`learn-list-title-${mode}`} className="font-display text-lg font-bold">
          {heading} <span className="text-base font-normal text-muted">{tx(`${inMode.length}개`, `${inMode.length}`)}</span>
        </h3>
        {/* D-116: videos learned, one person's (the same channel) apart from other people's (other channels). */}
        <p className="text-sm text-muted" data-testid={`learn-totals-${mode}`} data-same={sameTotal} data-other={otherTotal}>
          {tx(`학습: 같은 채널 영상 ${sameTotal}번 · 다른 채널 영상 ${otherTotal}번`, `Learned: ${sameTotal} from the same channels · ${otherTotal} from other channels`)}
        </p>
        <label className="flex min-w-[16rem] flex-1 items-center gap-2 sm:max-w-md">
          <span className="sr-only">{tx('곡명, 가수, 영상 ID로 찾기', 'Find by song, singer or video id')}</span>
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
            placeholder={tx('곡명, 가수, 영상 ID로 찾기', 'Find by song, singer or video id')}
            className="gk-focusable min-h-11 w-full rounded-skin-md border border-line bg-surface px-3 text-fg"
            data-testid="learn-list-search"
          />
        </label>
      </div>
      {mode === 'timing' ? (
        <p className="text-sm text-muted">
          {tx(
            '가장 먼저 할 일: 익히기는 끝났고 노래방 영상과 시작 시간만 확인하면 되는 안무입니다. 곡을 펼쳐 "노래방 영상으로 맞춰 보기"로 확인하고, 맞으면 "시간 확인"을 누르세요. 그때 손님에게 공개되고 검수 완료로 옮겨집니다.',
            'Do this first: learned, only the start against the noraebang video is left to check. Open a song, check it with "Check with the noraebang video" and press "Start is right": it is then shown to visitors and moves to Done.',
          )}
        </p>
      ) : null}
      {/* D-120: the start found from the sound of the two videos, for every song waiting here. */}
      {mode === 'timing' && onAutoTiming && timingTargets.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={busy} onClick={() => onAutoTiming(timingTargets)} data-testid="learn-timing-auto-all" data-count={timingTargets.length}>
            {tx(`모두 소리로 시간 맞추기 (${timingTargets.length}곡)`, `Time all from the sound (${timingTargets.length})`)}
          </Button>
          <span className="text-sm text-muted">
            {tx('두 영상을 차례로 소리 내어 틀고 시간을 찾습니다. 곡마다 1분쯤 걸리고, 확실한 곡은 바로 공개됩니다.', 'Plays both videos aloud in turn to find the start: about a minute a song; sure ones are shown to visitors at once.')}
          </span>
        </div>
      ) : null}

      {list && inMode.length === 0 ? <p className="text-sm text-muted">{mode === 'done' ? tx('아직 없습니다.', 'None yet.') : tx('없습니다.', 'Nothing.')}</p> : null}
      {inMode.length > 0 && found.length === 0 ? <p className="text-sm text-muted">{tx('찾는 곡이 없습니다.', 'Nothing matches.')}</p> : null}

      <ul className="flex flex-col divide-y divide-line rounded-skin-md border border-line">
        {shown.map((item) => {
          const itemLinks = links[item.danceVideoId] ?? [];
          const expanded = open === item.danceVideoId;
          const score = scoreOf(item.coverage, item.quality)?.score ?? null;
          const panelId = `learn-item-${item.danceVideoId}`;
          return (
            <li key={item.danceVideoId} className={expanded ? 'bg-surface-alt' : ''} data-testid="learn-item" data-video-id={item.danceVideoId} data-open={expanded}>
              <button
                type="button"
                className="gk-focusable flex min-h-11 w-full flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-start"
                aria-expanded={expanded}
                aria-controls={panelId}
                onClick={() => setOpen(expanded ? null : item.danceVideoId)}
                data-testid="learn-item-toggle"
              >
                <span className="min-w-0 flex-1 truncate font-semibold" translate="no">
                  {item.title || item.danceVideoId}
                </span>
                <Badge tone={item.coverage >= 0.8 ? 'success' : 'warning'}>{tx(`보임 ${Math.round(item.coverage * 100)}%`, `seen ${Math.round(item.coverage * 100)}%`)}</Badge>
                {/* D-115, D-118: the scan's score; PUBLISH_SCORE (90) or more is published on one video ("영상 1개"). */}
                <span data-testid="learn-item-quality" data-score={score ?? ''} data-ok={score === null ? '' : score >= PUBLISH_SCORE}>
                  <Badge tone={score === null ? 'neutral' : score >= PUBLISH_SCORE ? 'success' : 'warning'}>
                    {score === null ? tx('품질 측정 전', 'Not measured') : score >= PUBLISH_SCORE ? tx(`${score}점 · 영상 1개`, `${score} · one video`) : tx(`${score}점 · 공개 불가`, `${score} · not publishable`)}
                  </Badge>
                </span>
                {/* D-116: how many videos this dance was learned from: its own channel, other channels. */}
                <span data-testid="learn-item-learned" data-same={item.sameChannel ?? 1} data-other={item.otherChannels ?? 0} className="flex flex-wrap gap-1">
                  <Badge tone="neutral">{tx(`같은 채널 ${item.sameChannel ?? 1}번`, `same channel ×${item.sameChannel ?? 1}`)}</Badge>
                  <Badge tone={(item.otherChannels ?? 0) > 0 ? 'success' : 'neutral'}>{tx(`다른 채널 ${item.otherChannels ?? 0}번`, `other channels ×${item.otherChannels ?? 0}`)}</Badge>
                  {(item.otherChannels ?? 0) > 0 ? (
                    <span data-testid="learn-item-verified">
                      <Badge tone="success">{tx('검증됨', 'Verified')}</Badge>
                    </span>
                  ) : null}
                </span>
                <span className="text-sm text-muted">{tx(`연결 ${itemLinks.length}곡`, `${itemLinks.length} linked`)}</span>
                <span className="text-sm text-muted">{formatDateTime(item.learnedAt, lang)}</span>
              </button>
              {expanded ? (
                <div id={panelId} className="flex flex-col gap-3 px-3 pb-3 text-sm">
                  <p className="text-muted">
                    <span className="font-mono">{item.danceVideoId}</span> · {Math.round(item.seconds)}
                    {tx('초', ' s')} · {item.quality ? qualityText(tx, item.quality) : tx('품질 측정 전(D-105 이전)', 'Quality not measured (before D-105)')}
                  </p>
                  <p data-testid="learn-item-score">{scoreText(tx, score)}</p>
                  {item.compare && !item.compare.agree ? (
                    <p className="text-warning" data-testid="learn-item-different" data-with={item.compare.withVideoId}>
                      {tx(
                        `같은 곡의 다른 안무(${item.compare.withVideoId})와 동작이 달라 합치지 않았습니다 (차이 중앙값 ${item.compare.median}°, 90% ${item.compare.p90}°, 함께 보인 구간 ${Math.round(item.compare.overlap * 100)}%).`,
                        `Not merged: the moves differ from the song's other learned dance (${item.compare.withVideoId}) (median ${item.compare.median}°, 90% ${item.compare.p90}°, seen together ${Math.round(item.compare.overlap * 100)}%).`,
                      )}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => onShow(item)} data-testid="learn-show">
                      {tx('영상과 함께 보기', 'Watch with the video')}
                    </Button>
                    <ConfirmButton
                      label={tx('안무 지우기', 'Remove the choreography')}
                      confirmLabel={tx('정말 지우기', 'Really remove')}
                      onConfirm={async () => {
                        await adminApi(`/dance/learned/${item.danceVideoId}`, { method: 'DELETE' });
                        await onChanged();
                      }}
                      testId="learn-remove"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <h4 className="font-bold">{tx('연결된 노래방 곡', 'Linked noraebang songs')}</h4>
                    {itemLinks.length === 0 ? (
                      <>
                        <p className="text-muted">{tx('연결된 곡이 없습니다. 노래방 영상 링크를 넣어 연결하세요.', 'No song is linked. Enter a noraebang video link to link it.')}</p>
                        <AddLink danceVideoId={item.danceVideoId} onSaved={onChanged} />
                      </>
                    ) : (
                      <ul className="flex flex-col gap-1" data-testid="learn-item-links">
                        {itemLinks.map((link) => (
                          <li key={link.songVideoId} className="flex flex-wrap items-center gap-2 rounded-skin-sm border border-line bg-surface px-2 py-1" data-testid="learn-link" data-video-id={link.songVideoId}>
                            <span className="min-w-0 flex-1">
                              <span translate="no">{link.title || link.songVideoId}</span> <span className="font-mono text-muted">{link.songVideoId}</span> ·{' '}
                              <span className="text-muted">{link.auto ? tx('자동 익히기', 'automatic') : tx('운영자 확인', 'confirmed')}</span>
                            </span>
                            <LinkOffset key={`${link.songVideoId}:${link.offsetSec ?? 0}`} danceVideoId={item.danceVideoId} link={link} publishable={score !== null && score >= PUBLISH_SCORE} onSaved={onChanged} onCheck={(offsetSec) => onShowWithSong(item, link.songVideoId, offsetSec)} />
                            {mode === 'timing' && onAutoTiming && !link.timingConfirmed ? (
                              <Button size="sm" variant="secondary" disabled={busy} onClick={() => onAutoTiming([{ item, songVideoId: link.songVideoId }])} data-testid="learn-timing-auto">
                                {tx('소리로 시간 맞추기', 'Time from the sound')}
                              </Button>
                            ) : null}
                            <ConfirmButton
                              label={tx('연결 끊기', 'Unlink')}
                              confirmLabel={tx('정말 끊기', 'Really unlink')}
                              onConfirm={async () => {
                                await adminApi(`/dance/learned/${item.danceVideoId}/songs/${link.songVideoId}`, { method: 'DELETE' });
                                await onChanged();
                              }}
                              testId="learn-unlink"
                            />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {listing ? (
                    <div className="flex flex-col gap-1">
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
                                {version ? ` (${tx(version[0], version[1])})` : ''} · {tx('공개 목록', 'Public list')}:{' '}
                                <span className={check.reason === 'standard_shown' ? 'text-success' : 'font-semibold text-fg'}>{tx(reason[0], reason[1])}</span>
                                {check.standardVideoId && check.standardVideoId !== check.songVideoId ? (
                                  <>
                                    {' '}
                                    · {tx('일반 반주', 'ordinary')} <span className="font-mono">{check.standardVideoId}</span>
                                  </>
                                ) : null}
                              </li>
                            );
                          })
                        )}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      <Pager total={found.length} shown={shown.length} first={first} current={current} pages={pages} onPage={setPage} testId="learn-list" />
    </section>
  );
}

/**
 * Where the learned moves start against one linked noraebang video, in seconds: the dance video
 * and the noraebang video usually differ at the start (an intro). Set once here; a visitor's own
 * ±shift on the phone is added to it.
 */
function LinkOffset({
  danceVideoId,
  link,
  publishable,
  onSaved,
  onCheck,
}: {
  danceVideoId: string;
  link: { songVideoId: string; offsetSec?: number; timingConfirmed?: boolean };
  /** D-115: the scan scored PUBLISH_SCORE (D-118: 90) or more (a checked start of a lower one is refused). */
  publishable: boolean;
  onSaved: () => Promise<void>;
  onCheck: (offsetSec: number) => void;
}) {
  const tx = useTx();
  const saved = link.offsetSec ?? 0;
  const [text, setText] = useState(String(saved));
  const value = Number(text);
  const valid = text.trim() !== '' && Number.isFinite(value) && Math.abs(value) <= 120;
  return (
    <span className="flex items-center gap-1">
      <label className="flex items-center gap-1">
        {tx('시간 맞춤(초)', 'Start shift (s)')}
        <input
          type="number"
          step={0.1}
          min={-120}
          max={120}
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="w-20 rounded border border-border bg-surface px-1 text-fg"
          data-testid="learn-offset"
        />
      </label>
      <Button
        size="sm"
        variant="ghost"
        disabled={!valid || value === saved}
        onClick={async () => {
          await adminApi(`/dance/learned/${danceVideoId}/songs/${link.songVideoId}`, { method: 'PUT', body: { offsetSec: value } });
          await onSaved();
        }}
        data-testid="learn-offset-save"
      >
        {tx('저장', 'Save')}
      </Button>
      <Button size="sm" variant="secondary" disabled={!valid} onClick={() => onCheck(value)} data-testid="learn-offset-check">
        {tx('노래방 영상으로 맞춰 보기', 'Check with the noraebang video')}
      </Button>
      {/* D-113: only a checked start is shown to visitors; a changed number is saved with it. */}
      <Button
        size="sm"
        variant={link.timingConfirmed ? 'ghost' : 'primary'}
        aria-pressed={link.timingConfirmed === true}
        disabled={!valid || (!publishable && !link.timingConfirmed)}
        title={publishable ? undefined : tx(`품질 ${PUBLISH_SCORE}점 미만이라 공개할 수 없습니다`, `Under ${PUBLISH_SCORE}, it cannot be published`)}
        onClick={async () => {
          const confirmed = !link.timingConfirmed;
          await adminApi(`/dance/learned/${danceVideoId}/songs/${link.songVideoId}`, { method: 'PUT', body: confirmed ? { offsetSec: value, timingConfirmed: true } : { timingConfirmed: false } });
          await onSaved();
        }}
        data-testid="learn-timing-confirm"
        data-confirmed={link.timingConfirmed === true}
      >
        {link.timingConfirmed ? tx('시간 확인됨 (취소)', 'Start checked (undo)') : tx('시간 확인', 'Start is right')}
      </Button>
    </span>
  );
}

/** D-113: links a noraebang video to a learned dance video that has none (then its start is checked). */
function AddLink({ danceVideoId, onSaved }: { danceVideoId: string; onSaved: () => Promise<void> }) {
  const tx = useTx();
  const [text, setText] = useState('');
  const songVideoId = parseYouTubeVideoId(text.trim());
  return (
    <span className="flex flex-wrap items-center gap-2">
      <label className="flex min-w-[14rem] flex-1 items-center gap-2">
        <span className="shrink-0">{tx('노래방 영상 링크', 'Noraebang video link')}</span>
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="gk-focusable min-h-11 w-full rounded-skin-md border border-line bg-surface px-2 font-mono text-fg"
          data-testid="learn-link-input"
        />
      </label>
      <Button
        size="sm"
        variant="secondary"
        disabled={!songVideoId || songVideoId === danceVideoId}
        onClick={async () => {
          if (!songVideoId) return;
          await adminApi(`/dance/learned/${danceVideoId}/songs`, { method: 'POST', body: { songVideoId } });
          setText('');
          await onSaved();
        }}
        data-testid="learn-link-add"
      >
        {tx('연결', 'Link')}
      </Button>
    </span>
  );
}
