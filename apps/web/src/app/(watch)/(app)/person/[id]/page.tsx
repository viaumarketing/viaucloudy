import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Person' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <PlaceholderPage
      title={'Person'}
      description={'A cast or crew member with every visible title they appear in.'}
      apis={['GET /people/{id} → usePerson()']}
      className="pt-28 sm:pt-32"
    >
      <p className="text-sm text-subtle">
        id: <code className="font-mono text-muted">{id}</code>
      </p>
    </PlaceholderPage>
  );
}
