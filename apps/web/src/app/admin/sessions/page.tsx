import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Now playing' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Now playing'}
      description={
        'Live streams: who is watching what, on which device, direct play or transcode, with a stop button.'
      }
      apis={[
        'GET /admin/sessions → useAdminSessions() (polls)',
        'DELETE /admin/sessions/{id} → useAdminStopSession()',
      ]}
      className="max-w-4xl px-4 py-10 sm:px-8 sm:py-12"
    />
  );
}
