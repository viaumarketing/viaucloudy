import type { Metadata } from 'next';
import { isInviteCode } from '@/components/access/invite-code';
import { SignupForm } from '@/components/auth/signup-form';
import { getServerBrandName } from '@/lib/brand-server';
import { firstParam, safeNext, type PageSearchParams } from '@/lib/routes';

export async function generateMetadata(): Promise<Metadata> {
  const brandName = await getServerBrandName();
  return {
    title: 'Create your account',
    description: `Create your ${brandName} account and watch on every screen.`,
  };
}

/**
 * `/signup?invite=<code>` comes from an invite link (lets the person in while sign-ups are closed);
 * `/signup?email=` pre-fills the address typed on the home page.
 */
export default async function SignupPage({ searchParams }: PageSearchParams) {
  const params = await searchParams;
  const invite = firstParam(params.invite);
  const email = firstParam(params.email)?.slice(0, 254) ?? null;
  return (
    <SignupForm
      next={safeNext(firstParam(params.next))}
      initialEmail={email}
      inviteCode={isInviteCode(invite) ? invite : null}
    />
  );
}
