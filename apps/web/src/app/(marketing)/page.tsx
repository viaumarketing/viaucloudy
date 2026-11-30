import { SetupRedirect } from '@/components/layout/setup-redirect';
import { LandingFaq } from '@/components/marketing/landing-faq';
import { FinalCta, Hero, Section, ValueProps, WatchEverywhere } from '@/components/marketing/landing-sections';
import { PlansTeaser } from '@/components/marketing/plans-teaser';
import { getServerBrandName } from '@/lib/brand-server';

/** The storefront's front door: what the service is, where it plays, what it costs, and how to start. */
export default async function LandingPage() {
  const brandName = await getServerBrandName();
  return (
    <>
      <SetupRedirect />
      <Hero brandName={brandName} />
      <ValueProps />
      <WatchEverywhere brandName={brandName} />
      <Section
        id="plans"
        eyebrow="Plans"
        title="A plan for every household"
        description="Every plan includes the whole library. Choose how many screens, how many profiles and how sharp the picture should be."
        className="border-t border-border bg-bg/40"
      >
        <PlansTeaser />
      </Section>
      <Section id="faq" eyebrow="Questions" title="Frequently asked questions" className="border-t border-border">
        <div className="mx-auto max-w-3xl">
          <LandingFaq brandName={brandName} />
        </div>
      </Section>
      <FinalCta brandName={brandName} />
    </>
  );
}
