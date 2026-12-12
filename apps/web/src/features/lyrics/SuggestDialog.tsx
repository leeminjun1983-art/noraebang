'use client';

import { useMemo, useState } from 'react';
import type { PublicLyrics } from '@gk/lyrics/client';
import type { LyricsPronunciation, TargetScript } from '@gk/pronunciation';
import type { MessageKey } from '@gk/i18n';
import { COMMON_ERRORS, isAppError } from '@gk/shared-types';
import { Button, Dialog, Notice, SelectField, TextField, toast } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { api } from '@/lib/api';

export const SUGGESTION_MAX = 400;

/** What to tell the singer for each way the server can say no. */
function failureText(error: unknown): MessageKey {
  if (!isAppError(error)) return 'pron.suggest.failed';
  if (error.code === 'SUGGESTION_REJECTED') return 'pron.suggest.same';
  if (error.code === COMMON_ERRORS.RATE_LIMITED || error.code === 'SUGGESTIONS_FULL' || error.code === COMMON_ERRORS.FEATURE_DISABLED) return 'pron.suggest.later';
  return 'pron.suggest.failed';
}

export interface SuggestDialogProps {
  onClose: () => void;
  lyrics: PublicLyrics;
  pronunciation: LyricsPronunciation;
  target: TargetScript;
  /** The line being sung when the dialog was opened (-1: none). */
  initialLine: number;
}

/**
 * M06 "사용자 수정 제안" (work order §8.5): a singer proposes a better pronunciation for one line.
 * Nothing changes on screen — the operator reviews suggestions in the dashboard first.
 *
 * Render it only while it is open: every opening then starts from the line being sung at that
 * moment, with nothing left over from the time before.
 */
export function SuggestDialog({ onClose, lyrics, pronunciation, target, initialLine }: SuggestDialogProps) {
  const t = useT();
  const choices = useMemo(() => lyrics.lines.map((line, index) => ({ index, text: line.text })).filter((line) => line.text !== ''), [lyrics]);
  // The starting line is fixed when the dialog opens; the song moving on must not change the form.
  const [lineIndex, setLineIndex] = useState(() => (choices.some((line) => line.index === initialLine) ? initialLine : (choices[0]?.index ?? 0)));
  const [text, setText] = useState(() => pronunciation.lines[lineIndex]?.text ?? '');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const shown = pronunciation.lines[lineIndex]?.text ?? '';
  const original = lyrics.lines[lineIndex]?.text ?? '';
  const clean = text.replace(/\s+/g, ' ').trim();
  const unchanged = clean === shown;

  const send = async () => {
    if (clean === '' || unchanged || sending) return;
    setSending(true);
    setError(null);
    try {
      const answer = await api<{ stored?: boolean }>(`/api/lyrics/${encodeURIComponent(lyrics.id)}/suggestions`, { method: 'POST', body: { lineIndex, target, suggestion: clean } });
      toast.show(t(answer?.stored === false ? 'pron.suggest.duplicate' : 'pron.suggest.sent'), { tone: 'success' });
      onClose();
    } catch (cause) {
      setError(failureText(cause));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('pron.suggest')}
      closeLabel={t('common.close')}
      variant="sheet"
      size="md"
      testId="suggest-dialog"
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={clean === '' || unchanged || sending} data-testid="suggest-send" onClick={() => void send()}>
            {t('pron.suggest.send')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <SelectField
          label={t('pron.suggest.line')}
          value={String(lineIndex)}
          data-testid="suggest-line"
          onChange={(event) => {
            const next = Number(event.target.value);
            setLineIndex(next);
            setText(pronunciation.lines[next]?.text ?? '');
            setError(null);
          }}
          options={choices.map((line, order) => ({ value: String(line.index), label: `${order + 1}. ${line.text.length > 40 ? `${line.text.slice(0, 40)}…` : line.text}` }))}
        />
        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="font-medium text-muted">{t('pron.suggest.original')}</dt>
          <dd lang={lyrics.language === 'und' ? undefined : lyrics.language} data-testid="suggest-original">
            {original}
          </dd>
          <dt className="font-medium text-muted">{t('pron.suggest.shown')}</dt>
          <dd data-testid="suggest-shown">{shown}</dd>
        </dl>
        <TextField
          label={t('pron.suggest.label')}
          hint={t('pron.suggest.hint')}
          value={text}
          maxLength={SUGGESTION_MAX}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          data-autofocus
          data-testid="suggest-text"
          onChange={(event) => {
            setText(event.target.value);
            setError(null);
          }}
        />
        {error ? (
          <Notice tone="warning" testId="suggest-error">
            {t(error)}
          </Notice>
        ) : null}
      </form>
    </Dialog>
  );
}
