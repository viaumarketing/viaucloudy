import type { Metadata } from 'next';
import { SignupForm } from '@/components/auth/signup-form';
import { firstParam, safeNext, type PageSearchParams } from '@/lib/routes';

export const metadata: Metadata = {
  title: 'Create your account',
  description: 'Create a ViauCloudy account, pick a plan and start watching on every screen.',
};

export default async function SignupPage({ searchParams }: PageSearchParams) {
  const params = await searchParams;
  return <SignupForm next={safeNext(firstParam(params.next))} />;
}
