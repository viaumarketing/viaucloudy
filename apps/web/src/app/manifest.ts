import type { MetadataRoute } from 'next';
import { brand, colors } from '@viaucloudy/design-tokens';
import { getServerBrandName } from '@/lib/brand-server';

/** Re-generated with the server's name (admin setting `server.name`) every few minutes. */
export const revalidate = 300;

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const name = await getServerBrandName();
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
