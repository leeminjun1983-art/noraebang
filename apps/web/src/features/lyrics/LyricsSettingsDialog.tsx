'use client';

import type { PublicLyricLine } from '@gk/lyrics/client';
import { TARGET_SCRIPTS, isTargetScript, type TargetScript } from '@gk/pronunciation';
import { defaultScriptFor } from '@gk/settings/public';
import { Button, Dialog, Segmented, SelectField, Slider, cn } from '@gk/ui';
import { DEFAULT_PREFS, LYRICS_MODES, LYRIC_OFFSET_LIMIT_SEC } from '@gk/user-prefs';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { useConfig, useFeature, useSkins } from '@/state/config';
import { useLyrics } from '@/state/lyrics';
import { usePrefs } from '@/state/prefs';
import { LyricsLines } from './LyricsLines';
import { HIGHLIGHT_PRESETS, SCRIPT_LABEL, formatOffset, highlightColors } from './shared';

const AUTO = 'auto';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-b border-line py-4 first:pt-0 last:border-b-0 last:pb-0">
      <h3 className="font-display text-base font-bold">{title}</h3>
      {children}
    </section>
  );
}

const percent = (value: number): number => Math.round(value * 100);

export interface LyricsSettingsDialogProps {
  open: boolean;
  onClose: () => void;
  /** The script in use right now (the singer's choice, or the default of the app language). */
  target: TargetScript;
  /** The video whose sync can be corrected; null when the lyrics on screen have no timing. */
  videoId: string | null;
  /** Lines of the song on screen for the preview (the built-in sample text otherwise). */
  sample: readonly PublicLyricLine[];
  sampleLanguage: string;
}

/**
 * Lyrics settings of this browser (work order §7.2, §8.5): display mode, text size, line spacing,
 * background, highlight color, the script for pronunciation lyrics and its size, and the sync
 * correction of the video on screen. Every change applies at once and is saved.
 */
