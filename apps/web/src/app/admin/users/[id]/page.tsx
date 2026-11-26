import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'User' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <PlaceholderPage
      title={'Member'}
      description={
        'One member: role, disable / delete, subscription history and grants, profiles, devices, recent activity and live streams.'
      }
      apis={[
        'GET /admin/users/{id} → useAdminUser()',
        'PATCH /admin/users/{id} → useAdminUpdateUser()',
        'POST | DELETE /admin/users/{id}/subscription',
      ]}
      className="max-w-4xl px-4 py-10 sm:px-8 sm:py-12"
    >
      <p className="text-sm text-subtle">
        id: <code className="font-mono text-muted">{id}</code>
      </p>
    </PlaceholderPage>
  );
}
