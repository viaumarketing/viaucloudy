import type { MetadataRoute } from 'next';
import { brand, colors } from '@viaucloudy/design-tokens';

export default function manifest(): MetadataRoute.Manifest {
  const name = process.env.NEXT_PUBLIC_BRAND_NAME ?? brand.name;
  return {
    name,
    short_name: name,
    description: brand.tagline,
    start_url: '/profiles',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: colors.background,
    theme_color: colors.background,
    categories: ['entertainment'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
