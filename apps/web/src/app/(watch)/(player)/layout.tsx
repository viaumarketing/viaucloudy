import type { ReactNode } from 'react';
import { Guard } from '@/components/guards/guard';

/** Full-screen player: same requirements as the rest of the streaming app, no chrome. */
export default function PlayerLayout({ children }: { children: ReactNode }) {
  return (
    <Guard require="watch">
      <main id="main" className="min-h-dvh bg-black">
        {children}
      </main>
    </Guard>
  );
}
