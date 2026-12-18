import type { ReactNode } from 'react';
import { MarketingFooter } from '@/components/layout/marketing-footer';
import { MarketingHeader } from '@/components/layout/marketing-header';

/** Public pages: home, sign-in / sign-up, invite links, account pages, legal and help. */
export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="bg-night-sky flex min-h-dvh flex-col">
      <MarketingHeader />
      <main id="main" className="flex flex-1 flex-col">
        {children}
      </main>
      <MarketingFooter />
    </div>
  );
}
