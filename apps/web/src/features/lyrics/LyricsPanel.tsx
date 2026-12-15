'use client';

import { COMMON_ERRORS } from '@gk/shared-types';
import './lyrics.css';
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { PairSupport, TargetScript } from '@gk/pronunciation';
import type { QueueEntry } from '@gk/queue';
import { defaultScriptFor } from '@gk/settings/public';
import { Badge, Button, EmptyState, Icon, Notice, Segmented, Spinner, cn } from '@gk/ui';
import { LYRICS_MODES, type LyricsMode } from '@gk/user-prefs';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { useConfig, useFeature, useSkins } from '@/state/config';
import { useLyrics } from '@/state/lyrics';
import { usePrefs } from '@/state/prefs';
import { useSession } from '@/state/session';
import { LyricsLines, type LinesAppearance, type LinesMode } from './LyricsLines';
import { LyricsSettingsDialog } from './LyricsSettingsDialog';
import { formatOffset, highlightColors, OFFSET_STEP_SEC, SCRIPT_LABEL, SCRIPT_SHORT } from './shared';
import { SuggestDialog } from './SuggestDialog';
import { useActiveLine } from '@/lib/use-active-line';

const LEVEL_TONE = { supported: 'success', limited: 'warning', unsupported: 'neutral', same: 'neutral' } as const;

const isConvertible = (pair: PairSupport | null | undefined): boolean => pair?.level === 'supported' || pair?.level === 'limited';

/** The song the lyrics are asked for: the parsed song title when the search found one. */
function songOf(entry: QueueEntry | null) {
  if (!entry) return null;
  return { videoId: entry.video.videoId, title: entry.video.songTitle || entry.video.title, artist: entry.video.artist };
}

/**
 * M05 / M06 — the lyrics of the song on screen (work order §7, §8): the original words, their
 * pronunciation in a script the singer reads, or both. It is a panel of its own and is never
 * drawn over the video. Without lyrics the panel says so and everything else keeps working.
 */
