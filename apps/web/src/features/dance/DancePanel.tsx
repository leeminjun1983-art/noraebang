'use client';

import './dance.css';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { MOVES, TAPS_NEEDED, summarizeProgress, type TimelineMove, type TimelineSection } from '@gk/dance-coach';
import { crewCharacters, resolveCharacter, type StageNotice } from '@gk/dance-characters';
import type { MessageKey } from '@gk/i18n';
import { Badge, Button, EmptyState, Icon, Notice, Segmented, SelectField, Spinner, Switch, cn } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { useActiveLine } from '@/lib/use-active-line';
import { useConfig, useFeature, useSearchCountry, useSkins } from '@/state/config';
import { useDance } from '@/state/dance';
import { DANCE_CREWS, DANCE_STAGES, type DanceCrew, type DanceStageChoice } from '@gk/user-prefs';
import { useDanceVideo, type DanceVideoCandidate, type DanceVideoStatus } from '@/state/dance-video';
import { useLyrics } from '@/state/lyrics';
import { usePlayer } from '@/state/player';
import { usePrefs } from '@/state/prefs';
import { playingEntry, useSession } from '@/state/session';
import { useUi } from '@/state/ui';
import { useLayout } from '@/shell/layout';
import { CameraCoach } from './CameraCoach';
import { DanceSongs } from './DanceSongs';
import { DanceStage, forgetStageLevel, type StagePartner, type StageState } from './DanceStage';
import { DanceVideo } from './DanceVideo';
import { useDanceSession, type DanceSession } from './use-dance-session';

const SUPPORT_TONE = { full: 'success', partial: 'primary', basic: 'neutral', none: 'warning' } as const;
const NOTICE_TEXT: Record<StageNotice | 'unavailable', MessageKey> = {
  character: 'dance.character.fallback',
  engine: 'dance.webglFallback',
  slow: 'dance.notice.slow',
  unavailable: 'dance.character.unavailable',
};

/** Why the choreography video is not shown (the coach character is shown instead). */
const VIDEO_NOTICE: Partial<Record<DanceVideoStatus, MessageKey>> = {
  none: 'dance.video.none',
  busy: 'dance.video.busy',
  offline: 'dance.video.offline',
};

type Translator = ReturnType<typeof useT>;

/** Name and instruction of a move: library moves have their own; moves written for one song share a general one. */
function moveText(t: Translator, move: TimelineMove | null): { name: string; guide: string } {
  if (!move) return { name: '', guide: '' };
  const known = !move.custom && MOVES.has(move.id);
  const name = known ? t.raw(`dance.move.${move.id}`) : t('dance.move.custom');
  return { name: move.mirrored ? t('dance.mirrored', { move: name }) : name, guide: known ? t.raw(`dance.guide.${move.id}`) : t('dance.guide.custom') };
}

function sectionName(t: Translator, section: TimelineSection, practiceNumber: number): string {
  if (section.kind === 'gap') return t('dance.section.gap');
  return section.name ?? t('dance.section.practice', { n: practiceNumber });
}

/** The line being sung, small: phones and tablets show the dance in place of the lyrics panel. */
function LyricsStrip() {
  const t = useT();
  const lyrics = useLyrics((state) => (state.status === 'ready' ? state.lyrics : null));
  const pronunciation = useLyrics((state) => state.pronunciation);
  const offsets = useLyrics((state) => state.offsets);
  const prefs = usePrefs((state) => state.prefs.lyrics);
  const videoId = useSession((state) => playingEntry(state)?.video.videoId ?? null);
  const synced = lyrics?.synced === true && prefs.mode !== 'hidden';
  const index = useActiveLine(lyrics?.lines ?? [], synced, (videoId ? (offsets[videoId] ?? 0) : 0) * 1000);
  if (!lyrics || !synced) return null;
  const line = index >= 0 ? lyrics.lines[index] : null;
  const converted = prefs.target ? pronunciation[prefs.target] : Object.values(pronunciation).find((entry) => entry?.status === 'ready');
  const spoken = index >= 0 && converted?.status === 'ready' ? (converted.data?.lines[index]?.text ?? '') : '';
  const showOriginal = prefs.mode !== 'pronunciation' || !spoken;
  const showSpoken = prefs.mode !== 'original' && spoken !== '';
  return (
    <div className="gk-dance-lyrics" aria-label={t('lyrics.currentLine')} data-testid="dance-lyrics" data-line={index}>
      {showOriginal ? (
        <p className="truncate font-semibold" lang={lyrics.language}>
          {line?.text || '♪'}
        </p>
      ) : null}
      {showSpoken ? <p className="truncate text-sm text-muted">{spoken}</p> : null}
    </div>
  );
}

