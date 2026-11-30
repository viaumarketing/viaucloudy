import type { Metadata } from 'next';
import { KidsHomeView } from '@/components/catalog/kids-home-view';

export const metadata: Metadata = { title: 'Kids' };

export default function Page() {
  return <KidsHomeView />;
}
