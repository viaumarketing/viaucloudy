import type { Metadata } from 'next';
import { AboutView } from '@/components/marketing/about-view';
import { getServerBrandName } from '@/lib/brand-server';

export async function generateMetadata(): Promise<Metadata> {
  const brandName = await getServerBrandName();
  return { title: 'About', description: `About ${brandName}: who runs it, the service version and credits.` };
}

export default function AboutPage() {
  return <AboutView />;
}
