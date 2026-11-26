import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Guard } from '@/components/guards/guard';
import { AdminShell } from '@/components/layout/admin-shell';

export const metadata: Metadata = {
  title: { default: 'Admin', template: '%s · Admin · ViauCloudy' },
  robots: { index: false, follow: false },
};

/** Admin dashboard: owner / admin accounts only (not from a kids profile). */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <Guard require="staff">
      <AdminShell>{children}</AdminShell>
    </Guard>
  );
}
