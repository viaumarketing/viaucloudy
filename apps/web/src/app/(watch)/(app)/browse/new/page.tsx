import type { Metadata } from 'next';
import { NewAndPopularView } from '@/components/catalog/new-popular-view';

export const metadata: Metadata = { title: 'New & Popular' };

export default function Page() {
  return <NewAndPopularView />;
}
