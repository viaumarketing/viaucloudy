import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export interface CardProps extends ComponentProps<'div'> {
  /** `interactive` adds hover elevation (for clickable cards wrapping a link). */
  variant?: 'default' | 'elevated' | 'interactive' | 'outline';
}

const VARIANTS = {
  default: 'border border-border bg-surface',
  elevated: 'border border-border bg-surface-elevated shadow-card',
  interactive:
    'border border-border bg-surface transition-[background-color,border-color,transform] duration-200 ease-brand hover:-translate-y-0.5 hover:border-border-strong hover:bg-surface-hover',
  outline: 'border border-border-strong bg-transparent',
} as const;

export function Card({ variant = 'default', className, ...props }: CardProps) {
  return <div className={cn('rounded-xl', VARIANTS[variant], className)} {...props} />;
}

export function CardHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex flex-col gap-1.5 p-6 pb-0', className)} {...props} />;
}

export function CardTitle({ className, ...props }: ComponentProps<'h3'>) {
  return <h3 className={cn('font-display text-lg font-bold text-fg', className)} {...props} />;
}

export function CardDescription({ className, ...props }: ComponentProps<'p'>) {
  return <p className={cn('text-sm text-muted', className)} {...props} />;
}

export function CardContent({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('p-6', className)} {...props} />;
}

export function CardFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div className={cn('flex items-center gap-3 border-t border-border px-6 py-4', className)} {...props} />
  );
}
