import type { ReactNode } from 'react';
import { Guard } from '@/components/guards/guard';
import { WatchHeader } from '@/components/layout/watch-header';

/** Browse / title / search pages: plan (or staff) + selected profile, with the streaming header. */
export default function WatchLayout({ children }: { children: ReactNode }) {
  return (
    <Guard require="watch">
      <WatchHeader />
      <main id="main" className="min-h-dvh pb-16">
        {children}
      </main>
    </Guard>
  );
}
