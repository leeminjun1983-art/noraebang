'use client';

import { useId, useState, type ReactNode } from 'react';
import { parseYouTubeVideoId } from '@gk/shared-types';
import { Button, Icon, cn, type IconName } from '@gk/ui';
import { useTx } from '@/lib/tx';

const INPUT = 'gk-focusable min-h-11 w-full rounded-skin-md border border-line bg-surface-alt px-3 text-fg placeholder:text-muted disabled:opacity-50';

export function FieldRow({ label, hint, children, htmlFor }: { label: string; hint?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-semibold">
        {label}
      </label>
      {children}
      {hint ? <p className="text-sm text-muted">{hint}</p> : null}
    </div>
  );
}

export function NumberInput({
  label,
  hint,
  value,
  onChange,
  min,
  max,
  step = 1,
  testId,
}: {
  label: string;
  hint?: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  testId?: string;
}) {
  const id = useId();
  return (
    <FieldRow label={label} hint={hint} htmlFor={id}>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        className={INPUT}
        value={Number.isFinite(value) ? value : ''}
        min={min}
        max={max}
        step={step}
        data-testid={testId}
        onChange={(event) => {
          const next = event.target.value === '' ? Number.NaN : Number(event.target.value);
          onChange(next);
        }}
      />
    </FieldRow>
  );
}

export function TextInput({
  label,
  hint,
  value,
  onChange,
  placeholder,
  testId,
  multiline,
  rows = 4,
  mono,
  lang,
  maxLength,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  testId?: string;
  multiline?: boolean;
  /** Height of a multi-line field, in rows. */
  rows?: number;
  /** Fixed-width letters (time tags, codes). */
  mono?: boolean;
  /** Language of the text typed here, when it is not the dashboard's (fonts, spell check). */
  lang?: string;
  maxLength?: number;
}) {
  const id = useId();
  const shared = { id, value, placeholder, lang, maxLength, 'data-testid': testId, spellCheck: mono ? false : undefined } as const;
  return (
    <FieldRow label={label} hint={hint} htmlFor={id}>
      {multiline ? (
        <textarea {...shared} rows={rows} className={cn(INPUT, 'py-2', mono && 'font-mono text-sm')} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input {...shared} type="text" className={cn(INPUT, mono && 'font-mono text-sm')} onChange={(event) => onChange(event.target.value)} />
      )}
    </FieldRow>
  );
}

/** A statement the operator has to tick (it is never ticked for them). */
export function CheckboxRow({ label, hint, checked, onChange, testId }: { label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void; testId?: string }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3 rounded-skin-md border border-line p-2.5">
      <input id={id} type="checkbox" checked={checked} data-testid={testId} onChange={(event) => onChange(event.target.checked)} className="gk-focusable h-8 w-8 shrink-0 cursor-pointer accent-[rgb(var(--gk-color-primary))]" />
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer py-1">
        <span className="font-semibold">{label}</span>
        {hint ? <span className="mt-0.5 block text-sm text-muted">{hint}</span> : null}
      </label>
    </div>
  );
}

/** A destructive action is asked twice: the first press turns the button into "really?" and "cancel". */
export function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  disabled,
  testId,
  icon = 'trash',
}: {
  label: string;
  confirmLabel: string;
  onConfirm: () => void;
  disabled?: boolean;
  testId?: string;
  icon?: IconName;
}) {
  const tx = useTx();
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button icon={icon} disabled={disabled} data-testid={testId} onClick={() => setAsking(true)}>
        {label}
      </Button>
    );
  }
  return (
    <span role="group" aria-label={label} className="inline-flex flex-wrap items-center gap-1.5">
      <Button
        variant="danger"
        disabled={disabled}
        data-testid={testId ? `${testId}-yes` : undefined}
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </Button>
      <Button onClick={() => setAsking(false)}>{tx('취소', 'Cancel')}</Button>
    </span>
  );
}

/**
 * YouTube videos, typed as a link or a video id. Only the id is kept — that is what the service
 * stores; nothing is fetched from YouTube here.
 */
