'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { formatDuration, videoThumbnailUrl, youtubeWatchUrl, type PlaybackStatus, type SongVersion, type VideoKind } from '@gk/shared-types';
import { Badge, Button, Icon, cn, toast } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import type { Translator } from '@gk/i18n';
import { roomErrorKey } from '@/lib/room-messages';
import { useFeature } from '@/state/config';
import { useLibrary } from '@/state/library';
import { expectExternal } from '@/state/external';
import { useRoom } from '@/state/room';
import type { QueueEntry, QueueState } from '@gk/queue';
import { playNow, reserve, useSession, whenDone, type SongLike } from '@/state/session';
import { DanceBadge } from './DanceBadge';

/** Title shown for a song; one added by link has no title until it plays. */
export function songTitle(song: Pick<SongLike, 'videoId' | 'title'>, t: Translator): string {
  return song.title.trim() || t('search.addByLink.untitled', { id: song.videoId });
}

/**
 * Video thumbnail. The address is always derived from the video id (never taken from data), and
 * a thumbnail that cannot be loaded becomes a neutral placeholder instead of a broken image.
 */
export function Thumbnail({ videoId, className }: { videoId: string; className?: string }) {
  const [failedId, setFailedId] = useState<string | null>(null);
  return (
    <span className={cn('relative block aspect-video shrink-0 overflow-hidden rounded-skin-sm bg-surface-alt', className)}>
      {failedId === videoId ? (
        <span className="absolute inset-0 flex items-center justify-center text-muted">
          <Icon name="music" size={24} />
        </span>
      ) : (
        <img
          src={videoThumbnailUrl(videoId)}
          alt=""
          width={320}
          height={180}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover"
          onError={() => setFailedId(videoId)}
        />
      )}
    </span>
  );
}

const KIND_TONE: Record<VideoKind, 'primary' | 'accent' | 'neutral'> = { karaoke: 'primary', lyrics: 'accent', official_mv: 'neutral', other: 'neutral' };

export function KindBadge({ kind }: { kind: VideoKind }) {
  const t = useT();
  return <Badge tone={KIND_TONE[kind]}>{t.raw(`search.kind.${kind}`)}</Badge>;
}

/** Star button: keep a song in the favorites of this browser (M17). */
export function FavoriteButton({ song, className }: { song: SongLike; className?: string }) {
  const t = useT();
  const enabled = useFeature('favorites');
  const active = useLibrary((state) => state.favorites.some((item) => item.videoId === song.videoId));
  if (!enabled || !song.title.trim()) return null;
  const label = active ? t('favorites.remove') : t('favorites.add');
  return (
    <Button
      variant="ghost"
      icon="star"
      iconOnly
      pressed={active}
      aria-label={label}
      title={label}
      data-testid="favorite-toggle"
      className={cn(active && '[&_svg]:fill-current', className)}
      onClick={() => {
        const now = useLibrary.getState().toggleFavorite(song);
        toast.show(now ? t('favorites.added') : t('favorites.removed'), { tone: 'success', durationMs: 2000 });
      }}
    />
  );
}

/** The "reserved" confirmation currently on screen, if any. */
let reservedToast: number | null = null;

/** Why a song could not be played or reserved (in a room also: no connection, or not allowed by the host). */
/** The song that was on screen (`before`) went back to the front of the list (see `playNow`): say so. */
export function announceRequeued(t: Translator, before: QueueEntry | null, state: QueueState): void {
  if (before && state.items[0]?.id === before.id) toast.show(t('queue.requeued', { title: songTitle(before.video, t) }), { durationMs: 3500 });
}

const queueErrorText = (code: string, t: Translator): string => t(roomErrorKey(code));

/** "Play now" and "Reserve" with their messages — the same behaviour wherever a song is listed. */
export function useSongActions(): { playNow: (song: SongLike) => void; reserve: (song: SongLike) => void } {
  const t = useT();
  return useMemo(
    () => ({
      playNow: (song) => {
        const before = useSession.getState().queue.current;
        const result = playNow(song);
        if (!result.ok) toast.show(queueErrorText(result.error, t), { tone: 'warning' });
        else announceRequeued(t, before, result.state);
      },
      reserve: (song) => {
        const result = reserve(song);
        if (!result.ok) {
          toast.show(queueErrorText(result.error, t), { tone: 'warning' });
          return;
        }
        // A reservation made while nothing is on screen starts right away — the player says so itself.
        if (result.currentChanged) return;
        whenDone(result, () => {
          // Reserving several songs in a row shows one confirmation at a time, not a pile.
          if (reservedToast !== null) toast.dismiss(reservedToast);
          reservedToast = toast.show(t('search.reservedToast', { title: songTitle(song, t) }), { tone: 'success', durationMs: 2500 });
        });
      },
    }),
    [t],
  );
}

