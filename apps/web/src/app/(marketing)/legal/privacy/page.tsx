import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Privacy' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Privacy notice'}
      description={
        'What this server stores (account, profiles, viewing activity, devices), why, and how to get it deleted.'
      }
    />
  );
}
