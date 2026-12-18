import { SetupRedirect } from '@/components/layout/setup-redirect';
import { LandingFaq } from '@/components/marketing/landing-faq';
import { FinalCta, Hero, Section, ValueProps, WatchEverywhere } from '@/components/marketing/landing-sections';
import { getServerBrandName } from '@/lib/brand-server';

/** The server's front door: what it is, where it plays, and how to sign in or join with an invite link. */
export default async function LandingPage() {
  const brandName = await getServerBrandName();
  return (
    <>
      <SetupRedirect />
      <Hero brandName={brandName} />
      <ValueProps />
      <WatchEverywhere brandName={brandName} />
      <Section id="faq" eyebrow="Questions" title="Frequently asked questions" className="border-t border-border">
        <div className="mx-auto max-w-3xl">
          <LandingFaq brandName={brandName} />
        </div>
      </Section>
      <FinalCta brandName={brandName} />
    </>
  );
}