function CountDots({ count, playing }: { count: number; playing: boolean }) {
  const t = useT();
  return (
    <span className="flex items-center gap-1" role="img" aria-label={`${t('dance.count')} ${count + 1}`} data-testid="dance-count" data-count={count + 1}>
      {[0, 1, 2, 3].map((dot) => (
        <span key={dot} className={cn('h-2.5 w-2.5 rounded-full', playing && dot === count ? 'bg-primary' : 'bg-line')} />
      ))}
    </span>
  );
}

function TempoControls({ session }: { session: DanceSession }) {
  const t = useT();
  const taps = useDance((state) => state.taps.length);
  const saved = useDance((state) => (session.videoId ? state.tempos[session.videoId] !== undefined : false));
  const videoId = session.videoId;
  if (!videoId) return null;
  if (!session.tempoEditable) {
    return (
      <p className="text-sm text-muted" data-testid="dance-tempo-fixed">
        {t('dance.tempo.fromChoreography', { bpm: Math.round(session.tempo.bpm) })}
      </p>
    );
  }
  const dance = useDance.getState();
  const position = () => session.positionSec();
  return (
    <div className="flex flex-col gap-2" data-testid="dance-tempo" data-bpm={session.tempo.bpm} data-first-beat={session.tempo.firstBeatSec}>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button aria-label={t('dance.tempo.slower')} title={t('dance.tempo.slower')} data-testid="dance-bpm-down" onClick={() => dance.bpmStep(videoId, session.tempo, -1, position())}>
          −
        </Button>
        <output className="min-w-24 text-center font-semibold tabular-nums" aria-label={t('dance.tempo')} data-testid="dance-bpm">
          {t('dance.bpm', { bpm: Math.round(session.tempo.bpm) })}
        </output>
        <Button aria-label={t('dance.tempo.faster')} title={t('dance.tempo.faster')} data-testid="dance-bpm-up" onClick={() => dance.bpmStep(videoId, session.tempo, 1, position())}>
          +
        </Button>
        <Button
          variant="accent"
          icon="bolt"
          data-testid="dance-tap"
          // The moment of the press counts, not of the release.
          onPointerDown={(event) => {
            event.preventDefault();
            dance.tap(videoId, { atMs: performance.now(), positionSec: position() });
          }}
          onKeyDown={(event) => {
            if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
              event.preventDefault();
              dance.tap(videoId, { atMs: performance.now(), positionSec: position() });
            }
          }}
        >
          {t('dance.tapTempo')}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" data-testid="dance-nudge-earlier" onClick={() => dance.nudge(videoId, session.tempo, -0.25)}>
          {t('dance.tempo.earlier')}
        </Button>
        <Button size="sm" data-testid="dance-nudge-later" onClick={() => dance.nudge(videoId, session.tempo, 0.25)}>
          {t('dance.tempo.later')}
        </Button>
        {saved ? (
          <Button size="sm" variant="ghost" data-testid="dance-tempo-reset" onClick={() => dance.setTempo(videoId, null)}>
            {t('dance.tempo.reset')}
          </Button>
        ) : null}
      </div>
      <p className="text-sm text-muted" role="status" data-testid="dance-tap-hint">
        {taps > 0 && taps < TAPS_NEEDED ? t('dance.tempo.tapHint', { count: TAPS_NEEDED - taps }) : t('dance.tempo.hint')}
      </p>
    </div>
  );
}

/**
 * D-104: the learned choreography starts with the video; when the dance video it was learned
 * from starts earlier or later than the song, the dancer shifts it here (kept on this device,
 * shared with the choreography video of the same pair).
 */
