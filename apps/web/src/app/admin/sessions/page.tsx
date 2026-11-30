import type { Metadata } from 'next';
import { SessionsView } from '@/components/admin/sessions/sessions-view';

export const metadata: Metadata = { title: 'Now playing' };

export default function Page() {
  return <SessionsView />;
}
