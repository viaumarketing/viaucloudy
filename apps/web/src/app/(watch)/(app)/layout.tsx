import type { ReactNode } from 'react';
import { Guard } from '@/components/guards/guard';
import { WatchBottomNav, WatchHeader } from '@/components/layout/watch-header';

/**
 * Browse / title / search pages: access (or staff) + selected profile, with the streaming header. `modal` is the
 * title details opened over the current page (intercepted /title/{id}).
 */
export default function WatchLayout({ children, modal }: { children: ReactNode; modal?: ReactNode }) {
  return (
    <Guard require="watch">
      <WatchHeader />
      {/* Bottom padding clears the phone / tablet tab bar. */}
      <main id="main" className="min-h-dvh pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-16">
        {children}
      </main>
      <WatchBottomNav />
      {modal}
    </Guard>
  );
}
