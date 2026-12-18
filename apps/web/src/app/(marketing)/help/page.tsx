import type { Metadata } from 'next';
import { HelpView } from '@/components/marketing/help-view';

export const metadata: Metadata = {
  title: 'Help centre',
  description: 'Answers about devices, profiles, kids profiles, picture quality, TV sign-in and access.',
};

export default function HelpPage() {
  return <HelpView />;
}
