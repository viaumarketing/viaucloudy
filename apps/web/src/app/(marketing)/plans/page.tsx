import type { Metadata } from 'next';
import { NoticeBanner } from '@/components/auth/notice-banner';
import { PlaceholderPage } from '@/components/layout/placeholder-page';
import { firstParam, isNotice, type PageSearchParams } from '@/lib/routes';

export const metadata: Metadata = {
  title: 'Plans & pricing',
  description: 'Compare ViauCloudy plans: screens, profiles, video quality and downloads.',
};

export default async function PlansPage({ searchParams }: PageSearchParams) {
  const params = await searchParams;
  const notice = firstParam(params.notice);
  return (
    <>
      {isNotice(notice) && (
        <div className="mx-auto w-full max-w-3xl px-4 pt-10 sm:px-6">
          <NoticeBanner notice={notice} />
        </div>
      )}
      <PlaceholderPage
        title="Plans & pricing"
        description="Plan cards with price, screens, profiles, maximum quality and downloads; “Choose plan” starts Stripe Checkout (free plans activate at once) and continues to ?next= afterwards."
        apis={[
          'GET /plans → usePlans()',
          'POST /billing/checkout → useCheckout()',
          'GET /system/info → billing.enabled',
        ]}
        className={isNotice(notice) ? 'pt-10 sm:pt-12' : undefined}
      />
    </>
  );
}
