'use client';

import { brand } from '@viaucloudy/design-tokens';
import { Logo } from '@/components/brand/logo';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';

/**
 * The service's name as a logo: the ViauCloudy logo while the server uses the ViauCloudy name, otherwise the
 * cloud mark next to the operator's own name (a NAS owner's brand must not sit inside the ViauCloudy wordmark).
 */
export function BrandLockup({
  size = 'md',
  decorative = false,
  className,
}: {
  size?: 'sm' | 'md';
  /** A surrounding link already carries the name (e.g. "Home"). */
  decorative?: boolean;
  className?: string;
}) {
  const name = useBrandName();
  const height = size === 'sm' ? 'h-7' : 'h-8';
  if (name === brand.name) return <Logo className={cn(height, className)} decorative={decorative} title={name} />;
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <Logo variant="mark" className={size === 'sm' ? 'h-7' : 'h-8'} decorative />
      <span
        className={cn(
          'max-w-[14rem] truncate font-display font-extrabold tracking-tight text-fg',
          size === 'sm' ? 'text-lg' : 'text-xl',
        )}
        aria-hidden={decorative || undefined}
      >
        {name}
      </span>
    </span>
  );
}
