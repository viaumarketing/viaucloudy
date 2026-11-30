import type { Metadata } from 'next';
import { TitleDetailView } from '@/components/admin/titles/title-detail-view';

export const metadata: Metadata = { title: 'Title' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TitleDetailView titleId={id} />;
}
