import type { ReactNode } from 'react';
import { AccountShell } from '@/components/account/account-shell';
import { Guard } from '@/components/guards/guard';

/** Account pages need a signed-in session (no access or profile required). */
export default function AccountLayout({ children }: { children: ReactNode }) {
  return (
    <Guard require="account" embedded>
      <AccountShell>{children}</AccountShell>
    </Guard>
  );
}
