import type { Metadata } from 'next';
import { LibraryDetailView } from '@/components/admin/libraries/library-detail-view';

export const metadata: Metadata = { title: 'Library' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LibraryDetailView libraryId={id} />;
}
