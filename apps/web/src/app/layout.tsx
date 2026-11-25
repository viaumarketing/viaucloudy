import '@fontsource-variable/inter';
import '@fontsource-variable/plus-jakarta-sans';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { brand } from '@viaucloudy/design-tokens';
import { Providers } from './providers';

const siteName = process.env.NEXT_PUBLIC_BRAND_NAME ?? brand.name;

export const metadata: Metadata = {
  title: { default: `${siteName} — Movies & TV, streamed from your cloud`, template: `%s · ${siteName}` },
  description: brand.tagline,
  applicationName: siteName,
};

export const viewport: Viewport = {
  themeColor: '#07090F',
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="bg-bg">
      <body className="min-h-dvh bg-bg text-fg antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
