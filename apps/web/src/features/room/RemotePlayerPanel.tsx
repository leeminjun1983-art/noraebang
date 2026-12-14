'use client';

import { useEffect, useState } from 'react';
import type { QueueEntry } from '@gk/queue';
import { ROOM_DANCE_DIFFICULTIES, ROOM_LYRICS_MODES, type RoomDanceDifficulty, type RoomDisplay, type RoomLyricsMode } from '@gk/rooms';
import { TARGET_SCRIPTS, formatDuration, isTargetScript } from '@gk/shared-types';
import { Button, Dialog, EmptyState, Notice, Panel, Segmented, SelectField, Switch } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { SCRIPT_LABEL } from '@/features/lyrics/shared';
import { MicButton } from '@/features/mic/MicPanel';
import { NowPlayingBar } from '@/features/player/PlayerPanel';
import { useConfig, useFeature, useSkins } from '@/state/config';
import { usePlayer } from '@/state/player';
import { hasScreen, roomPosition, sendRoomCommand, useRoom } from '@/state/room';
import { useSession } from '@/state/session';
import { openSearch } from '@/state/ui';

/** How far the song on the screen is — an estimate from the screen's last report. */
function RemoteProgress({ entry }: { entry: QueueEntry }) {
  const t = useT();
  const [position, setPosition] = useState(0);

  useEffect(() => {
    const tick = () => setPosition(Math.floor(roomPosition()));
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [entry.id]);

  const duration = entry.video.durationSec;
  const share = duration && duration > 0 ? Math.min(100, (position / duration) * 100) : 0;
  return (
    <div className="flex items-center gap-2 border-b border-line bg-surface px-3 pb-2 text-xs tabular-nums text-muted md:border-x" data-testid="remote-progress" data-position={position}>
      <span>{formatDuration(position)}</span>
      <span
        className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-alt"
        role="progressbar"
        aria-label={t('remote.position')}
        aria-valuemin={0}
        aria-valuemax={duration ?? undefined}
        aria-valuenow={position}
        aria-valuetext={formatDuration(position)}
      >
        <span className="block h-full rounded-full bg-primary" style={{ width: `${share}%` }} />
      </span>
      {duration ? <span>{formatDuration(duration)}</span> : null}
    </div>
  );
}

/**
 * How the screen of the room shows the songs (work order §9.1 "가사 모드 변경", "스킨 변경"):
 * lyrics mode, the script of the pronunciation lyrics, the skin, and Dance Coach with its
 * difficulty and character (§14, §15). The phone keeps its own
 * settings for its own lyrics view.
 */
function ScreenSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const display = useRoom((state) => state.snapshot?.display ?? null);
  const allowed = useRoom((state) => state.rights.display);
  const lyricsOn = useFeature('lyrics');
  const pronunciationOn = useFeature('pronunciation');
  const danceOn = useFeature('danceCoach');
  const characters = useConfig((state) => state.config.dance.characters.enabled);
  const { skins } = useSkins();
  const change = (patch: Partial<RoomDisplay>) => void sendRoomCommand({ type: 'display', patch });
  const modes = ROOM_LYRICS_MODES.filter((mode) => pronunciationOn || mode === 'original' || mode === 'hidden');

  return (
    <Dialog open={open} onClose={onClose} title={t('remote.screenSettings')} closeLabel={t('common.close')} variant="sheet" size="sm" testId="screen-settings">
      {!display ? null : (
        <div className="flex flex-col gap-4">
          {!allowed ? (
            <Notice tone="info" quiet testId="screen-settings-locked">
              {t('queue.notAllowed')}
            </Notice>
          ) : null}
          <fieldset disabled={!allowed} className="flex min-w-0 flex-col gap-4 disabled:opacity-60">
            {lyricsOn ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-muted">{t('remote.screenLyrics')}</span>
                <Segmented<RoomLyricsMode>
                  label={t('remote.screenLyrics')}
                  value={modes.includes(display.lyricsMode) ? display.lyricsMode : 'original'}
                  options={modes.map((mode) => ({ value: mode, label: t.raw(`lyrics.mode.short.${mode}`) }))}
                  testId="screen-lyrics-mode"
                  onChange={(lyricsMode) => change({ lyricsMode })}
                />
              </div>
            ) : null}
            {lyricsOn && pronunciationOn ? (
              <SelectField
                label={t('pron.target')}
                value={display.lyricsTarget ?? ''}
                data-testid="screen-lyrics-target"
                options={[{ value: '', label: t('remote.screenAuto') }, ...TARGET_SCRIPTS.map((script) => ({ value: script, label: t(SCRIPT_LABEL[script]) }))]}
                onChange={(event) => change({ lyricsTarget: isTargetScript(event.target.value) ? event.target.value : null })}
              />
            ) : null}
            <SelectField
              label={t('remote.screenSkin')}
              value={display.skin ?? ''}
              data-testid="screen-skin"
              options={[{ value: '', label: t('remote.screenSkinDefault') }, ...skins.map((skin) => ({ value: skin.id, label: t.raw(`settings.skin.${skin.id}`, undefined, skin.label) }))]}
              onChange={(event) => change({ skin: event.target.value || null })}
            />
            {danceOn ? (
              <div className="flex flex-col gap-3 border-t border-line pt-4" data-testid="screen-dance-section">
                <Switch checked={display.dance} label={t('remote.screenDance')} testId="screen-dance" onChange={(dance) => change({ dance })} />
                {display.dance ? (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <span className="text-sm font-medium text-muted">{t('dance.difficulty')}</span>
                      <Segmented<RoomDanceDifficulty>
                        label={t('dance.difficulty')}
                        value={display.danceDifficulty}
                        options={ROOM_DANCE_DIFFICULTIES.map((value) => ({ value, label: t.raw(`dance.difficulty.${value}`) }))}
                        testId="screen-dance-difficulty"
                        onChange={(danceDifficulty) => change({ danceDifficulty })}
                      />
                    </div>
                    <SelectField
                      label={t('remote.screenDanceCharacter')}
                      value={display.danceCharacter ?? ''}
                      data-testid="screen-dance-character"
                      options={[
                        { value: '', label: t('remote.screenDanceCharacterDefault') },
                        ...characters.map((id) => ({ value: id, label: t.raw(`dance.character.${id}`, undefined, id) })),
                      ]}
                      onChange={(event) => change({ danceCharacter: event.target.value || null })}
                    />
                  </>
                ) : null}
              </div>
            ) : null}
          </fieldset>
        </div>
      )}
    </Dialog>
  );
}

