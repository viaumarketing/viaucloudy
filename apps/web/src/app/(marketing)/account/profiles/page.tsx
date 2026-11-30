import type { Metadata } from 'next';
import { ProfilesOverview } from '@/components/account/profiles-overview';

export const metadata: Metadata = { title: 'Profiles', robots: { index: false } };

export default function AccountProfilesPage() {
  return <ProfilesOverview />;
}
