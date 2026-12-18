import type { Metadata } from 'next';
import { PlansView } from '@/components/admin/plans/plans-view';

export const metadata: Metadata = { title: 'Access levels' };

export default function Page() {
  return <PlansView />;
}
