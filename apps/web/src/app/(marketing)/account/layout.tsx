import type { ReactNode } from 'react';
import { Guard } from '@/components/guards/guard';

/** Account pages need a signed-in session (no plan or profile required). */
export default function AccountLayout({ children }: { children: ReactNode }) {
  return (
    <Guard require="account" embedded>
      {children}
    </Guard>
  );
}
