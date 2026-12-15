'use client';

import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { cn } from './cn';
import { Icon, type IconName } from './Icon';

const FIELD =
  'gk-focusable min-h-11 w-full rounded-skin-md border border-line bg-surface-alt px-3 text-fg placeholder:text-muted disabled:opacity-50';

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string | null;
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField({ label, hint, error, className, id, ...rest }, ref) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const describedBy = error ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      {label ? (
        <label htmlFor={fieldId} className="text-sm font-medium text-muted">
          {label}
        </label>
      ) : null}
      <input ref={ref} id={fieldId} aria-invalid={error ? true : undefined} aria-describedby={describedBy} className={cn(FIELD, error && 'border-danger', className)} {...rest} />
      {error ? (
        <p id={`${fieldId}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${fieldId}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
});

export interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  hint?: string;
  options: ReadonlyArray<{ value: string; label: string; disabled?: boolean }>;
}

export function SelectField({ label, hint, options, className, id, ...rest }: SelectFieldProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <div className="flex flex-col gap-1.5">
      {label ? (
        <label htmlFor={fieldId} className="text-sm font-medium text-muted">
          {label}
        </label>
      ) : null}
      <select id={fieldId} aria-describedby={hint ? `${fieldId}-hint` : undefined} className={cn(FIELD, 'pe-8', className)} {...rest}>
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
      {hint ? (
        <p id={`${fieldId}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  testId?: string;
}

/** On/off switch with a full-width label row (large touch target). */
export function Switch({ checked, onChange, label, description, disabled, testId }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className="gk-focusable flex min-h-12 w-full items-center justify-between gap-4 rounded-skin-md px-2 py-2 text-start hover:bg-surface-alt disabled:opacity-50"
    >
      <span className="flex min-w-0 flex-col">
        <span className="font-medium">{label}</span>
        {description ? <span className="text-sm text-muted">{description}</span> : null}
      </span>
      <span
        aria-hidden="true"
        className={cn('relative h-7 w-12 shrink-0 rounded-skin-pill border transition duration-fast', checked ? 'border-primary bg-primary' : 'border-line bg-surface-alt')}
      >
        <span
          className={cn('absolute top-0.5 h-[1.375rem] w-[1.375rem] rounded-skin-pill transition-all duration-fast', checked ? 'bg-on-primary start-[1.375rem]' : 'bg-muted start-0.5')}
        />
      </span>
    </button>
  );
}

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  /** Text shown next to the label, e.g. "120%". */
  valueText?: string;
  disabled?: boolean;
  testId?: string;
}

export function Slider({ label, value, min, max, step, onChange, valueText, disabled, testId }: SliderProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 text-sm">
        <label htmlFor={id} className="font-medium text-muted">
          {label}
        </label>
        {valueText ? <span className="tabular-nums text-fg">{valueText}</span> : null}
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        data-testid={testId}
        aria-valuetext={valueText}
        onChange={(event) => onChange(Number(event.target.value))}
        className="gk-focusable gk-range h-11 w-full cursor-pointer"
      />
    </div>
  );
}

export interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; icon?: IconName; disabled?: boolean }>;
  onChange: (value: T) => void;
  /** `sm` is for toolbars: denser text, same touch height as `md`. */
  size?: 'sm' | 'md' | 'lg';
  testId?: string;
}