export function LyricsPanel({ className }: { className?: string }) {
  const t = useT();
  const locale = useLocale();
  const current = useSession((state) => state.queue.current);
  const pronunciationOn = useFeature('pronunciation');
  const suggestionsOn = useFeature('pronunciationSuggestions');
  const pronunciationConfig = useConfig((state) => state.config.pronunciation);
  const prefs = usePrefs((state) => state.prefs.lyrics);
  const updateLyrics = usePrefs((state) => state.updateLyrics);
  const { skins, activeId } = useSkins();
  const status = useLyrics((state) => state.status);
  const errorCode = useLyrics((state) => state.errorCode);
  const lyrics = useLyrics((state) => state.lyrics);
  const matchedBy = useLyrics((state) => state.matchedBy);
  const support = useLyrics((state) => state.support);
  const pronunciation = useLyrics((state) => state.pronunciation);
  const offsets = useLyrics((state) => state.offsets);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);

  const song = useMemo(() => songOf(current), [current]);
  const videoId = song?.videoId ?? null;
  const songTitle = song?.title ?? '';
  const songArtist = song?.artist ?? '';

  useEffect(() => {
    useLyrics.getState().hydrateOffsets();
  }, []);

  // Ask for the lyrics of the song on screen (again once a song added by link learns its title).
  useEffect(() => {
    void useLyrics.getState().load(videoId ? { videoId, title: songTitle, artist: songArtist } : null);
  }, [videoId, songTitle, songArtist]);

  // ---- which script, and what it can offer ----------------------------------------------------
  const target: TargetScript = prefs.target ?? defaultScriptFor(pronunciationConfig, locale);
  const pairs: PairSupport[] = pronunciationOn && support ? support : [];
  const offered = pairs.length > 0;
  const pair = pairs.find((entry) => entry.target === target) ?? null;
  const convertible = isConvertible(pair);
  const otherScripts = pairs.filter((entry) => entry.target !== target && isConvertible(entry)).map((entry) => entry.target);

  // Without pronunciation lyrics the choice is between showing and hiding.
  const mode: LyricsMode = !offered && (prefs.mode === 'pronunciation' || prefs.mode === 'both') ? 'original' : prefs.mode;
  const wantsPronunciation = mode === 'pronunciation' || mode === 'both';
  const entry = pronunciation[target];
  const lyricsId = lyrics?.id ?? null;

  useEffect(() => {
    if (lyricsId && wantsPronunciation && convertible) void useLyrics.getState().loadPronunciation(target);
  }, [lyricsId, wantsPronunciation, convertible, target]);

  const converted = wantsPronunciation && convertible && entry?.status === 'ready' ? entry.data : null;
  // The suggestion form belongs to the pronunciation on screen: when that goes (next song, another
  // script), the form goes with it and does not come back by itself.
  const canSuggest = converted !== null;
  useEffect(() => {
    if (!canSuggest) setSuggestOpen(false);
  }, [canSuggest]);
  // "Pronunciation only" shows the original until the pronunciation is there (or when there is none).
  const linesMode: LinesMode = mode === 'pronunciation' && converted ? 'pronunciation' : mode === 'both' ? 'both' : 'original';

  // ---- sync -------------------------------------------------------------------------------------
  const offsetSec = videoId ? (offsets[videoId] ?? 0) : 0;
  const synced = lyrics?.synced === true;
  const activeIndex = useActiveLine(lyrics?.lines ?? [], synced && mode !== 'hidden', offsetSec * 1000);
  const nudge = (delta: number) => {
    if (videoId) useLyrics.getState().setOffset(videoId, Math.round((offsetSec + delta) * 10) / 10);
  };

  // ---- appearance -------------------------------------------------------------------------------
  const skin = skins.find((item) => item.id === activeId) ?? skins[0];
  const highlight = highlightColors(prefs.highlightColor, skin?.tokens.colors.surfaceAlt ?? '');
  const appearance: LinesAppearance = { fontScale: prefs.fontScale, lineHeight: prefs.lineHeight, pronScale: prefs.pronScale, markColor: highlight.markColor, textColor: highlight.textColor };

  const guessed = converted ? [...new Set(converted.lines.flatMap((line) => line.guessed))].slice(0, 12) : [];
  const modeOptions = LYRICS_MODES.filter((value) => offered || value === 'original' || value === 'hidden').map((value) => ({
    value,
    label: t.raw(`lyrics.mode.short.${value}`),
  }));
  const ready = status === 'ready' && lyrics !== null && current !== null;

  let body: ReactNode;
  let state: string;
  if (!current) {
    state = 'idle';
    body = <EmptyState icon="lyrics" title={t('lyrics.idle.title')} body={t('lyrics.idle.body')} testId="lyrics-idle" />;
  } else if (status === 'loading' || status === 'idle') {
    state = 'loading';
    body = (
      <div className="flex justify-center p-6">
        <Spinner label={t('lyrics.loading')} />
      </div>
    );
  } else if (status === 'error') {
    state = 'error';
    body = (
      <Notice
        tone="warning"
        className="m-3"
        testId="lyrics-error"
        action={
          <Button icon="restart" data-testid="lyrics-retry" onClick={() => void useLyrics.getState().load(song, { force: true })}>
            {t('common.retry')}
          </Button>
        }
      >
        <span data-testid="lyrics-error-reason" data-code={errorCode ?? ''}>
          {errorCode === COMMON_ERRORS.NETWORK_ERROR ? t('error.serverUnreachable') : errorCode === COMMON_ERRORS.RATE_LIMITED ? t('error.rateLimited') : t('lyrics.failed')}
        </span>
      </Notice>
    );
  } else if (!lyrics) {
    // Karaoke and lyric videos carry the words in the picture: say so instead of "no lyrics".
    const inVideo = current.video.kind === 'karaoke' || current.video.kind === 'lyrics';
    state = inVideo ? 'in-video' : 'none';
    body = inVideo ? (
      <EmptyState icon="lyrics" title={t('lyrics.inVideo.title')} body={t('lyrics.inVideo.body')} testId="lyrics-in-video" />
    ) : (
      <EmptyState icon="lyrics" title={t('lyrics.none.title')} body={t('lyrics.none.body')} testId="lyrics-none" />
    );
  } else if (mode === 'hidden') {
    state = 'ready';
    body = (
      <p className="px-4 py-3 text-sm text-muted" data-testid="lyrics-hidden">
        {t('lyrics.hidden')}
      </p>
    );
  } else {
    state = 'ready';
    body = (
      <>
        {/* What the singer must not miss stays above the lines; everything else scrolls with them. */}
        {wantsPronunciation && pair?.level === 'unsupported' ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 pb-2 text-sm text-muted" role="status" data-testid="pron-unsupported">
            <p className="min-w-0">
              {t('pron.unsupported')}
              {otherScripts.length === 0 && !pairs.some((item) => item.level === 'same') ? ` ${t('pron.noneAvailable')}` : null}
            </p>
            {otherScripts.map((script) => (
              <Button key={script} size="sm" data-testid={`pron-switch-${script}`} onClick={() => updateLyrics({ target: script })}>
                {t('pron.switchTo', { script: t(SCRIPT_LABEL[script]) })}
              </Button>
            ))}
          </div>
        ) : null}
        {wantsPronunciation && convertible && entry?.status === 'loading' ? (
          <div className="px-4 pb-2 text-sm" data-testid="pron-loading">
            <Spinner label={t('pron.loading')} />
          </div>
        ) : null}
        {wantsPronunciation && convertible && entry?.status === 'error' ? (
          <Notice
            tone="warning"
            className="mx-3 mb-2"
            testId="pron-error"
            action={
              <Button icon="restart" data-testid="pron-retry" onClick={() => void useLyrics.getState().loadPronunciation(target, { force: true })}>
                {t('common.retry')}
              </Button>
            }
          >
            {t('pron.failed')}
          </Notice>
        ) : null}

        <LyricsLines
          lines={lyrics.lines}
          pronunciation={converted?.lines ?? null}
          mode={linesMode}
          language={lyrics.language}
          target={target}
          synced={synced}
          activeIndex={activeIndex}
          appearance={appearance}
          label={t('lyrics.title')}
          currentLabel={t('lyrics.currentLine')}
          correctedLabel={t('pron.edited')}
          testId="lyrics-lines"
          before={
            !synced || converted ? (
              <div className="flex flex-col gap-1 px-4 pt-1 text-center text-xs text-muted">
                {!synced ? (
                  <p role="status" data-testid="lyrics-unsynced">
                    {t('lyrics.unsynced.short')}
                  </p>
                ) : null}
                {converted ? <p data-testid="pron-disclaimer">{t('pron.disclaimer')}</p> : null}
              </div>
            ) : null
          }
          after={
            <div className="flex flex-col gap-2 border-t border-line px-4 py-3 text-sm text-muted" data-testid="lyrics-notes">
              {!synced ? <p>{t('lyrics.unsynced')}</p> : null}
              {matchedBy === 'title' ? <p data-testid="lyrics-by-title">{t('lyrics.matchedByTitle')}</p> : null}
              {converted ? (
                <>
                  {pair?.level === 'limited' ? <p data-testid="pron-limited">{t('pron.limited')}</p> : null}
                  {guessed.length > 0 ? <p data-testid="pron-guessed">{t('pron.guessed', { words: guessed.join(', ') })}</p> : null}
                  {pair && pair.limits.length > 0 ? (
                    <details data-testid="pron-limits">
                      <summary className="gk-focusable min-h-11 cursor-pointer rounded-skin-sm py-2.5 font-medium text-fg">{t('pron.limits.title')}</summary>
                      <ul className="ms-5 mt-1 list-disc">
                        {pair.limits.map((limit) => (
                          <li key={limit}>{t.raw(`pron.limit.${limit}`)}</li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                  {suggestionsOn ? (
                    <div>
                      <Button icon="info" data-testid="pron-suggest-open" onClick={() => setSuggestOpen(true)}>
                        {t('pron.suggest')}
                      </Button>
                    </div>
                  ) : null}
                </>
              ) : null}
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="lyrics-source" data-rights={lyrics.source.rights}>
                <Badge>{t.raw(`lyrics.rights.${lyrics.source.rights}`)}</Badge>
                <span className="min-w-0">{t('lyrics.rights', { source: lyrics.source.attribution })}</span>
              </p>
            </div>
          }
        />
      </>
    );
  }

  return (
    <section
      className={cn('gk-lyrics-panel flex min-h-0 flex-col rounded-skin-lg border border-line shadow-skin-sm max-md:rounded-none max-md:border-x-0', className)}
      style={{ '--gk-lyrics-bg': String(prefs.bgOpacity) } as CSSProperties}
      aria-label={t('lyrics.title')}
      data-testid="lyrics-panel"
      data-status={state}
      data-mode={mode}
      data-target={target}
      data-synced={ready ? synced : undefined}
      data-lyrics-id={ready ? (lyricsId ?? undefined) : undefined}
    >
      {/*
        Groups of controls flow like words and wrap as rows on narrow screens; the settings button
        keeps the top corner and only the first row makes room for it.
      */}
      <div className="gk-lyrics-toolbar">
        {/* First row: the title or the display modes, and the settings button at its end (never on a row of its own). */}
        <div className="gk-lyrics-toolrow">
        {/* The controls name the panel once there are lyrics; phones say "Lyrics" on the tab. */}
        <h2 className={cn('gk-lyrics-toolgroup gk-lyrics-toolgroup--first min-h-11 font-display text-lg font-bold', ready ? 'sr-only' : 'max-md:sr-only')}>
          <Icon name="lyrics" aria-hidden="true" />
          {t('lyrics.title')}
        </h2>
        {ready ? (
          <div className="gk-lyrics-toolgroup gk-lyrics-toolgroup--first">
            <Segmented size="sm" label={t('lyrics.mode')} value={mode} options={modeOptions} onChange={(next) => updateLyrics({ mode: next })} testId="lyrics-mode" />
          </div>
        ) : null}
        <Button
          variant="ghost"
          icon="settings"
          iconOnly
          aria-label={t('lyrics.settings')}
          title={t('lyrics.settings')}
          data-testid="lyrics-settings-open"
          className="gk-lyrics-toolbar-end"
          onClick={() => setSettingsOpen(true)}
        />
        </div>
        {ready && wantsPronunciation ? (
          <div className="gk-lyrics-toolgroup">
            <Segmented
              size="sm"
              label={t('pron.target')}
              value={target}
              testId="lyrics-target"
              onChange={(next) => updateLyrics({ target: next })}
              options={pairs.map((item) => ({ value: item.target, label: t(SCRIPT_SHORT[item.target]) }))}
            />
            {pair ? (
              <Badge tone={LEVEL_TONE[pair.level]} className="shrink-0">
                <span data-testid="lyrics-support" data-level={pair.level}>
                  {t.raw(`pron.level.${pair.level}`)}
                </span>
              </Badge>
            ) : null}
          </div>
        ) : null}
        {ready && mode !== 'hidden' && synced && videoId ? (
          <div className="gk-lyrics-toolgroup text-sm" role="group" aria-label={t('lyrics.offset')} data-testid="lyrics-offset">
            <Badge tone="success" className="shrink-0">
              <span data-testid="lyrics-synced">{t('lyrics.synced')}</span>
            </Badge>
            <Button aria-label={t('lyrics.offset.earlierBy', { seconds: OFFSET_STEP_SEC })} data-testid="lyrics-offset-earlier" onClick={() => nudge(-OFFSET_STEP_SEC)}>
              {t('lyrics.offset.earlier')}
            </Button>
            <output className="min-w-14 text-center font-semibold tabular-nums" aria-label={t('lyrics.offset')} data-testid="lyrics-offset-value" data-seconds={offsetSec}>
              {t('lyrics.offset.value', { seconds: formatOffset(offsetSec) })}
            </output>
            <Button aria-label={t('lyrics.offset.laterBy', { seconds: OFFSET_STEP_SEC })} data-testid="lyrics-offset-later" onClick={() => nudge(OFFSET_STEP_SEC)}>
              {t('lyrics.offset.later')}
            </Button>
          </div>
        ) : null}
      </div>

      {body}

      <LyricsSettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        target={target}
        videoId={ready && synced ? videoId : null}
        sample={ready && lyrics ? lyrics.lines.filter((line) => line.text !== '').slice(0, 2) : []}
        sampleLanguage={lyrics?.language ?? 'und'}
      />
      {suggestOpen && ready && lyrics && converted ? (
        <SuggestDialog onClose={() => setSuggestOpen(false)} lyrics={lyrics} pronunciation={converted} target={target} initialLine={activeIndex} />
      ) : null}
    </section>
  );
}
