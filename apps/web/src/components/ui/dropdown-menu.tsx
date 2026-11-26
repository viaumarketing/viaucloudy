'use client';

import { Check } from 'lucide-react';
import { DropdownMenu as RadixMenu, Slot } from 'radix-ui';
import { Fragment, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export const DropdownMenu = RadixMenu.Root;
export const DropdownMenuTrigger = RadixMenu.Trigger;
export const DropdownMenuGroup = RadixMenu.Group;

export function DropdownMenuContent({
  className,
  sideOffset = 8,
  align = 'end',
  ...props
}: ComponentProps<typeof RadixMenu.Content>) {
  return (
    <RadixMenu.Portal>
      <RadixMenu.Content
        sideOffset={sideOffset}
        align={align}
        collisionPadding={8}
        className={cn(
          'z-[60] min-w-56 overflow-hidden rounded-lg border border-border bg-surface-elevated/95 p-1 text-sm shadow-popover backdrop-blur-xl',
          'data-[state=open]:animate-pop-in data-[state=closed]:animate-fade-out',
          className,
        )}
        {...props}
      />
    </RadixMenu.Portal>
  );
}

const itemClass =
  'relative flex cursor-pointer select-none items-center gap-2.5 rounded-md px-2.5 py-2 text-fg outline-none transition-colors data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-white/8 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted';

export interface DropdownMenuItemProps extends ComponentProps<typeof RadixMenu.Item> {
  icon?: ReactNode;
  variant?: 'default' | 'danger';
  /** Right-aligned hint (e.g. a keyboard shortcut). */
  shortcut?: ReactNode;
}

/** Menu item. With `asChild`, pass a single element (e.g. a Next `<Link>`); the icon is placed inside it. */
export function DropdownMenuItem({
  icon,
  variant = 'default',
  shortcut,
  asChild,
  className,
  children,
  ...props
}: DropdownMenuItemProps) {
  return (
    <RadixMenu.Item
      asChild={asChild}
      className={cn(
        itemClass,
        variant === 'danger' && 'text-danger data-[highlighted]:bg-danger/12 [&_svg]:text-danger',
        className,
      )}
      {...props}
    >
      {asChild ? (
        [<Fragment key="icon">{icon}</Fragment>, <Slot.Slottable key="item">{children}</Slot.Slottable>]
      ) : (
        <>
          {icon}
          <span className="flex-1 truncate">{children}</span>
          {shortcut && <span className="ml-auto text-xs text-subtle">{shortcut}</span>}
        </>
      )}
    </RadixMenu.Item>
  );
}

export function DropdownMenuCheckboxItem({
  className,
  children,
  ...props
}: ComponentProps<typeof RadixMenu.CheckboxItem>) {
  return (
    <RadixMenu.CheckboxItem className={cn(itemClass, 'pl-8', className)} {...props}>
      <RadixMenu.ItemIndicator className="absolute left-2.5 flex">
        <Check aria-hidden="true" />
      </RadixMenu.ItemIndicator>
      {children}
    </RadixMenu.CheckboxItem>
  );
}

export function DropdownMenuLabel({ className, ...props }: ComponentProps<typeof RadixMenu.Label>) {
  return (
    <RadixMenu.Label
      className={cn('px-2.5 py-1.5 text-xs font-semibold tracking-wide text-subtle uppercase', className)}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({ className, ...props }: ComponentProps<typeof RadixMenu.Separator>) {
  return <RadixMenu.Separator className={cn('-mx-1 my-1 h-px bg-border', className)} {...props} />;
}
