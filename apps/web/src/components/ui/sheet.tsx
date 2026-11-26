'use client';

import { X } from 'lucide-react';
import { Dialog as RadixDialog } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';
import { DialogOverlay } from './dialog';

export const Sheet = RadixDialog.Root;
export const SheetTrigger = RadixDialog.Trigger;
export const SheetClose = RadixDialog.Close;

const SIDES = {
  right:
    'inset-y-0 right-0 h-full w-[min(24rem,calc(100vw-3rem))] border-l data-[state=open]:animate-slide-in-right data-[state=closed]:animate-slide-out-right',
  left: 'inset-y-0 left-0 h-full w-[min(20rem,calc(100vw-3rem))] border-r data-[state=open]:animate-slide-in-left data-[state=closed]:animate-slide-out-left',
  bottom:
    'inset-x-0 bottom-0 max-h-[85dvh] rounded-t-xl border-t data-[state=open]:animate-slide-in-bottom data-[state=closed]:animate-slide-out-bottom',
} as const;

export interface SheetContentProps extends ComponentProps<typeof RadixDialog.Content> {
  side?: keyof typeof SIDES;
  /** Required for screen readers; hidden visually when `hideTitle`. */
  title: string;
  hideTitle?: boolean;
  description?: string;
}

/** Drawer sliding in from an edge (mobile navigation, filters, detail panels). */
export function SheetContent({
  side = 'right',
  title,
  hideTitle,
  description,
  className,
  children,
  ...props
}: SheetContentProps) {
  return (
    <RadixDialog.Portal>
      <DialogOverlay />
      <RadixDialog.Content
        className={cn(
          'fixed z-50 flex flex-col overflow-y-auto border-border bg-surface shadow-popover outline-none',
          SIDES[side],
          className,
        )}
        {...props}
      >
        <div className={cn('flex items-center justify-between gap-4 px-5 pt-5 pb-3', hideTitle && 'sr-only')}>
          <RadixDialog.Title className="font-display text-lg font-bold">{title}</RadixDialog.Title>
        </div>
        {description ? (
          <RadixDialog.Description className="px-5 text-sm text-muted">{description}</RadixDialog.Description>
        ) : (
          <RadixDialog.Description className="sr-only">{title}</RadixDialog.Description>
        )}
        <div className="flex-1 px-5 pb-5">{children}</div>
        <RadixDialog.Close
          aria-label="Close"
          className="focus-ring absolute top-4 right-4 inline-flex size-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-white/8 hover:text-fg"
        >
          <X className="size-4" aria-hidden="true" />
        </RadixDialog.Close>
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}
