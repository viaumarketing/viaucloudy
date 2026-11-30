'use client';

import { Avatar as RadixAvatar } from 'radix-ui';
import { useApi } from '@viaucloudy/app-core';
import { cn } from '@/lib/cn';

const SIZES = {
  xs: 'size-6 rounded-[5px] text-[0.625rem]',
  sm: 'size-8 rounded-md text-xs',
  md: 'size-10 rounded-md text-sm',
  lg: 'size-16 rounded-lg text-xl',
  xl: 'size-24 rounded-xl text-3xl',
  '2xl': 'size-32 rounded-xl text-4xl sm:size-36',
} as const;

export type AvatarSize = keyof typeof SIZES;

export interface AvatarProps {
  /** Image URL — absolute, or a server path such as a profile's `avatarUrl` (`/api/v1/profiles/avatars/…`). */
  src?: string | null;
  /** Used for the alt text and the initials fallback. */
  name: string;
  size?: AvatarSize;
  /** `decorative` hides the image from screen readers when the name is shown next to it. */
  decorative?: boolean;
  className?: string;
}

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || '?';

/** Square-ish profile avatar (built-in avatar SVGs from the API), initials on the brand fill gradient as fallback. */
export function Avatar({ src, name, size = 'md', decorative, className }: AvatarProps) {
  const api = useApi();
  const url = src ? api.absolute(src) : null;
  return (
    <RadixAvatar.Root
      className={cn(
        'relative inline-flex shrink-0 overflow-hidden bg-surface-elevated select-none',
        SIZES[size],
        className,
      )}
      aria-hidden={decorative || undefined}
    >
      {url && <RadixAvatar.Image src={url} alt={decorative ? '' : name} className="size-full object-cover" />}
      <RadixAvatar.Fallback
        delayMs={url ? 400 : 0}
        className="flex size-full items-center justify-center bg-brand-fill-gradient font-display font-bold text-on-primary"
      >
        {decorative ? null : <span className="sr-only">{name}</span>}
        <span aria-hidden="true">{initials(name)}</span>
      </RadixAvatar.Fallback>
    </RadixAvatar.Root>
  );
}
