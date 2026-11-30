import { Image } from 'expo-image';
import { brand, brandImages } from '../lib/brand';
import { u } from './theme';

/** The brand's horizontal logo, `width` design px wide. */
export function Logo({ width = 320 }: { width?: number }) {
  return (
    <Image
      source={brandImages.logo}
      style={{ width: u(width), height: u(width / brandImages.logoAspectRatio) }}
      contentFit="contain"
      accessibilityLabel={brand.name}
    />
  );
}

/** The square brand mark. */
export function Mark({ size = 64 }: { size?: number }) {
  return <Image source={brandImages.mark} style={{ width: u(size), height: u(size) }} contentFit="contain" />;
}
