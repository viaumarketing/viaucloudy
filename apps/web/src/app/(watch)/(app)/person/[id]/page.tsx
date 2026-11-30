import type { Metadata } from 'next';
import { PersonView } from '@/components/catalog/person-view';

export const metadata: Metadata = { title: 'Cast & crew' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PersonView key={id} id={id} />;
}
