import type { Metadata } from 'next';
import { DashboardView } from '@/components/admin/dashboard/dashboard-view';
import { getServerBrandName } from '@/lib/brand-server';

// The admin layout's title template applies to child routes only: give the dashboard the same form.
export async function generateMetadata(): Promise<Metadata> {
  const siteName = await getServerBrandName();
  return { title: { absolute: `Dashboard · Admin · ${siteName}` } };
}

export default function Page() {
  return <DashboardView />;
}