export function PlayReserveButtons({ song }: { song: SongLike & { playback?: PlaybackStatus | undefined } }) {
  const t = useT();
  const actions = useSongActions();
  // In a room, replacing the song on screen is for the host and the guests the host trusts with it.
  const mayPlayNow = useRoom((state) => state.rights.playNow);
  // On a phone remote the video belongs to the screen of the room; the link then only opens YouTube here.
  const playsHere = useRoom((state) => state.phase !== 'active' || state.me?.device === 'screen');
  const blocked = song.playback === 'blocked';
  /**
   * A video the official player refuses here (or probably refuses) can be sung on YouTube itself:
   * the link opens it there and, on the device that plays the songs, puts it on screen as "being
   * sung on YouTube" so that the reserved songs continue afterwards. Nothing is worked around.
   */
  const onYouTube =
    blocked || song.playback === 'suspect' ? (
      <a
        href={youtubeWatchUrl(song.videoId)}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="song-open-youtube"
        className={
          blocked && mayPlayNow
            ? 'gk-focusable inline-flex min-h-11 items-center justify-center gap-2 rounded-skin-pill bg-primary px-4 font-semibold text-on-primary hover:opacity-90'
            : 'gk-focusable inline-flex min-h-11 items-center justify-center gap-2 rounded-skin-pill border border-line bg-surface-alt px-4 font-semibold text-fg hover:border-primary-text'
        }
        onClick={() => {
          if (!playsHere || !mayPlayNow) return;
          expectExternal(song.videoId);
          actions.playNow(song);
        }}
      >
        <Icon name="external" />
        {t('player.error.openOnYouTube')}
      </a>
    ) : null;
  return (
    <>
      {blocked ? onYouTube : null}
      {mayPlayNow && !blocked ? (
        <Button variant="primary" icon="play" data-testid="play-now" onClick={() => actions.playNow(song)}>
          {t('search.playNow')}
        </Button>
      ) : null}
      <Button variant={mayPlayNow ? 'secondary' : 'primary'} icon="plus" data-testid="reserve" onClick={() => actions.reserve(song)}>
        {t('search.reserve')}
      </Button>
      {blocked ? null : onYouTube}
    </>
  );
}

export interface SongCardProps {
  song: SongLike & { trusted?: boolean; playback?: PlaybackStatus | undefined; version?: SongVersion | undefined };
  /** Buttons under the text (default: play now + reserve). */
  children?: ReactNode;
  testId?: string;
  /** Extra line under the channel (e.g. a note about the video). */
  note?: ReactNode;
  /** The card carries a version picker, which already shows the chosen version. */
  versionPicker?: boolean;
}

/** One song in a list: thumbnail, title, channel, length, kind and its actions (work order §4.5). */
export function SongCard({ song, children, testId = 'song-card', note, versionPicker = false }: SongCardProps) {
  const t = useT();
  const title = songTitle(song, t);
  const duration = formatDuration(song.durationSec);
  return (
    <li data-testid={testId} data-video-id={song.videoId} data-kind={song.kind} data-playback={song.playback ?? ''} className="flex flex-col gap-2 rounded-skin-md border border-line bg-surface p-2.5">
      <div className="flex gap-3">
        <Thumbnail videoId={song.videoId} className="w-28 self-start sm:w-32" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-start gap-1">
            <h3 className="gk-clamp-2 min-w-0 flex-1 font-semibold leading-snug" title={title} dir="auto" data-testid="song-title">
              {title}
            </h3>
            <FavoriteButton song={song} className="-me-1 -mt-1.5" />
          </div>
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted">
            {song.channelTitle ? (
              <span className="min-w-0 truncate" dir="auto" data-testid="song-channel">
                {song.channelTitle}
              </span>
            ) : null}
            {duration ? (
              <span className="shrink-0 tabular-nums" data-testid="song-duration" aria-label={t('search.duration', { duration })}>
                {duration}
              </span>
            ) : null}
          </p>
          {/* Labels, not text to copy: a tap must not open Chrome's dictionary sheet (D-159). */}
          <div className="flex min-w-0 select-none flex-wrap gap-1.5" data-testid="song-badges">
            <KindBadge kind={song.kind} />
            <DanceBadge videoId={song.videoId} />
            {/* With a version picker on the card the chosen version is already shown there. */}
            {song.version && song.version !== 'standard' && !versionPicker ? (
              <Badge tone="neutral" data-testid="song-version-badge">
                {t.raw(`search.version.${song.version}`)}
              </Badge>
            ) : null}
            {song.playback === 'blocked' ? (
              <span data-testid="song-blocked" className="inline-flex min-w-0 max-w-full">
                <Badge tone="warning" className="max-w-full whitespace-normal text-start [overflow-wrap:anywhere]">
                  <Icon name="alert" size="1em" />
                  {t('search.blockedHere')}
                </Badge>
              </span>
            ) : song.playback === 'suspect' ? (
              <span data-testid="song-suspect" className="inline-flex min-w-0 max-w-full">
                <Badge tone="warning" className="max-w-full whitespace-normal text-start [overflow-wrap:anywhere]">
                  <Icon name="alert" size="1em" />
                  {t('search.maybeBlocked')}
                </Badge>
              </span>
            ) : song.trusted ? (
              <Badge tone="success">
                <Icon name="check" size="1em" />
                {t('search.trusted')}
              </Badge>
            ) : song.playback === 'ok' ? (
              <span data-testid="song-played-here" className="inline-flex min-w-0 max-w-full">
                <Badge tone="success" className="max-w-full whitespace-normal text-start [overflow-wrap:anywhere]">
                  <Icon name="check" size="1em" />
                  {t('search.playedHere')}
                </Badge>
              </span>
            ) : null}
          </div>
          {song.playback === 'blocked' ? (
            <p className="text-xs text-muted" data-testid="song-blocked-note">
              {t('search.blockedHere.note')}
            </p>
          ) : song.playback === 'suspect' ? (
            <p className="text-xs text-muted" data-testid="song-suspect-note">
              {t('search.maybeBlocked.note')}
            </p>
          ) : null}
          {note}
        </div>
      </div>
      {/* The actions share one row; when their labels do not fit side by side (narrow screen, wide font,
          long translation) each takes a full row instead of breaking a word. */}
      <div className="flex flex-wrap gap-2 [&>*]:flex-auto [&>*]:whitespace-nowrap">{children ?? <PlayReserveButtons song={song} />}</div>
    </li>
  );
}