export function VideoIdsInput({
  label,
  hint,
  values,
  onChange,
  testId,
  maxItems = 50,
  addLabel,
}: {
  label: string;
  hint?: string;
  values: readonly string[];
  onChange: (values: string[]) => void;
  testId?: string;
  maxItems?: number;
  addLabel?: string;
}) {
  const tx = useTx();
  const id = useId();
  const [text, setText] = useState('');
  const [rejected, setRejected] = useState<string[]>([]);
  const add = () => {
    const parts = text
      .split(/[,\s]+/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const next = [...values];
    const bad: string[] = [];
    for (const part of parts) {
      const videoId = parseYouTubeVideoId(part);
      if (videoId === null) bad.push(part);
      else if (!next.includes(videoId) && next.length < maxItems) next.push(videoId);
    }
    if (next.length !== values.length) onChange(next);
    setRejected(bad);
    // What could not be read stays in the field to be corrected.
    setText(bad.join(' '));
  };
  return (
    <FieldRow label={label} hint={hint} htmlFor={id}>
      <ul className="flex flex-wrap gap-1.5" data-testid={testId ? `${testId}-list` : undefined}>
        {values.map((value) => (
          <li key={value} className="inline-flex items-center gap-1 rounded-skin-pill border border-line bg-surface-alt py-0.5 pe-0.5 ps-3 font-mono text-sm">
            <span className="break-all">{value}</span>
            <button
              type="button"
              aria-label={`${tx('삭제', 'Remove')}: ${value}`}
              onClick={() => onChange(values.filter((item) => item !== value))}
              className="gk-focusable flex h-8 w-8 items-center justify-center rounded-skin-pill text-muted hover:text-fg"
            >
              <Icon name="close" size={16} />
            </button>
          </li>
        ))}
        {values.length === 0 ? <li className="text-sm text-muted">{tx('(없음)', '(none)')}</li> : null}
      </ul>
      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          className={INPUT}
          value={text}
          placeholder={tx('YouTube 주소 또는 영상 ID', 'YouTube link or video id')}
          data-testid={testId ? `${testId}-input` : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setRejected([]);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
        />
        <Button icon="plus" onClick={add} data-testid={testId ? `${testId}-add` : undefined}>
          {addLabel ?? tx('추가', 'Add')}
        </Button>
      </div>
      {rejected.length > 0 ? (
        <p role="alert" className="text-sm text-danger" data-testid={testId ? `${testId}-rejected` : undefined}>
          {tx('YouTube 영상 주소나 ID로 읽을 수 없습니다', 'Not a YouTube video link or id')}: {rejected.join(', ')}
        </p>
      ) : null}
    </FieldRow>
  );
}

export function SelectInput<T extends string>({
  label,
  hint,
  value,
  onChange,
  options,
  testId,
}: {
  label: string;
  hint?: string;
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<{ value: T; label: string }>;
  testId?: string;
}) {
  const id = useId();
  return (
    <FieldRow label={label} hint={hint} htmlFor={id}>
      <select id={id} className={cn(INPUT, 'pe-8')} value={value} data-testid={testId} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldRow>
  );
}

/** Editable list of short strings (keywords, channel ids …) shown as removable chips. */
export function TagListInput({
  label,
  hint,
  values,
  onChange,
  placeholder,
  testId,
  maxItems = 200,
}: {
  label: string;
  hint?: string;
  values: readonly string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
  testId?: string;
  maxItems?: number;
}) {
  const tx = useTx();
  const id = useId();
  const [text, setText] = useState('');
  const add = () => {
    // Several entries can be pasted at once, separated by commas or new lines.
    const parts = text
      .split(/[,\n]/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const next = [...values];
    for (const part of parts) if (!next.includes(part) && next.length < maxItems) next.push(part);
    onChange(next);
    setText('');
  };
  return (
    <FieldRow label={label} hint={hint} htmlFor={id}>
      <ul className="flex flex-wrap gap-1.5" data-testid={testId ? `${testId}-list` : undefined}>
        {values.map((value) => (
          <li key={value} className="inline-flex items-center gap-1 rounded-skin-pill border border-line bg-surface-alt py-0.5 pe-0.5 ps-3 text-sm">
            <span className="break-all">{value}</span>
            <button
              type="button"
              aria-label={`${tx('삭제', 'Remove')}: ${value}`}
              onClick={() => onChange(values.filter((item) => item !== value))}
              className="gk-focusable flex h-8 w-8 items-center justify-center rounded-skin-pill text-muted hover:text-fg"
            >
              <Icon name="close" size={16} />
            </button>
          </li>
        ))}
        {values.length === 0 ? <li className="text-sm text-muted">{tx('(없음)', '(none)')}</li> : null}
      </ul>
      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          className={INPUT}
          value={text}
          placeholder={placeholder}
          data-testid={testId ? `${testId}-input` : undefined}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
        />
        <Button icon="plus" onClick={add} data-testid={testId ? `${testId}-add` : undefined}>
          {tx('추가', 'Add')}
        </Button>
      </div>
    </FieldRow>
  );
}

export function ColorInput({ label, value, fallback, onChange, testId }: { label: string; value: string | undefined; fallback: string; onChange: (value: string | undefined) => void; testId?: string }) {
  const tx = useTx();
  const id = useId();
  const overridden = value !== undefined;
  return (
    <div className="flex items-center gap-2">
      <input id={id} type="color" value={value ?? fallback} data-testid={testId} onChange={(event) => onChange(event.target.value)} className="gk-focusable h-11 w-14 shrink-0 cursor-pointer rounded-skin-sm border border-line bg-surface-alt" />
      <label htmlFor={id} className="min-w-0 flex-1 text-sm">
        <span className="font-semibold">{label}</span> <span className="font-mono text-muted">{value ?? fallback}</span>
      </label>
      {overridden ? (
        <Button size="sm" variant="ghost" onClick={() => onChange(undefined)}>
          {tx('원래대로', 'Reset')}
        </Button>
      ) : null}
    </div>
  );
}