/**
 * The top of a phone remote (work order §9.1): the song on the screen with play / pause / next,
 * how far it is, and the settings of the screen. There is no video here — the screen plays it.
 */
export function RemotePlayerPanel() {
  const t = useT();
  const current = useSession((state) => state.queue.current);
  const phase = useSession((state) => state.queue.phase);
  const screenOn = useRoom((state) => hasScreen(state.snapshot));
  const status = usePlayer((store) => store.state.status);
  // The screen says the song is being sung on YouTube itself.
  const external = useRoom((state) => state.playback?.status === 'external');
  const [settingsOpen, setSettingsOpen] = useState(false);

  const screenButton = (
    <Button variant="ghost" icon="tv" iconOnly aria-label={t('remote.screenSettings')} title={t('remote.screenSettings')} data-testid="open-screen-settings" onClick={() => setSettingsOpen(true)} />
  );

  return (
    <div className="flex flex-col bg-canvas" data-testid="remote-player" data-screen={screenOn ? 'on' : 'off'}>
      {current ? (
        <>
          <NowPlayingBar entry={current} statusLabel={!screenOn ? t('remote.noDisplayShort') : external ? t('player.external.status') : undefined}>
            <MicButton />
            {screenButton}
          </NowPlayingBar>
          <RemoteProgress entry={current} />
        </>
      ) : (
        <Panel testId="remote-idle" className="max-md:m-3">
          <EmptyState
            icon="music"
            title={phase === 'finished' ? t('player.finished.title') : t('player.empty.title')}
            body={t('remote.emptyBody')}
            action={
              <>
                <Button variant="primary" icon="search" onClick={openSearch}>
                  {t('player.finished.search')}
                </Button>
                <Button icon="tv" data-testid="open-screen-settings" onClick={() => setSettingsOpen(true)}>
                  {t('remote.screenSettings')}
                </Button>
                <MicButton withLabel />
              </>
            }
          />
        </Panel>
      )}
      {!screenOn ? (
        <Notice tone="warning" testId="remote-no-screen" className="m-2">
          {t('remote.noDisplay')}
        </Notice>
      ) : status === 'blocked' ? (
        <Notice tone="warning" testId="remote-blocked" className="m-2">
          {t('remote.tvNeedsTap')}
        </Notice>
      ) : null}
      <ScreenSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
