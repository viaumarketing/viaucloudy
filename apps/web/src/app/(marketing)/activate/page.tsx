import type { Metadata } from 'next';
import { ActivateFlow, ActivateHeading } from '@/components/account/activate-flow';
import { codeFromParam } from '@/components/account/activate-code';
import { Guard } from '@/components/guards/guard';
import { firstParam, type PageSearchParams } from '@/lib/routes';

export const metadata: Metadata = {
  title: 'Sign in on your TV',
  description: 'Enter the code shown on your TV to sign it in to your account.',
};

export default async function ActivatePage({ searchParams }: PageSearchParams) {
  const params = await searchParams;
  const code = codeFromParam(firstParam(params.code));
  return (
    <div className="mx-auto w-full max-w-lg px-4 py-12 sm:py-20">
      <ActivateHeading />
      {/* The page's h1 is above: the guard's notices (offline, …) are sections of it. */}
      <Guard require="account" embedded headingLevel={2}>
        {/* Remount when the link's code changes (another QR code scanned in the same tab). */}
        <ActivateFlow key={code ?? 'manual'} initialCode={code} />
      </Guard>
    </div>
  );
}
