import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { brand } from '@viaucloudy/design-tokens';
import { Guard } from '@/components/guards/guard';
import { AdminShell } from '@/components/layout/admin-shell';

const siteName = process.env.NEXT_PUBLIC_BRAND_NAME ?? brand.name;

export const metadata: Metadata = {
  title: { default: 'Admin', template: `%s · Admin · ${siteName}` },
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
