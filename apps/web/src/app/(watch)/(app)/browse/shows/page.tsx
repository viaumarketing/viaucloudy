import type { Metadata } from 'next';
import { HomeView } from '@/components/catalog/home-view';

export const metadata: Metadata = { title: 'Shows' };

export default function Page() {
  return <HomeView type="shows" />;
}
