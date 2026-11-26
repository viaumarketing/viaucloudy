'use client';

import { useApi, useAvatars } from '@viaucloudy/app-core';
import type { Avatar as AvatarItem, AvatarCategory } from '@viaucloudy/contracts';
import { Check } from 'lucide-react';
import { RadioGroup as RadixRadioGroup } from 'radix-ui';
import { ErrorState, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';

const CATEGORY_LABELS: Record<AvatarCategory, string> = {
  clouds: 'Clouds',
  creatures: 'Creatures',
  space: 'Space',
  bots: 'Bots',
  kids: 'Kids',
};
const ORDER: AvatarCategory[] = ['clouds', 'creatures', 'space', 'bots', 'kids'];

export interface AvatarPickerProps {
  value: string | undefined;
  onChange: (key: string) => void;
  /** Kids profiles see the kids set first. */
  kidsFirst?: boolean;
  'aria-labelledby'?: string;
}

/** Built-in avatar set as one radio group (arrow keys move, Space selects), grouped by category. */
export function AvatarPicker({ value, onChange, kidsFirst, ...props }: AvatarPickerProps) {
  const api = useApi();
  const avatars = useAvatars();

  if (avatars.isPending) {
    return (
      <div className="grid grid-cols-5 gap-2 sm:grid-cols-6" aria-busy="true">
        {Array.from({ length: 12 }, (_, i) => (
          <Skeleton key={i} className="aspect-square rounded-lg" />
        ))}
      </div>
    );
  }
  if (avatars.isError)
    return <ErrorState size="sm" error={avatars.error} onRetry={() => void avatars.refetch()} />;

  const order = kidsFirst ? ['kids' as const, ...ORDER.filter((c) => c !== 'kids')] : ORDER;
  const groups = order
    .map((category) => ({ category, items: avatars.data.avatars.filter((a) => a.category === category) }))
    .filter((g) => g.items.length > 0);

  return (
    <RadixRadioGroup.Root
      // Always controlled ('' = nothing picked yet): switching from uncontrolled to controlled on the first
      // pick is a React / Radix warning and can drop the selection.
      value={value ?? ''}
      onValueChange={onChange}
      className="scrollbar-none grid max-h-72 gap-4 overflow-y-auto rounded-lg border border-border bg-white/[0.02] p-3"
      aria-labelledby={props['aria-labelledby']}
    >
      {groups.map(({ category, items }) => (
        <div key={category} className="grid gap-2">
          <p className="text-xs font-semibold tracking-wide text-subtle uppercase" aria-hidden="true">
            {CATEGORY_LABELS[category]}
          </p>
          <div className="grid grid-cols-5 gap-2 sm:grid-cols-6">
            {items.map((avatar: AvatarItem) => (
              <RadixRadioGroup.Item
                key={avatar.key}
                value={avatar.key}
                aria-label={`${avatar.label} (${CATEGORY_LABELS[category]})`}
                className={cn(
                  'focus-ring group relative aspect-square overflow-hidden rounded-lg border-2 border-transparent bg-surface-elevated transition-[transform,border-color] duration-150 hover:scale-105',
                  'data-[state=checked]:border-fg',
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- static SVGs from the media server */}
                <img
                  src={api.absolute(avatar.url)}
                  alt=""
                  className="size-full object-cover"
                  loading="lazy"
                />
                <RadixRadioGroup.Indicator className="absolute right-1 bottom-1 flex size-5 items-center justify-center rounded-full bg-fg text-bg">
                  <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />
                </RadixRadioGroup.Indicator>
              </RadixRadioGroup.Item>
            ))}
          </div>
        </div>
      ))}
    </RadixRadioGroup.Root>
  );
}
