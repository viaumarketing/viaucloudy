import type { Platform } from '@viaucloudy/contracts';
import { Globe, Smartphone, Tablet, Tv, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

const ICONS: Record<Platform, LucideIcon> = {
  web: Globe,
  ios: Smartphone,
  android: Smartphone,
  ipados: Tablet,
  android_tablet: Tablet,
  android_tv: Tv,
  fire_tv: Tv,
  apple_tv: Tv,
  tizen: Tv,
  webos: Tv,
};

export const platformIcon = (platform: Platform | (string & {})): LucideIcon =>
  ICONS[platform as Platform] ?? Globe;

export const isTvPlatform = (platform: Platform | (string & {})): boolean => platformIcon(platform) === Tv;

/** Device-type icon in a soft tile (Manage devices, TV activation). */
export function PlatformIcon({
  platform,
  size = 'md',
  className,
}: {
  platform: Platform | (string & {});
  size?: 'md' | 'lg';
  className?: string;
}) {
  const Icon = platformIcon(platform);
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center rounded-xl bg-white/6 text-muted ring-1 ring-border',
        size === 'lg' ? 'size-16 [&_svg]:size-8' : 'size-11 [&_svg]:size-5',
        className,
      )}
    >
      <Icon />
    </span>
  );
}
