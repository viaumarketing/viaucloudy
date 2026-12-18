import type { Metadata } from 'next';
import { InvitesView } from '@/components/admin/invites/invites-view';

export const metadata: Metadata = { title: 'Invites' };

export default function Page() {
  return <InvitesView />;
}
