import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export type BadgeVariant =
  'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'outline' | 'highlight';

const VARIANTS: Record<BadgeVariant, string> = {
  neutral: 'bg-white/10 text-fg',
  // The deeper fill gradient: white on the signature gradient is only 3.2:1.
  brand: 'bg-brand-fill-gradient text-on-primary',
  success: 'bg-success/15 text-success',
  warning: 'bg-warning/15 text-warning',
  danger: 'bg-danger/15 text-danger',
  info: 'bg-primary/15 text-primary-hover',
  outline: 'border border-border-strong text-muted',
  highlight: 'bg-highlight text-bg',
};

export interface BadgeProps extends ComponentProps<'span'> {
  variant?: BadgeVariant;
  size?: 'sm' | 'md';
}

export function Badge({ variant = 'neutral', size = 'md', className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex w-fit shrink-0 items-center gap-1 rounded-full font-semibold whitespace-nowrap [&_svg]:size-3',
        size === 'sm' ? 'px-2 py-0.5 text-[0.6875rem]' : 'px-2.5 py-1 text-xs',
        VARIANTS[variant],
        className,
      )}
      {...props}
    />
  );
}
