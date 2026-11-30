import type { Metadata } from 'next';
import { MyListView } from '@/components/catalog/my-list-view';

export const metadata: Metadata = { title: 'My List' };

export default function Page() {
  return <MyListView />;
}