function LearnedShift({ session }: { session: DanceSession }) {
  const t = useT();
  const { videoId, learned, shiftSec } = session;
  if (!videoId || !learned) return null;
  const shift = (delta: number | null) => useDanceVideo.getState().shiftPair(videoId, learned.sourceVideoId, delta);
  const steps = [
    { delta: -1, id: 'earlier-1', label: t('dance.learned.earlier', { seconds: 1 }), text: '−1s' },
    { delta: -0.1, id: 'earlier', label: t('dance.learned.earlier', { seconds: 0.1 }), text: '−0.1s' },
    { delta: 0.1, id: 'later', label: t('dance.learned.later', { seconds: 0.1 }), text: '+0.1s' },
    { delta: 1, id: 'later-1', label: t('dance.learned.later', { seconds: 1 }), text: '+1s' },
  ];
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('dance.video.shift')} data-testid="dance-learned-shift" data-offset={shiftSec}>
      {steps.map((step) => (
        <Button key={step.id} size="sm" variant="secondary" aria-label={step.label} title={step.label} data-testid={`dance-learned-${step.id}`} onClick={() => shift(step.delta)}>
          {step.text}
        </Button>
      ))}
      <span className="text-sm tabular-nums" data-testid="dance-learned-shift-value">
        {shiftSec === 0 ? t('dance.video.shift.none') : t('dance.video.shift.value', { seconds: (shiftSec > 0 ? '+' : '') + shiftSec.toFixed(1) })}
      </span>
      {shiftSec !== 0 ? (
        <Button size="sm" variant="ghost" data-testid="dance-learned-shift-reset" onClick={() => shift(null)}>
          {t('dance.video.shift.reset')}
        </Button>
      ) : null}
    </div>
  );
}

