import type { Metadata } from 'next';
import { LoginForm } from '@/components/auth/login-form';
import { firstParam, isNotice, safeNext, type PageSearchParams } from '@/lib/routes';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: PageSearchParams) {
  const params = await searchParams;
  const notice = firstParam(params.notice);
  return <LoginForm next={safeNext(firstParam(params.next))} notice={isNotice(notice) ? notice : null} />;
}
