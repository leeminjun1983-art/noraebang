'use client';

import { useId, useState, type ReactNode } from 'react';
import { Button, Icon, cn } from '@gk/ui';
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
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  testId?: string;
  multiline?: boolean;
}) {
  const id = useId();
  return (
    <FieldRow label={label} hint={hint} htmlFor={id}>
      {multiline ? (
        <textarea id={id} rows={4} className={cn(INPUT, 'py-2')} value={value} placeholder={placeholder} data-testid={testId} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input id={id} type="text" className={INPUT} value={value} placeholder={placeholder} data-testid={testId} onChange={(event) => onChange(event.target.value)} />
      )}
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
