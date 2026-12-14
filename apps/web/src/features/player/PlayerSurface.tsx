'use client';

import { useEffect, useRef } from 'react';
import type { QueueEntry } from '@gk/queue';
import { PLAYER_ERRORS, createPlayerController, type PlayerController } from '@gk/youtube-player';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { reportPlayback } from '@/lib/playback-report';
import { useConfig } from '@/state/config';
import { useLibrary } from '@/state/library';
import { usePlayer } from '@/state/player';
import { externalFor, useExternal } from '@/state/external';
import { advance, clearPlaybackPosition, readPlaybackPosition, savePlaybackPosition, useSession } from '@/state/session';

const POSITION_SAVE_MS = 5000;

/**
 * Player errors that are a property of the video (the same for every visitor): refused outside
 * YouTube, removed or private, not a video. A browser that cannot decode a video says nothing
 * about the video, so that is not reported.
 */
const VIDEO_REFUSED: readonly string[] = [PLAYER_ERRORS.PLAYER_EMBED_BLOCKED, PLAYER_ERRORS.PLAYER_VIDEO_NOT_FOUND, PLAYER_ERRORS.PLAYER_INVALID_VIDEO];

/**
 * The video: the official YouTube embedded player, driven through `@gk/youtube-player`.
 *
 * One player lives for as long as songs are being played and is reused from song to song (mobile
 * browsers keep allowing playback in a player the user has already started). Nothing is ever
 * drawn over it and its own controls stay visible (work order §5.2).
 */
export function PlayerSurface({ entry }: { entry: QueueEntry }) {
  const t = useT();
  const locale = useLocale();
  const hostRef = useRef<HTMLDivElement>(null);
  const entryRef = useRef(entry);
  entryRef.current = entry;
  /** The reservation the player was last asked to play. */
  const loadedEntryId = useRef<string | null>(null);
  /** The reservation that was already added to "recently played". */
  const historyEntryId = useRef<string | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    /** Once a song really plays: learn the title of a song added by link, and remember it. */
    const notePlaying = (controller: PlayerController) => {
      const playing = entryRef.current;
      if (!playing.video.title) {
        const data = controller.getVideoData();
        if (data) {
          useSession.getState().dispatch({ type: 'describe', videoId: playing.video.videoId, title: data.title, channelTitle: data.author, durationSec: controller.getDuration() || null });
        }
      }
      if (historyEntryId.current === playing.id || !useConfig.getState().config.features.favorites) return;
      const latest = useSession.getState().queue.current;
      if (latest && latest.id === playing.id && latest.video.title) {
        useLibrary.getState().addHistory(latest.video);
        historyEntryId.current = playing.id;
      }
    };

    const controller = createPlayerController({
      container: host,
      locale,
      onState: (state) => {
        usePlayer.getState().setState(state);
        if (state.status === 'playing') {
          notePlaying(controller);
          // The video really plays inside this site: the search ranking learns from that.
          reportPlayback(entryRef.current.video.videoId, 'ok', locale);
        } else if (state.status === 'error' && state.error && VIDEO_REFUSED.includes(state.error.code)) {
          reportPlayback(entryRef.current.video.videoId, 'blocked', locale, state.error.code);
        }
      },
      onEnded: () => {
        clearPlaybackPosition();
        advance('ended', loadedEntryId.current);
      },
    });
    usePlayer.getState().attach(controller);

    const timer = setInterval(() => {
      if (controller.getState().status !== 'playing') return;
      savePlaybackPosition(entryRef.current.id, controller.getCurrentTime());
      notePlaying(controller);
    }, POSITION_SAVE_MS);

    return () => {
      clearInterval(timer);
      usePlayer.getState().detach(controller);
      controller.destroy();
    };
  }, [locale]);

  // A new reservation on screen → load its video (also when it is the same video again).
  useEffect(() => {
    const controller = usePlayer.getState().controller;
    if (!controller) return;
    const next = entryRef.current;
    loadedEntryId.current = next.id;
    usePlayer.getState().setEntry(next.id);
    // Being sung on YouTube itself: nothing is played here meanwhile.
    if (externalFor(next)) {
      controller.stop();
      return;
    }
    controller.load(next.video.videoId, { startSeconds: readPlaybackPosition(next.id, next.video.durationSec) });
  }, [entry.id, entry.video.videoId]);

  // The visitor opened the song on YouTube from the "cannot be played here" notice: stop the player here.
  const external = useExternal((store) => store.active !== null && store.active.entryId === entry.id);
  useEffect(() => {
    if (external) usePlayer.getState().controller?.stop();
  }, [external]);

  return (
    <div className="gk-video-frame" role="region" aria-label={t('player.region')} data-testid="player-frame">
      <div ref={hostRef} data-player-host data-testid="player-host" className="absolute inset-0 h-full w-full" />
    </div>
  );
}
