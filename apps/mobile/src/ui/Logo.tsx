import { Image } from 'expo-image';
import { brand, brandImages } from '../lib/brand';

/** The brand logo (white-label: from brands/$APP_BRAND). `mark` = the square symbol only. */
export function Logo({ height = 28, variant = 'full' }: { height?: number; variant?: 'full' | 'mark' }) {
  const source = variant === 'mark' ? brandImages.mark : brandImages.logo;
  const width = variant === 'mark' ? height : height * brandImages.logoAspectRatio;
  return (
    <Image
      source={source}
      style={{ width, height }}
      contentFit="contain"
      accessibilityLabel={brand.name}
      accessible
      accessibilityRole="image"
    />
  );
}
