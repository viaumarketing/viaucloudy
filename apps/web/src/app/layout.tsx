import '@fontsource-variable/inter';
import '@fontsource-variable/plus-jakarta-sans';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { brand, colors } from '@viaucloudy/design-tokens';
import { getServerBrandName } from '@/lib/brand-server';
import { Providers } from './providers';

const description = `${brand.tagline} Pick a plan, then watch on the web, your phone, tablet and TV.`;

/** Absolute base for Open Graph URLs: the deployment's public URL (same variable as the media server). */
function siteUrl(): URL {
  const raw = process.env.PUBLIC_URL ?? process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';
  try {
    return new URL(raw);
  } catch {
    return new URL('http://localhost:3000');
  }
}

/** The server's name (admin setting `server.name`) at runtime, so a published image can carry the owner's brand. */
export async function generateMetadata(): Promise<Metadata> {
  const siteName = await getServerBrandName();
  return {
    metadataBase: siteUrl(),
    title: {
      default: `${siteName} — Movies & TV, streamed from your own cloud`,
      template: `%s · ${siteName}`,
    },
    description,
    applicationName: siteName,
    openGraph: {
      type: 'website',
      siteName,
      title: `${siteName} — Movies & TV, streamed from your own cloud`,
      description,
    },
    twitter: { card: 'summary_large_image' },
    appleWebApp: { capable: true, title: siteName, statusBarStyle: 'black-translucent' },
    formatDetection: { telephone: false },
  };
}

export const viewport: Viewport = {
  themeColor: colors.background,
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="bg-bg" suppressHydrationWarning>
      <body className="min-h-dvh bg-bg text-fg antialiased">
        <a
          href="#main"
          className="focus-ring fixed top-3 left-3 z-[100] -translate-y-20 rounded-md bg-primary-fill px-4 py-2 text-sm font-semibold text-white transition-transform focus-visible:translate-y-0"
        >
          Skip to content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
