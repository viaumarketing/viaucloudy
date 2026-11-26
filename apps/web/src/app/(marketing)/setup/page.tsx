import type { Metadata } from 'next';
import { SetupWizard } from '@/components/auth/setup-wizard';

export const metadata: Metadata = { title: 'Set up your server', robots: { index: false } };

export default function SetupPage() {
  return <SetupWizard />;
}
