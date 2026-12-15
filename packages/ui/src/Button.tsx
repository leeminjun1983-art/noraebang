import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';
import { Icon, type IconName } from './Icon';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'xl';

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-on-primary hover:brightness-110 shadow-skin-sm',
  accent: 'bg-accent text-on-accent hover:brightness-110 shadow-skin-sm',
  secondary: 'bg-surface-alt text-fg border border-line hover:border-primary-text',
  ghost: 'bg-transparent text-fg hover:bg-surface-alt',
  danger: 'bg-danger text-on-danger hover:brightness-110',
};

// Minimum touch target is 44px (md and up). "sm" is compact for dense lists with a mouse only:
// on a touch screen (phones, tablets, TVs with touch) it grows to the same 44px.
const SIZE: Record<ButtonSize, string> = {
  sm: 'min-h-9 [@media(pointer:coarse)]:min-h-11 px-3 text-sm gap-1.5',
  md: 'min-h-11 px-4 text-base gap-2',
  lg: 'min-h-[3.25rem] px-5 text-lg gap-2.5',
  xl: 'min-h-[4.5rem] px-7 text-2xl gap-3',
};

const ICON_ONLY: Record<ButtonSize, string> = {
  sm: 'min-h-9 min-w-9 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 px-0',
  md: 'min-h-11 min-w-11 px-0',
  lg: 'min-h-[3.25rem] min-w-[3.25rem] px-0',
  xl: 'min-h-[4.5rem] min-w-[4.5rem] px-0',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  /** Render only the icon; `aria-label` is then required for screen readers. */
  iconOnly?: boolean;
  pressed?: boolean;
  block?: boolean;
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, iconOnly, pressed, block, className, children, type, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      aria-pressed={pressed}
      className={cn(
        'gk-focusable inline-flex max-w-full shrink-0 select-none items-center justify-center rounded-skin-pill font-semibold',
        'transition duration-fast ease-skin disabled:cursor-not-allowed disabled:opacity-50',
        VARIANT[variant],
        SIZE[size],
        iconOnly && ICON_ONLY[size],
        pressed && variant !== 'primary' && 'border-primary-text text-primary-text',
        block && 'w-full',
        className,
      )}
      {...rest}
    >
      {icon ? <Icon name={icon} /> : null}
      {iconOnly ? null : children}
    </button>
  );
});
