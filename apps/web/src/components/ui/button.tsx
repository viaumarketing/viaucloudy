import { Slot } from 'radix-ui';
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { cn } from '@/lib/cn';
import { Spinner } from './spinner';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline' | 'link';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'xl';

const base =
  'focus-ring relative inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap font-semibold transition-[background-color,color,box-shadow,transform,opacity] duration-150 ease-brand disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 active:scale-[0.98]';

export const buttonVariants: Record<ButtonVariant, string> = {
  // Filled variants use the `*-fill` shades: white labels at ≥ 4.5:1 (see globals.css).
  primary:
    'bg-primary-fill text-on-primary shadow-[0_8px_24px_-10px_rgb(76_141_255_/_0.8)] hover:bg-primary-fill-hover active:bg-primary-fill-pressed',
  secondary: 'bg-white/10 text-fg backdrop-blur hover:bg-white/16 active:bg-white/20',
  ghost: 'bg-transparent text-fg hover:bg-white/8 active:bg-white/12',
  danger: 'bg-danger-fill text-white hover:bg-danger-fill-hover active:bg-danger-fill-pressed',
  outline: 'border border-border-strong bg-transparent text-fg hover:border-white/40 hover:bg-white/5',
  link: 'h-auto! bg-transparent p-0! text-primary underline-offset-4 hover:underline active:scale-100',
};

export const buttonSizes: Record<ButtonSize, string> = {
  sm: 'h-8 rounded-md px-3 text-sm [&_svg]:size-4',
  md: 'h-10 rounded-md px-4 text-sm [&_svg]:size-4',
  lg: 'h-12 rounded-lg px-6 text-base [&_svg]:size-5',
  xl: 'h-14 rounded-lg px-8 text-lg [&_svg]:size-5',
};

/** Class names of a button, for links styled as buttons without `asChild`. */
export function buttonClassName({
  variant = 'primary',
  size = 'md',
  fullWidth,
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; fullWidth?: boolean; className?: string } = {}): string {
  return cn(base, buttonVariants[variant], buttonSizes[size], fullWidth && 'w-full', className);
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner, disables the button and sets `aria-busy`. The label stays for layout stability. */
  loading?: boolean;
  /** Text announced while loading (default: the button label stays). */
  loadingLabel?: string;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  fullWidth?: boolean;
  /** Render the child element (e.g. a Next `<Link>`) with button styles. */
  asChild?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  loadingLabel,
  leftIcon,
  rightIcon,
  fullWidth,
  asChild,
  className,
  children,
  disabled,
  type,
  ...props
}: ButtonProps) {
  const classes = buttonClassName({ variant, size, fullWidth, className });
  if (asChild) {
    return (
      <Slot.Root className={classes} {...props}>
        {children}
      </Slot.Root>
    );
  }
  return (
    <button
      type={type ?? 'button'}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Spinner size="sm" label={null} /> : leftIcon}
      {loading && loadingLabel ? loadingLabel : children}
      {!loading && rightIcon}
    </button>
  );
}
