'use client';

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import type { PublicLyricLine } from '@gk/lyrics/client';
import { primaryLanguage, type PronunciationLine, type TargetScript } from '@gk/pronunciation';
import { Icon, cn } from '@gk/ui';

/** What is drawn for each line. */
export type LinesMode = 'original' | 'pronunciation' | 'both';

export interface LinesAppearance {
  fontScale: number;
  lineHeight: number;
  pronScale: number;
  /** Color of the bar next to the line being sung; null = the skin's own color. */
  markColor: string | null;
  /** Color of the words of the line being sung; null = the skin's own color. */
  textColor: string | null;
}

export interface LyricsLinesProps {
  lines: readonly PublicLyricLine[];
  /** One entry per line, or null when no pronunciation is shown. */
  pronunciation: readonly PronunciationLine[] | null;
  mode: LinesMode;
  language: string;
  target: TargetScript;
  synced: boolean;
  /** The line being sung (-1: none). */
  activeIndex: number;
  appearance: LinesAppearance;
  label: string;
  /** Said for the line being sung (screen readers). */
  currentLabel: string;
  /** Title of the mark on lines the operator wrote by hand. */
  correctedLabel: string;
  /** Notes shown inside the scrolling area, above and below the lines. */
  before?: ReactNode;
  after?: ReactNode;
  className?: string;
  testId?: string;
}

/** ISO 15924 subtag of each script: lets the browser pick fonts and voices for transliterated text. */
const SCRIPT_SUBTAG: Record<TargetScript, string> = { hangul: 'Hang', latin: 'Latn', katakana: 'Kana' };

/** How long the list is left alone after the singer scrolled it themselves. */
const MANUAL_SCROLL_PAUSE_MS = 4000;

/** The words with the readings the lyrics state drawn above them (Japanese furigana). */
function withReadings(line: PublicLyricLine): ReactNode {
  if (!line.readings || line.readings.length === 0) return line.text;
  const parts: ReactNode[] = [];
  let from = 0;
  line.readings.forEach((span, index) => {
    if (span.start > from) parts.push(line.text.slice(from, span.start));
    parts.push(
      <ruby key={index}>
        {line.text.slice(span.start, span.end)}
        <rp>(</rp>
        <rt>{span.reading}</rt>
        <rp>)</rp>
      </ruby>,
    );
    from = span.end;
  });
  if (from < line.text.length) parts.push(line.text.slice(from));
  return parts;
}

/**
 * The lines of a song: original words, their pronunciation, or both; the line being sung is
 * marked and kept in view. Presentational only — it knows nothing about the player or the server,
 * so the phone, the large screen and the TV screen can all use it.
 */
export function LyricsLines({ lines, pronunciation, mode, language, target, synced, activeIndex, appearance, label, currentLabel, correctedLabel, before, after, className, testId }: LyricsLinesProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastManualScroll = useRef(0);
  const programmatic = useRef(false);

  // Keep the line being sung in the middle of the list — unless the singer is reading elsewhere.
  useEffect(() => {
    const container = scrollRef.current;
    if (!container || activeIndex < 0) return;
    if (Date.now() - lastManualScroll.current < MANUAL_SCROLL_PAUSE_MS) return;
    // TV: while the remote is in the lines, they stay where the singer scrolled them (up leads back to the controls).
    if (document.activeElement === container && document.documentElement.dataset.device === 'tv') return;
    const line = container.querySelector<HTMLElement>(`[data-line="${activeIndex}"]`);
    if (!line) return;
    const top = line.offsetTop - (container.clientHeight - line.offsetHeight) / 2;
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    programmatic.current = true;
    // Only this list scrolls: the page (and the video above) stay where they are.
    container.scrollTo({ top: Math.max(0, top), behavior: reduced ? 'auto' : 'smooth' });
    const release = setTimeout(() => {
      programmatic.current = false;
    }, 700);
    return () => clearTimeout(release);
  }, [activeIndex]);

  const style = {
    '--gk-lyrics-scale': String(appearance.fontScale),
    '--gk-lyrics-leading': String(appearance.lineHeight),
    '--gk-lyrics-pron-scale': String(appearance.pronScale),
    ...(appearance.markColor ? { '--gk-lyrics-mark': appearance.markColor } : {}),
    ...(appearance.textColor ? { '--gk-lyrics-text': appearance.textColor } : {}),
  } as CSSProperties;

  const originalLang = language === 'und' ? undefined : language;
  const pronLang = `${primaryLanguage(language)}-${SCRIPT_SUBTAG[target]}`;

  return (
    <div
      ref={scrollRef}
      className={cn('gk-lyrics-scroll gk-focusable', className)}
      data-testid={testId ? `${testId}-scroll` : undefined}
      // TV remote: up/down scroll the lines while they can (see the spatial navigation).
      data-arrow-keys="scroll"
      // A scrolling area must be reachable with the keyboard.
      tabIndex={0}
      role="group"
      aria-label={label}
      onWheel={() => {
        lastManualScroll.current = Date.now();
      }}
      onTouchMove={() => {
        lastManualScroll.current = Date.now();
      }}
      onKeyDown={(event) => {
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) lastManualScroll.current = Date.now();
      }}
      onScroll={() => {
        // Dragging the scroll bar fires neither wheel nor touch events.
        if (!programmatic.current) lastManualScroll.current = Date.now();
      }}
    >
      {before}
      <ol className="gk-lyrics" style={style} data-testid={testId} data-synced={synced} data-mode={mode} data-active-index={activeIndex}>
        {lines.map((line, index) => {
          if (line.text === '') return <li key={index} className="gk-lyrics-gap" aria-hidden="true" data-line={index} />;
          const converted = pronunciation?.[index];
          // A line that needed no conversion reads the same in both rows: show it once.
          const pronText = converted && converted.text !== '' && converted.text !== line.text ? converted.text : null;
          const active = index === activeIndex;
          const mark = converted?.corrected ? (
            <span className="ms-1 inline-flex align-middle text-success" title={correctedLabel} data-testid="lyrics-corrected">
              <Icon name="check" size="0.8em" aria-hidden="true" />
              <span className="sr-only">{correctedLabel}</span>
            </span>
          ) : null;
          return (
            <li
              key={index}
              className="gk-lyrics-line"
              data-line={index}
              data-active={active}
              data-past={synced && activeIndex > index}
              aria-current={active ? 'true' : undefined}
            >
              {active ? <span className="sr-only">{currentLabel}: </span> : null}
              {mode === 'pronunciation' ? (
                <span lang={pronText ? pronLang : originalLang} dir="auto" data-testid="lyrics-line-pron" data-coverage={converted?.coverage}>
                  {pronText ?? line.text}
                  {mark}
                </span>
              ) : (
                <>
                  <span lang={originalLang} dir="auto" data-testid="lyrics-line-original">
                    {withReadings(line)}
                  </span>
                  {mode === 'both' && pronText ? (
                    <span className="gk-lyrics-pron" lang={pronLang} dir="auto" data-testid="lyrics-line-pron" data-coverage={converted?.coverage}>
                      {pronText}
                      {mark}
                    </span>
                  ) : null}
                </>
              )}
            </li>
          );
        })}
      </ol>
      {after}
    </div>
  );
}