function Sections({ session }: { session: DanceSession }) {
  const t = useT();
  const repeat = useDance((state) => state.repeat);
  const progress = useDance((state) => state.progress);
  const timeline = session.timeline;
  if (!timeline) return null;
  const summary = progress && progress.done.length === timeline.sections.length ? summarizeProgress(progress, timeline) : null;
  let practiceNumber = 0;
  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-col gap-1.5" data-testid="dance-sections">
        {timeline.sections.map((section) => {
          if (section.kind !== 'gap') practiceNumber += 1;
          const name = sectionName(t, section, practiceNumber);
          const share = summary?.sections[section.index] ?? 0;
          const current = session.live.move !== null && session.live.sectionIndex === section.index;
          const repeating = repeat === section.index;
          return (
            <li
              key={section.index}
              className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 rounded-skin-md border px-2 py-1.5', current ? 'border-primary-text bg-surface-alt' : 'border-line')}
              data-testid={`dance-section-${section.index}`}
              data-kind={section.kind}
              data-current={current}
              data-repeat={repeating}
              data-progress={Math.round(share * 100)}
            >
              <span className="min-w-0 flex-1 truncate font-medium" aria-current={current ? 'step' : undefined}>
                {name}
              </span>
              {section.kind === 'gap' ? null : (
                <>
                  <span className="text-sm tabular-nums text-muted" aria-label={`${t('dance.progress')} ${Math.round(share * 100)}%`}>
                    {share >= 0.9 ? <Icon name="check" aria-hidden="true" /> : null} {Math.round(share * 100)}%
                  </span>
                  <Button size="sm" icon="play" aria-label={t('dance.section.startAria', { name })} data-testid={`dance-section-start-${section.index}`} onClick={() => session.seekToSection(section.index)}>
                    {t('dance.section.start')}
                  </Button>
                  <Button
                    size="sm"
                    variant={repeating ? 'primary' : 'secondary'}
                    icon="repeat"
                    aria-pressed={repeating}
                    aria-label={t('dance.section.repeatAria', { name })}
                    data-testid={`dance-section-repeat-${section.index}`}
                    onClick={() => {
                      useDance.getState().setRepeat(repeating ? null : section.index);
                      if (!repeating) session.seekToSection(section.index);
                    }}
                  >
                    {t('dance.loop')}
                  </Button>
                </>
              )}
            </li>
          );
        })}
      </ol>
      {summary ? (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="dance-progress" data-completed={summary.completed} data-total={summary.total} data-overall={Math.round(summary.overall * 100)}>
          <span className="gk-dance-meter" aria-hidden="true">
            <span style={{ width: `${Math.round(summary.overall * 100)}%` }} />
          </span>
          <span role="status">{t('dance.progress.summary', { total: summary.total, completed: summary.completed, percent: Math.round(summary.overall * 100) })}</span>
          {summary.overall > 0 ? (
            <Button size="sm" variant="ghost" data-testid="dance-progress-reset" onClick={() => useDance.getState().resetProgress(timeline)}>
              {t('dance.progress.reset')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * M12 / M13 — the Dance Coach (work order §14, §15): a character that dances the moves of the
 * song's choreography — or, for songs without one, a practice routine — next to the video, with
 * the practice controls. It never touches the video beyond the official player controls, and the
 * rest of the karaoke screen works the same with it open or closed.
 *
 * `compact` is the TV version: the character and the essentials; a phone remote sets the rest.
 */
/** Where the characters beside the coach stand: the middle (--x) and the size (--s, 1 = the coach). */
const BACKUP_PLACES: readonly CSSProperties[] = [
  { '--x': '24%', '--s': 0.8 },
  { '--x': '76%', '--s': 0.8 },
  { '--x': '8%', '--s': 0.64 },
  { '--x': '92%', '--s': 0.64 },
] as unknown as CSSProperties[];

/** D-205: two dance side by side, both as big as the coach, each a little off the middle. */
const PAIR_SHIFT = { coach: '-17%', partner: '17%' } as const;

/** D-215: where the others stand on a stage (body heights to the side and back), in the order of BACKUP_PLACES. */
const STAGE_PLACES = [
  { x: -0.68, z: -0.65 },
  { x: 0.68, z: -0.65 },
  { x: -1.22, z: -1.3 },
  { x: 1.22, z: -1.3 },
] as const;
/** Two stand side by side. */
const STAGE_PAIR = { coach: { x: -0.36, z: 0 }, partner: { x: 0.36, z: 0 } } as const;

/** D-248: the same on a TV without a stage: one picture for all, as near each other as their canvases stood. */
const TROUPE_PLACES = [
  { x: -0.52, z: -0.7 },
  { x: 0.52, z: -0.7 },
  { x: -0.98, z: -1.4 },
  { x: 0.98, z: -1.4 },
] as const;

const ignoreNotice = () => undefined;
const NO_VIDEOS: readonly DanceVideoCandidate[] = [];
/** How many characters beside the coach are drawn in 3D (the rest in 2D): at most three WebGL views in all. */
const MAX_BACKUP_3D = 2;

export function DancePanel({ compact = false, className }: { compact?: boolean; className?: string }) {
  const t = useT();
  const session = useDanceSession(true);
  const prefs = usePrefs((state) => state.prefs.dance);
  // The same country as search (chosen, or estimated): videos blocked there are not offered.
  const { country } = useSearchCountry(useLocale());
  const updateDance = usePrefs((state) => state.updateDance);
  const danceConfig = useConfig((state) => state.config.dance);
  const cameraOn = useFeature('cameraAnalysis');
  const videoFeature = useFeature('danceVideo');
  // The choreography video (D-095): phones and computers; the TV keeps the character.
  const videoOn = !compact && videoFeature && prefs.video;
  const videoStatus = useDanceVideo((state) => state.status);
  const videoCandidate = useDanceVideo((state) => (state.status === 'ready' && state.forVideoId === session.videoId ? (state.candidates[state.index] ?? null) : null));
  const videoChoices = useDanceVideo((state) => (state.status === 'ready' && state.forVideoId === session.videoId ? state.candidates : NO_VIDEOS));
  // D-139: dances and music videos are chosen apart.
  const videoKinds = (['dance', 'mv'] as const).filter((kind) => videoChoices.some((choice) => choice.kind === kind));
  const videosOfKind = videoChoices.filter((choice) => choice.kind === videoCandidate?.kind);
  useEffect(() => useDanceVideo.getState().hydrate(), []);
  useEffect(() => {
    void useDanceVideo.getState().load(videoOn ? session.videoId : null, country);
  }, [videoOn, session.videoId, country]);
  const { activeId: skinId } = useSkins();
  const hasSong = useSession((state) => playingEntry(state) !== null);
  const [stageNotice, setStageNotice] = useState<StageNotice | null>(null);
  const [controlsOpen, setControlsOpen] = useState(true);

  const { timeline, live, support, learned } = session;
  // D-205: a dance made for two is danced by two, unless the visitor chose a number.
  const duet = useDance((state) => state.info.duet === true && state.learned !== null) && learned !== null;
  const resolved = useMemo(() => resolveCharacter(prefs.characterId, danceConfig.characters), [prefs.characterId, danceConfig.characters]);
  const skillScore = useDance((state) => (state.learned ? state.skillScore : null));
  const current = learned ? { name: t('dance.support.learned'), guide: t('dance.learned.guide') } : moveText(t, live.move);
  const upcoming = moveText(t, live.next);
  const speed = session.speeds.includes(prefs.speed) ? prefs.speed : 1;
  // D-108: phones keep one character (speed); computers and the TV get three unless chosen.
  const roomy = useLayout('tablet-up');
  const crew: DanceCrew = prefs.crew ?? (duet ? 2 : compact || roomy ? 3 : 1);
  const backups = useMemo(() => crewCharacters(resolved.spec.id, danceConfig.characters, crew), [resolved.spec.id, danceConfig.characters, crew]);
  // D-215: on a stage everybody is in one picture; the canvases of the others come back when it goes.
  const scenery = danceConfig.prefer3d && prefs.stage !== 'classic' ? prefs.stage : null;
  const [stageState, setStageState] = useState<StageState>('pending');
  // D-248: a TV draws everybody in one picture, stage or not: three 3D views at once were too much for it.
  const [view, setView] = useState<'3d' | '2d'>('3d');
  const together = compact && danceConfig.prefer3d;
  const staged = together ? view === '3d' : scenery !== null && stageState !== 'off';
  const partners = useMemo<StagePartner[]>(() => (scenery || together ? backups.map((spec, index) => ({ spec, ...(crew === 2 ? STAGE_PAIR.partner : (stageState === 'on' ? STAGE_PLACES : TROUPE_PLACES)[index]!) })) : []), [scenery, together, stageState, backups, crew]);
  const notice: StageNotice | 'unavailable' | null = stageNotice ?? (resolved.fallback ? 'unavailable' : null);

  const header = (
    <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
      <h2 className="flex min-w-0 flex-1 basis-40 items-center gap-2 font-display text-lg font-bold leading-tight">
        <Icon name="dance" aria-hidden="true" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{t('dance.title')}</span>
      </h2>
      {/* The support badge describes the character's moves: not shown over the choreography video. */}
      {hasSong && session.status !== 'loading' && !(videoOn && videoCandidate) ? (
        <Badge tone={learned ? 'success' : SUPPORT_TONE[support]}>
          <span data-testid="dance-support" data-support={support} data-learned={learned !== null}>
            {learned ? t('dance.support.learned') : t.raw(`dance.support.${support}`)}
          </span>
        </Badge>
      ) : null}
      {/* D-118: how accurately the coach learned this song's moves, out of 100. */}
      {hasSong && learned && skillScore !== null ? (
        <Badge tone={skillScore >= 95 ? 'success' : 'primary'}>
          <span data-testid="dance-skill-score" data-score={skillScore} title={t('dance.skillScoreHint')}>
            {t('dance.skillScore', { score: skillScore })}
          </span>
        </Badge>
      ) : null}
      {compact ? null : (
        <Button variant="ghost" icon="close" iconOnly aria-label={t('dance.disable')} title={t('dance.disable')} data-testid="dance-close" onClick={() => useUi.getState().show('search')} />
      )}
    </div>
  );

  // D-138: the choreography video with the song's other ones to choose from.
  const videoView =
    videoOn && videoCandidate && session.videoId ? (
      <div className="flex min-w-0 flex-col">
        {/* One player per video: a late event of a refused video can never reach the next one. */}
        <DanceVideo key={`${session.videoId}>${videoCandidate.videoId}`} karaokeVideoId={session.videoId} danceVideoId={videoCandidate.videoId} startSec={videoCandidate.offsetSec} sections={videoCandidate.sections} />
        {videoKinds.length > 1 ? (
          <div className="flex gap-2 px-3 pt-2" role="group" aria-label={t('dance.video.kind')} data-testid="dance-video-kinds">
            {videoKinds.map((kind) => (
              <Button
                key={kind}
                size="sm"
                variant={kind === videoCandidate.kind ? 'primary' : 'secondary'}
                aria-pressed={kind === videoCandidate.kind}
                onClick={() => {
                  const first = videoChoices.find((choice) => choice.kind === kind);
                  if (first && kind !== videoCandidate.kind) useDanceVideo.getState().choose(first.videoId);
                }}
                data-testid={`dance-video-kind-${kind}`}
              >
                {t(kind === 'mv' ? 'dance.video.kind.mv' : 'dance.video.kind.dance')}
              </Button>
            ))}
          </div>
        ) : null}
        {videosOfKind.length > 1 ? (
          <div className="flex flex-col gap-1 px-3 pt-2" role="group" aria-label={t(videoCandidate.kind === 'mv' ? 'dance.video.kind.mv' : 'dance.video.choose')} data-testid="dance-video-choices">
            {videoCandidate.kind === 'mv' ? null : <span className="text-sm font-medium text-muted">{t('dance.video.choose')}</span>}
            <ul className="flex gap-2 overflow-x-auto pb-1">
              {videosOfKind.map((choice) => (
                <li key={choice.videoId} className="w-44 shrink-0">
                  <button
                    type="button"
                    aria-pressed={choice.videoId === videoCandidate.videoId}
                    onClick={() => useDanceVideo.getState().choose(choice.videoId)}
                    className={cn('gk-focusable min-h-11 w-full rounded-skin-md border px-3 py-2 text-start text-sm', choice.videoId === videoCandidate.videoId ? 'border-primary bg-surface-alt font-semibold' : 'border-line')}
                    data-testid="dance-video-choice"
                    data-video-id={choice.videoId}
                  >
                    <span className="line-clamp-2" translate="no">
                      {choice.title || choice.channelTitle || choice.videoId}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    ) : null;
  const videoToggle = videoFeature ? <Switch checked={prefs.video} onChange={(video) => updateDance({ video })} label={t('dance.video')} description={t('dance.video.desc')} testId="dance-video-toggle" /> : null;
  const videoNotice =
    videoOn && VIDEO_NOTICE[videoStatus] ? (
      <Notice tone="info" quiet className="mx-3" testId="dance-video-notice">
        <span data-reason={videoStatus}>{t(VIDEO_NOTICE[videoStatus])}</span>
      </Notice>
    ) : null;

  let body;
  if (!hasSong) {
    body = (
      <>
        <EmptyState icon="dance" title={t('dance.idle.title')} body={t('dance.idle.body')} testId="dance-idle" />
        {/* D-105: the songs the coach can dance, to start one from here. */}
        {compact ? null : <DanceSongs />}
      </>
    );
  } else if (session.status === 'loading') {
    body = (
      <div className="flex justify-center p-6">
        <Spinner label={t('common.loading')} />
      </div>
    );
  } else if (!timeline && !learned) {
    // D-104: with "learned only" the coach dances only songs it learned; the others say so.
    // D-138: its choreography video can be watched beside it all the same.
    const beside = compact ? null : (
      <>
        {videoView}
        {videoNotice}
        {videoToggle ? <div className="px-3 py-3">{videoToggle}</div> : null}
      </>
    );
    body = videoView ? (
      <>
        {beside}
        {danceConfig.learnedOnly ? <DanceSongs /> : null}
      </>
    ) : danceConfig.learnedOnly ? (
      <>
        <EmptyState
          icon="dance"
          title={t('dance.support.notLearned')}
          body={session.status === 'offline' ? t('dance.learned.offline') : t('dance.support.notLearnedNote')}
          testId="dance-unsupported"
        />
        {beside}
        {compact ? null : <DanceSongs />}
      </>
    ) : (
      <>
        <EmptyState icon="dance" title={t('dance.support.none')} body={t('dance.support.noneNote')} testId="dance-unsupported" />
        {beside}
      </>
    );
  } else {
    const crewChoice = (
      <Segmented
        label={t('dance.crew')}
        size="sm"
        value={String(crew)}
        testId="dance-crew-count"
        options={DANCE_CREWS.map((value) => ({ value: String(value), label: t('dance.crew.count', { count: value }) }))}
        onChange={(next) => updateDance({ crew: Number(next) as DanceCrew })}
      />
    );
    const stageChoice = danceConfig.prefer3d ? (
      <SelectField
        label={t('dance.place')}
        value={prefs.stage}
        data-testid="dance-place"
        options={DANCE_STAGES.map((id) => ({ value: id, label: t(`dance.place.${id}`) }))}
        onChange={(event) => {
          setStageNotice(null);
          forgetStageLevel();
          setStageState('pending');
          updateDance({ stage: event.target.value as DanceStageChoice });
        }}
      />
    ) : null;
    const character = (
      <SelectField
        label={t('dance.character')}
        value={resolved.spec.id}
        data-testid="dance-character"
        options={danceConfig.characters.enabled.map((id) => ({ value: id, label: t.raw(`dance.character.${id}`, undefined, id) }))}
        onChange={(event) => {
          setStageNotice(null);
          updateDance({ characterId: event.target.value });
        }}
      />
    );
    body = (
      <>
        <div className="gk-dance-main" data-view={videoOn && videoCandidate ? 'video' : 'coach'}>
          {videoView ?? (
            <div className="gk-dance-crew" data-testid="dance-crew" data-crew={crew} data-staged={staged}>
              {(staged ? [] : backups).map((spec, index) => (
                // Pairs from the middle out: each pair a little further back and smaller.
                <DanceStage
                  key={`${index}:${spec.id}`}
                  backup
                  spec={spec}
                  mirror={prefs.mirror}
                  // Each 3D view is a WebGL context of its own: only the coach and the first pair are 3D.
                  prefer3d={danceConfig.prefer3d && !together && index < MAX_BACKUP_3D}
                  frame={session.frame}
                  skinId={skinId}
                  onNotice={ignoreNotice}
                  label=""
                  style={crew === 2 ? ({ '--shift': PAIR_SHIFT.partner } as CSSProperties) : BACKUP_PLACES[index]}
                />
              ))}
              <DanceStage
                spec={resolved.spec}
                style={crew === 2 && !staged ? ({ '--shift': PAIR_SHIFT.coach } as CSSProperties) : undefined}
                scenery={scenery}
                place={crew === 2 ? STAGE_PAIR.coach : undefined}
                partners={partners}
                together={together}
                onView={setView}
                songBeat={session.songBeat}
                onScenery={setStageState}
                mirror={prefs.mirror}
                prefer3d={danceConfig.prefer3d}
                frame={session.frame}
                skinId={skinId}
                onNotice={setStageNotice}
                label={t('dance.stage.label', { character: t.raw(`dance.character.${resolved.spec.id}`, undefined, resolved.spec.id), move: current.name || t('dance.move.idle') })}
              />
            </div>
          )}
          {videoOn && videoCandidate ? null : (
            <div className="flex flex-col gap-1 px-3 py-2" data-testid="dance-guide" aria-live="off">
              <p className="flex items-center gap-2">
                {learned ? null : <CountDots count={live.count} playing={live.playing} />}
                <span className="min-w-0 truncate font-display text-lg font-bold" data-testid="dance-move-name">
                  {current.name || t('dance.move.idle')}
                </span>
              </p>
              {/* What to do, in words (work order §14.3 "동작별 안내"). */}
              <p className="text-sm" data-testid="dance-move-guide">
                {current.guide || t('dance.guide.idle')}
              </p>
              {upcoming.name ? (
                <p className="truncate text-sm text-muted" data-testid="dance-next-move">
                  {t('dance.nextMove')}: {upcoming.name}
                </p>
              ) : null}
            </div>
          )}
          <LyricsStrip />
        </div>

        {session.status === 'offline' ? (
          <Notice tone="info" quiet className="mx-3" testId="dance-offline">
            {t('dance.offline')}
          </Notice>
        ) : null}
        {videoNotice}
        {notice && !(videoOn && videoCandidate) ? (
          <Notice tone="info" quiet className="mx-3" testId="dance-notice">
            <span data-notice={notice}>{t(NOTICE_TEXT[notice])}</span>
          </Notice>
        ) : null}
        {scenery && stageState === 'off' && stageNotice === null && !(videoOn && videoCandidate) ? (
          <Notice tone="info" quiet className="mx-3" testId="dance-place-notice">
            {t('dance.place.slow')}
          </Notice>
        ) : null}
        {support === 'basic' ? (
          <p className="px-3 text-sm text-muted" data-testid="dance-basic-note">
            {t('dance.support.basicNote')}
          </p>
        ) : null}

        {compact ? (
          <div className="flex flex-col gap-2 px-3 pb-3 pt-2" data-testid="dance-controls">
            {character}
            {stageChoice}
          </div>
        ) : (
          <div className="flex flex-col px-3 pb-3">
            {/* Phones can fold the controls away to give the character the screen (work order §14.1). */}
            <button
              type="button"
              className="gk-focusable flex min-h-11 items-center justify-between gap-2 rounded-skin-md font-semibold md:hidden"
              aria-expanded={controlsOpen}
              aria-controls="gk-dance-controls"
              data-testid="dance-controls-toggle"
              onClick={() => setControlsOpen((open) => !open)}
            >
              {t('dance.controls')}
              <Icon name={controlsOpen ? 'chevronDown' : 'chevronRight'} aria-hidden="true" />
            </button>
            <div id="gk-dance-controls" className={cn('flex flex-col gap-4 pt-1', !controlsOpen && 'max-md:hidden')} data-testid="dance-controls" data-open={controlsOpen}>
              {videoToggle}
              {character}
              {videoOn && videoCandidate ? null : stageChoice}
              {videoOn && videoCandidate ? null : (
                <div className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium text-muted">{t('dance.crew')}</span>
                  {crewChoice}
                </div>
              )}
              <Switch checked={prefs.mirror} onChange={(mirror) => updateDance({ mirror })} label={t('dance.mirror')} description={t('dance.mirror.desc')} testId="dance-mirror" />
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-muted">{t('dance.speed')}</span>
                {session.speeds.length > 1 ? (
                  <Segmented
                    label={t('dance.speed')}
                    size="sm"
                    value={String(speed)}
                    testId="dance-speed"
                    options={session.speeds.map((value) => ({ value: String(value), label: t('dance.speed.value', { speed: value }) }))}
                    onChange={(next) => updateDance({ speed: Number(next) })}
                  />
                ) : (
                  <p className="text-sm text-muted" data-testid="dance-speed-unavailable">
                    {t('dance.speed.unavailable')}
                  </p>
                )}
              </div>
              {learned ? (
                <div className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium text-muted">{t('dance.video.shift')}</span>
                  <LearnedShift session={session} />
                </div>
              ) : (
                <>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-sm font-medium text-muted">{t('dance.section')}</span>
                    <Sections session={session} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-sm font-medium text-muted">{t('dance.tempo')}</span>
                    <TempoControls session={session} />
                  </div>
                </>
              )}
              {cameraOn ? <CameraCoach poseAt={session.poseAt} beat={session.cue} beatsPerSecond={session.cuesPerSecond} cuesPerSongSecond={session.cuesPerSongSecond} songKey={`${session.videoId ?? ''}:${session.learned?.sourceVideoId ?? ''}`} playing={live.playing} /> : null}
            </div>
          </div>
        )}
        {compact || !learned ? null : <DanceSongs folded />}
      </>
    );
  }

  // select-none: a tap on a word here must not open the dictionary sheet of Chrome on Android (D-159).
  return (
    <section
      className={cn('gk-dance-panel flex min-h-0 select-none flex-col rounded-skin-lg border border-line bg-surface shadow-skin-sm max-md:rounded-none max-md:border-x-0', compact && 'gk-dance-panel--compact', className)}
      aria-label={t('dance.title')}
      data-testid="dance-panel"
      data-status={session.status}
      data-support={hasSong ? support : undefined}
      data-source={learned ? 'learned' : timeline?.source}
      data-complexity={timeline?.complexity.score}
      data-playing={live.playing}
      data-move={live.move?.ref ?? ''}
      data-beat={live.beat}
      data-section={timeline ? live.sectionIndex : undefined}
      data-speed={usePlayer.getState().controller ? speed : undefined}
    >
      {header}
      {body}
    </section>
  );
}
