import type { Metadata } from 'next';
import { UserDetailView } from '@/components/admin/users/user-detail-view';

export const metadata: Metadata = { title: 'Member' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <UserDetailView userId={id} />;
}
