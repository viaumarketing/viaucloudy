import type { Metadata } from 'next';
import { ResetPasswordForm } from '@/components/auth/reset-password-form';
import { firstParam, type PageSearchParams } from '@/lib/routes';

export const metadata: Metadata = { title: 'Choose a new password', robots: { index: false } };

export default async function ResetPasswordPage({ searchParams }: PageSearchParams) {
  const params = await searchParams;
  return <ResetPasswordForm token={firstParam(params.token)?.trim() || null} />;
}
