'use client';

import { Tabs as RadixTabs } from 'radix-ui';
import { createContext, useContext, type ComponentProps } from 'react';
import { cn } from '@/lib/cn';

type TabsVariant = 'underline' | 'pills';
const VariantContext = createContext<TabsVariant>('underline');

export interface TabsProps extends ComponentProps<typeof RadixTabs.Root> {
  variant?: TabsVariant;
}

/** Tabs with roving focus (arrow keys) and automatic activation. */
export function Tabs({ variant = 'underline', className, ...props }: TabsProps) {
  return (
    <VariantContext.Provider value={variant}>
      <RadixTabs.Root className={cn('flex flex-col gap-4', className)} {...props} />
    </VariantContext.Provider>
  );
}

export function TabsList({ className, ...props }: ComponentProps<typeof RadixTabs.List>) {
  const variant = useContext(VariantContext);
  return (
    <RadixTabs.List
      className={cn(
        'scrollbar-none flex max-w-full overflow-x-auto',
        variant === 'underline' ? 'gap-6 border-b border-border' : 'w-fit gap-1 rounded-lg bg-white/5 p-1',
        className,
      )}
      {...props}
    />
  );
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof RadixTabs.Trigger>) {
  const variant = useContext(VariantContext);
  return (
    <RadixTabs.Trigger
      className={cn(
        'focus-ring shrink-0 text-sm font-semibold whitespace-nowrap text-muted transition-colors hover:text-fg disabled:pointer-events-none disabled:opacity-50',
        variant === 'underline'
          ? '-mb-px border-b-2 border-transparent pb-3 data-[state=active]:border-primary data-[state=active]:text-fg'
          : 'rounded-md px-3 py-1.5 data-[state=active]:bg-white/12 data-[state=active]:text-fg',
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof RadixTabs.Content>) {
  return <RadixTabs.Content className={cn('focus-ring rounded-md', className)} {...props} />;
}