export function LyricsSettingsDialog({ open, onClose, target, videoId, sample, sampleLanguage }: LyricsSettingsDialogProps) {
  const t = useT();
  const locale = useLocale();
  const prefs = usePrefs((state) => state.prefs.lyrics);
  const update = usePrefs((state) => state.updateLyrics);
  const pronunciationOn = useFeature('pronunciation');
  const pronunciationConfig = useConfig((state) => state.config.pronunciation);
  const offsets = useLyrics((state) => state.offsets);
  const { skins, activeId } = useSkins();
  const skin = skins.find((item) => item.id === activeId) ?? skins[0];
  const highlight = highlightColors(prefs.highlightColor, skin?.tokens.colors.surfaceAlt ?? '');
  const offsetSec = videoId ? (offsets[videoId] ?? 0) : 0;
  const automatic = defaultScriptFor(pronunciationConfig, locale);

  const previewLines: PublicLyricLine[] = sample.length > 0 ? [...sample] : [{ timeMs: null, text: t('lyrics.sample.original') }, { timeMs: null, text: t('lyrics.sample.next') }];
  const modes = LYRICS_MODES.filter((value) => pronunciationOn || value === 'original' || value === 'hidden');

  return (
    <Dialog open={open} onClose={onClose} title={t('lyrics.settings')} closeLabel={t('common.close')} variant="sheet" size="md" testId="lyrics-settings">
      <Section title={t('lyrics.preview')}>
        <div className="gk-lyrics-panel rounded-skin-md border border-line" style={{ ['--gk-lyrics-bg' as string]: String(prefs.bgOpacity) }} data-testid="lyrics-preview">
          <LyricsLines
            lines={previewLines}
            pronunciation={null}
            mode="original"
            language={sample.length > 0 ? sampleLanguage : locale}
            target={target}
            synced
            activeIndex={0}
            appearance={{ fontScale: prefs.fontScale, lineHeight: prefs.lineHeight, pronScale: prefs.pronScale, markColor: highlight.markColor, textColor: highlight.textColor }}
            label={t('lyrics.preview')}
            currentLabel={t('lyrics.currentLine')}
            correctedLabel={t('pron.edited')}
            className="!max-h-40"
          />
        </div>
      </Section>

      <Section title={t('lyrics.mode')}>
        <Segmented
          label={t('lyrics.mode')}
          value={modes.includes(prefs.mode) ? prefs.mode : 'original'}
          testId="lyrics-settings-mode"
          onChange={(mode) => update({ mode })}
          options={modes.map((value) => ({ value, label: t.raw(`lyrics.mode.${value}`) }))}
        />
      </Section>

      {pronunciationOn ? (
        <Section title={t('pron.title')}>
          <SelectField
            label={t('pron.target')}
            hint={t('pron.target.hint')}
            value={prefs.target ?? AUTO}
            data-testid="lyrics-settings-target"
            onChange={(event) => update({ target: isTargetScript(event.target.value) ? event.target.value : null })}
            options={[
              { value: AUTO, label: t('pron.target.auto', { script: t(SCRIPT_LABEL[automatic]) }) },
              ...TARGET_SCRIPTS.map((script) => ({ value: script, label: t(SCRIPT_LABEL[script]) })),
            ]}
          />
          <Slider
            label={t('pron.fontSize')}
            value={prefs.pronScale}
            min={0.5}
            max={1.5}
            step={0.05}
            valueText={t('lyrics.percent', { value: percent(prefs.pronScale) })}
            testId="lyrics-settings-pron-scale"
            onChange={(pronScale) => update({ pronScale })}
          />
        </Section>
      ) : null}

      <Section title={t('lyrics.appearance')}>
        <Slider
          label={t('lyrics.fontSize')}
          value={prefs.fontScale}
          min={0.7}
          max={2}
          step={0.05}
          valueText={t('lyrics.percent', { value: percent(prefs.fontScale) })}
          testId="lyrics-settings-font"
          onChange={(fontScale) => update({ fontScale })}
        />
        <Slider
          label={t('lyrics.lineHeight')}
          value={prefs.lineHeight}
          min={1.1}
          max={2.4}
          step={0.05}
          valueText={t('lyrics.lineHeight.value', { value: prefs.lineHeight.toFixed(2) })}
          testId="lyrics-settings-leading"
          onChange={(lineHeight) => update({ lineHeight })}
        />
        <Slider
          label={t('lyrics.bgOpacity')}
          value={prefs.bgOpacity}
          min={0}
          max={1}
          step={0.05}
          valueText={t('lyrics.percent', { value: percent(prefs.bgOpacity) })}
          testId="lyrics-settings-bg"
          onChange={(bgOpacity) => update({ bgOpacity })}
        />

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-muted" id="gk-lyrics-highlight-label">
            {t('lyrics.highlightColor')}
          </span>
          <div role="radiogroup" aria-labelledby="gk-lyrics-highlight-label" className="flex flex-wrap items-center gap-2" data-testid="lyrics-settings-highlight">
            <button
              type="button"
              role="radio"
              aria-checked={prefs.highlightColor === null}
              data-value="auto"
              onClick={() => update({ highlightColor: null })}
              className={cn(
                'gk-focusable inline-flex min-h-11 items-center gap-2 rounded-skin-pill border px-3 font-semibold',
                prefs.highlightColor === null ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface-alt text-fg hover:border-primary-text',
              )}
            >
              <span aria-hidden="true" className="h-4 w-4 rounded-full border border-line bg-lyric-active" />
              {t('lyrics.highlight.auto')}
            </button>
            {HIGHLIGHT_PRESETS.map((preset) => {
              const active = prefs.highlightColor?.toLowerCase() === preset.color;
              return (
                <button
                  key={preset.color}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={t(preset.label)}
                  title={t(preset.label)}
                  data-value={preset.color}
                  onClick={() => update({ highlightColor: preset.color })}
                  className={cn('gk-focusable inline-flex h-11 w-11 items-center justify-center rounded-skin-pill border-2', active ? 'border-fg' : 'border-line hover:border-primary-text')}
                >
                  <span aria-hidden="true" className="h-7 w-7 rounded-full" style={{ background: preset.color }} />
                </button>
              );
            })}
            <label className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted">
              {t('lyrics.highlight.custom')}
              <input
                type="color"
                value={prefs.highlightColor ?? skin?.tokens.colors.lyricActive ?? '#ffffff'}
                data-testid="lyrics-settings-highlight-custom"
                onChange={(event) => update({ highlightColor: event.target.value })}
                className="gk-focusable h-11 w-14 cursor-pointer rounded-skin-md border border-line bg-surface-alt p-1"
              />
            </label>
          </div>
          {!highlight.readable ? (
            <p className="text-sm text-muted" role="status" data-testid="lyrics-highlight-low-contrast">
              {t('lyrics.highlight.lowContrast')}
            </p>
          ) : null}
        </div>
      </Section>

      <Section title={t('lyrics.offset')}>
        {videoId ? (
          <>
            <Slider
              label={t('lyrics.offset')}
              value={offsetSec}
              min={-LYRIC_OFFSET_LIMIT_SEC}
              max={LYRIC_OFFSET_LIMIT_SEC}
              step={0.1}
              valueText={offsetSec === 0 ? t('lyrics.offset.none') : t('lyrics.offset.value', { seconds: formatOffset(offsetSec) })}
              testId="lyrics-settings-offset"
              onChange={(seconds) => useLyrics.getState().setOffset(videoId, seconds)}
            />
            <p className="text-sm text-muted">{t('lyrics.offset.hint')}</p>
            <div>
              <Button icon="restart" disabled={offsetSec === 0} data-testid="lyrics-settings-offset-reset" onClick={() => useLyrics.getState().setOffset(videoId, 0)}>
                {t('lyrics.offset.reset')}
              </Button>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted" data-testid="lyrics-settings-offset-unavailable">
            {t('lyrics.offset.onlySynced')}
          </p>
        )}
      </Section>

      <Section title={t('common.reset')}>
        <div>
          <Button icon="restart" data-testid="lyrics-settings-reset" onClick={() => update({ ...DEFAULT_PREFS.lyrics })}>
            {t('lyrics.appearance.reset')}
          </Button>
        </div>
      </Section>
    </Dialog>
  );
}
