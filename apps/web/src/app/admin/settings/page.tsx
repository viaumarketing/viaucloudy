import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SettingsView } from '@/components/admin/settings/settings-view';

export const metadata: Metadata = { title: 'Settings' };

export default function Page() {
  // `?section=` (links from the dashboard and the guides) is read with useSearchParams.
  return (
    <Suspense>
      <SettingsView />
    </Suspense>
  );
}
