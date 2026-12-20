'use client';

import { useState } from 'react';
import { learnedQualityOk } from '@gk/dance-coach';
import { Badge, Button } from '@gk/ui';
import { ConfirmButton } from '@/components/fields';
import { adminApi } from '@/lib/api';
import type { LearnedSummary, ListingCheck, SongLinkView } from '@/lib/learn/types';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';
import { LISTING_REASONS, VERSION_NAMES, qualityText } from './texts';

/** Learned dance videos shown at once; the rest is on further pages (no endless scrolling). */
export const LEARNED_PAGE_SIZE = 20;

interface Props {
  list: LearnedSummary[] | null;
  links: Record<string, SongLinkView[]>;
  listing: Record<string, ListingCheck[]> | null;
  /** Plays the learned moves with their dance video in the player above. */
  onShow: (item: LearnedSummary) => void;
  onChanged: () => Promise<void>;
}

const matches = (item: LearnedSummary, links: SongLinkView[], words: string[]): boolean => {
  const text = [item.title, item.danceVideoId, ...links.flatMap((link) => [link.title, link.songVideoId])].join(' ').toLowerCase();
  return words.every((word) => text.includes(word));
};

/**
 * The learned choreography (검수 완료): found with a search box, a page of 20 at a time; a row
 * opens to show its quality, its linked noraebang videos with their start shift, and why the
 * visitors' list shows it or not.
 */
export function LearnedList({ list, links, listing, onShow, onChanged }: Props) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = (list ?? []).filter((item) => matches(item, links[item.danceVideoId] ?? [], words));
  const pages = Math.max(1, Math.ceil(found.length / LEARNED_PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const shown = found.slice(current * LEARNED_PAGE_SIZE, (current + 1) * LEARNED_PAGE_SIZE);
  const first = found.length === 0 ? 0 : current * LEARNED_PAGE_SIZE + 1;

  return (
    <section className="flex flex-col gap-3" data-testid="learn-list" aria-labelledby="learn-list-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="learn-list-title" className="font-display text-lg font-bold">
          {tx('검수 완료', 'Done')} <span className="text-base font-normal text-muted">{tx(`${list?.length ?? 0}개`, `${list?.length ?? 0}`)}</span>
        </h3>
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

      {list && list.length === 0 ? <p className="text-sm text-muted">{tx('아직 없습니다.', 'None yet.')}</p> : null}
      {list && list.length > 0 && found.length === 0 ? <p className="text-sm text-muted">{tx('찾는 곡이 없습니다.', 'Nothing matches.')}</p> : null}

      <ul className="flex flex-col divide-y divide-line rounded-skin-md border border-line">
        {shown.map((item) => {
          const itemLinks = links[item.danceVideoId] ?? [];
          const expanded = open === item.danceVideoId;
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
                <span data-testid="learn-item-quality" data-ok={item.quality ? learnedQualityOk(item.quality) : ''}>
                  <Badge tone={!item.quality ? 'neutral' : learnedQualityOk(item.quality) ? 'success' : 'warning'}>
                    {!item.quality ? tx('품질 측정 전', 'Not measured') : learnedQualityOk(item.quality) ? tx('품질 기준 통과', 'Quality OK') : tx('품질 기준 미달', 'Below quality limits')}
                  </Badge>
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
                      <p className="text-muted">{tx('연결된 곡이 없습니다.', 'No song is linked.')}</p>
                    ) : (
                      <ul className="flex flex-col gap-1" data-testid="learn-item-links">
                        {itemLinks.map((link) => (
                          <li key={link.songVideoId} className="flex flex-wrap items-center gap-2 rounded-skin-sm border border-line bg-surface px-2 py-1" data-testid="learn-link" data-video-id={link.songVideoId}>
                            <span className="min-w-0 flex-1">
                              <span translate="no">{link.title || link.songVideoId}</span> <span className="font-mono text-muted">{link.songVideoId}</span> ·{' '}
                              <span className="text-muted">{link.auto ? tx('자동 익히기', 'automatic') : tx('운영자 확인', 'confirmed')}</span>
                            </span>
                            <LinkOffset danceVideoId={item.danceVideoId} link={link} onSaved={onChanged} />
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

      {found.length > 0 ? (
        <nav className="flex flex-wrap items-center justify-between gap-2" aria-label={tx('페이지', 'Pages')} data-testid="learn-list-pages">
          <span className="text-sm text-muted" data-testid="learn-list-range">
            {tx(`${found.length}개 중 ${first}-${first + shown.length - 1}`, `${first}-${first + shown.length - 1} of ${found.length}`)}
          </span>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" variant="ghost" disabled={current === 0} onClick={() => setPage(current - 1)} data-testid="learn-list-prev">
              {tx('이전', 'Previous')}
            </Button>
            {Array.from({ length: pages }, (_, index) => (
              <Button key={index} size="sm" variant={index === current ? 'primary' : 'ghost'} aria-current={index === current ? 'page' : undefined} onClick={() => setPage(index)} data-testid="learn-list-page">
                {index + 1}
              </Button>
            ))}
            <Button size="sm" variant="ghost" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} data-testid="learn-list-next">
              {tx('다음', 'Next')}
            </Button>
          </div>
        </nav>
      ) : null}
    </section>
  );
}

/**
 * Where the learned moves start against one linked noraebang video, in seconds: the dance video
 * and the noraebang video usually differ at the start (an intro). Set once here; a visitor's own
 * ±shift on the phone is added to it.
 */
function LinkOffset({ danceVideoId, link, onSaved }: { danceVideoId: string; link: { songVideoId: string; offsetSec?: number }; onSaved: () => Promise<void> }) {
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
    </span>
  );
}
