import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

/** Keyboard key hint, e.g. <Kbd>Esc</Kbd> or <Kbd>/</Kbd>. */
export function Kbd({ className, ...props }: ComponentProps<'kbd'>) {
  return (
    <kbd
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded border border-border-strong border-b-2 bg-white/5 px-1.5 font-sans text-[0.6875rem] font-semibold text-muted',
        className,
      )}
      {...props}
    />
  );
}