/** Single-choice button group (radio semantics). */
export function Segmented<T extends string>({ label, value, options, onChange, size = 'md', testId }: SegmentedProps<T>) {
  return (
    <div role="radiogroup" aria-label={label} data-testid={testId} className={cn('flex flex-wrap', size === 'sm' ? 'gap-1' : 'gap-1.5')}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={option.disabled}
            data-value={option.value}
            onClick={() => onChange(option.value)}
            className={cn(
              'gk-focusable inline-flex items-center justify-center gap-1.5 rounded-skin-pill border font-semibold transition duration-fast disabled:opacity-50',
              size === 'lg' ? 'min-h-[3.25rem] px-5 text-lg' : size === 'sm' ? 'min-h-11 px-2.5 text-sm' : 'min-h-11 px-4',
              active ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface-alt text-fg hover:border-primary-text',
            )}
          >
            {option.icon ? <Icon name={option.icon} /> : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function Badge({ children, tone = 'neutral', className }: { children: ReactNode; tone?: 'neutral' | 'primary' | 'accent' | 'success' | 'warning' | 'danger'; className?: string }) {
  const tones = {
    neutral: 'border-line text-muted',
    primary: 'border-primary-text text-primary-text',
    accent: 'border-accent text-accent',
    success: 'border-success text-success',
    warning: 'border-warning text-warning',
    danger: 'border-danger text-danger',
  } as const;
  return <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-skin-pill border px-2 py-0.5 text-xs font-semibold', tones[tone], className)}>{children}</span>;
}

export function Spinner({ label, className }: { label: string; className?: string }) {
  return (
    <span role="status" className={cn('inline-flex items-center gap-2 text-muted', className)}>
      <span aria-hidden="true" className="gk-spin h-5 w-5 rounded-full border-2 border-line border-t-primary-text" />
      <span>{label}</span>
    </span>
  );
}

export interface NoticeProps {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  testId?: string;
  /** A standing note that is part of the page (not news about something that just happened): not announced as a live message. */
  quiet?: boolean;
  /** `end`: the action sits next to the text (one short row instead of two) and wraps below only when there is no room. */
  actionPlacement?: 'below' | 'end';
}

const NOTICE_ICON: Record<NonNullable<NoticeProps['tone']>, IconName> = { info: 'info', warning: 'alert', danger: 'alert', success: 'check' };
const NOTICE_TONE: Record<NonNullable<NoticeProps['tone']>, string> = {
  info: 'border-line text-fg',
  warning: 'border-warning text-fg',
  danger: 'border-danger text-fg',
  success: 'border-success text-fg',
};
const NOTICE_ICON_TONE: Record<NonNullable<NoticeProps['tone']>, string> = { info: 'text-primary-text', warning: 'text-warning', danger: 'text-danger', success: 'text-success' };

/** Inline message block for states, warnings and errors (always text, never color alone). */
export function Notice({ tone = 'info', title, children, action, className, testId, quiet, actionPlacement = 'below' }: NoticeProps) {
  const end = actionPlacement === 'end';
  return (
    <div
      role={quiet ? 'note' : tone === 'danger' || tone === 'warning' ? 'alert' : 'status'}
      data-testid={testId}
      className={cn('flex items-start gap-3 rounded-skin-md border bg-surface-alt p-3', end && 'flex-wrap items-center gap-y-2 py-2', NOTICE_TONE[tone], className)}
    >
      <Icon name={NOTICE_ICON[tone]} className={cn('shrink-0', end ? '' : 'mt-0.5', NOTICE_ICON_TONE[tone])} />
      <div className={cn('min-w-0 flex-1', end && 'basis-40')}>
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className="text-sm text-muted">{children}</div> : null}
        {action && !end ? <div className="mt-2 flex flex-wrap gap-2">{action}</div> : null}
      </div>
      {action && end ? <div className="ms-auto flex flex-wrap gap-2">{action}</div> : null}
    </div>
  );
}

export function EmptyState({ icon, title, body, action, testId }: { icon: IconName; title: string; body?: string; action?: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center">
      <Icon name={icon} size={40} className="text-muted" />
      <p className="text-lg font-semibold">{title}</p>
      {body ? <p className="max-w-md text-sm text-muted">{body}</p> : null}
      {action ? <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

export function Panel({ title, actions, children, className, testId, as: Tag = 'section' }: { title?: string; actions?: ReactNode; children: ReactNode; className?: string; testId?: string; as?: 'section' | 'div' | 'aside' }) {
  return (
    <Tag data-testid={testId} className={cn('flex min-h-0 flex-col rounded-skin-lg border border-line bg-surface shadow-skin-sm', className)}>
      {title || actions ? (
        <header className="flex min-h-[3.25rem] flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
          {title ? <h2 className="min-w-0 truncate font-display text-lg font-bold">{title}</h2> : <span />}
          {/* With a wide font or a long translation the actions move to their own row instead of pushing the page sideways. */}
          {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">{actions}</div> : null}
        </header>
      ) : null}
      {children}
    </Tag>
  );
}
