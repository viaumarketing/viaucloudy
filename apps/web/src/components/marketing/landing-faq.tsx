'use client';

import { usePlans, useSystemInfo } from '@viaucloudy/app-core';
import Link from 'next/link';
import { routes } from '@/lib/routes';
import { FaqList, type FaqItem } from './faq';
import { startingPriceLabel } from './plans-teaser';

/** Frequently asked questions on the landing page (prices and the TV address come from the server). */
export function LandingFaq({ brandName }: { brandName: string }) {
  const plans = usePlans();
  const system = useSystemInfo();
  const from = startingPriceLabel(plans.data);
  const maxScreens = Math.max(0, ...(plans.data ?? []).map((p) => p.maxStreams));
  const activation = system.data?.activationUrl ?? null;

  const items: FaqItem[] = [
    {
      id: 'what-is',
      question: `What is ${brandName}?`,
      answer: (
        <>
          <p>
            {brandName} is a streaming service for movies and TV shows. One membership gets you the whole
            library on your TV, computer, phone and tablet, with a profile for everyone at home.
          </p>
          <p>New titles and episodes arrive in the library as soon as they are added.</p>
        </>
      ),
    },
    {
      id: 'cost',
      question: `How much does ${brandName} cost?`,
      answer: (
        <p>
          {from ? <>Plans start at {from}. </> : null}
          Every plan includes the full experience; they differ in picture quality, how many screens can
          watch at the same time and the number of profiles. <Link href={routes.plans}>Compare plans</Link>.
        </p>
      ),
    },
    {
      id: 'where',
      question: 'Where can I watch?',
      answer: (
        <>
          <p>
            In any up-to-date web browser on a computer, phone or tablet, and on smart TVs. Your progress
            follows you, so you can start on the TV and finish on your phone.
          </p>
          <p>
            To sign in on a TV, open the app there and enter the code it shows at{' '}
            {activation ? <strong>{activation.replace(/^https?:\/\//, '')}</strong> : 'the activation page'}.
          </p>
        </>
      ),
    },
    {
      id: 'household',
      question: 'Can the whole household use one membership?',
      answer: (
        <p>
          Yes. Create separate profiles with their own lists, recommendations and subtitle settings
          {maxScreens > 1 ? <>, and watch on up to {maxScreens} screens at the same time on the biggest plan</> : null}
          . Lock a profile with a PIN if you want it to stay yours.
        </p>
      ),
    },
    {
      id: 'kids',
      question: 'Is it suitable for kids?',
      answer: (
        <p>
          Kids profiles only show titles rated for their age and keep account settings out of reach. You
          choose the maturity level of every profile.
        </p>
      ),
    },
    {
      id: 'cancel',
      question: 'Can I change or cancel my plan?',
      answer: (
        <p>
          Whenever you like, from your account page. If you cancel a paid plan you keep watching until the
          end of the period you already paid for.
        </p>
      ),
    },
  ];

  return <FaqList items={items} />;
}
