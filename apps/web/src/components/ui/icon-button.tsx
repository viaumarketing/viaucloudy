'use client';

import { Slot } from 'radix-ui';
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { cn } from '@/lib/cn';
import { buttonVariants, type ButtonVariant } from './button';
import { Spinner } from './spinner';
import { Tooltip } from './tooltip';

const SIZES = {
  sm: 'size-8 rounded-md [&_svg]:size-4',
  md: 'size-10 rounded-md [&_svg]:size-5',
  lg: 'size-12 rounded-full [&_svg]:size-6',
} as const;

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Accessible name (required: the button has no visible text). Also shown as tooltip unless `tooltip={false}`. */
  label: string;
  icon: ReactNode;
  variant?: ButtonVariant;
  size?: keyof typeof SIZES;
  tooltip?: boolean;
  loading?: boolean;
  /** Render the child element (e.g. a `<Link>`) — pass it as `children`. */
  asChild?: boolean;
  children?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export function IconButton({
  label,
  icon,
  variant = 'ghost',
  size = 'md',
  tooltip = true,
  loading,
  asChild,
  className,
  children,
  disabled,
  type,
  ...props
}: IconButtonProps) {
  const classes = cn(
    'focus-ring inline-flex shrink-0 items-center justify-center transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50',
    buttonVariants[variant],
    'shadow-none',
    SIZES[size],
    className,
  );
  const element = asChild ? (
    <Slot.Root aria-label={label} className={classes} {...props}>
      {children}
    </Slot.Root>
  ) : (
    <button
      type={type ?? 'button'}
      aria-label={label}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Spinner size="sm" label={null} /> : icon}
    </button>
  );
  return tooltip ? <Tooltip content={label}>{element}</Tooltip> : element;
}
