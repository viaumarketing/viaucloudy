'use client';

import { useSystemInfo } from '@vyntrix/app-core';
import Link from 'next/link';
import { routes } from '@/lib/routes';
import { FaqList, type FaqItem } from './faq';

/** Frequently asked questions on the home page (whether sign-ups are open and the TV address come from the server). */
export function LandingFaq({ brandName }: { brandName: string }) {
  const system = useSystemInfo();
  const activation = system.data?.activationUrl ?? null;
  const signupOpen = !!system.data && (system.data.registrationOpen || system.data.setupRequired);

  const items: FaqItem[] = [
    {
      id: 'what-is',
      question: `What is ${brandName}?`,
      answer: (
        <>
          <p>
            {brandName} is a private media server: someone’s own collection of movies and TV shows, shared with
            family and friends. Watch on your TV, computer, phone and tablet, with a profile for everyone at home.
          </p>
          <p>New titles and episodes show up as soon as the server owner adds them.</p>
        </>
      ),
    },
    {
      id: 'join',
      question: `How do I join ${brandName}?`,
      answer: signupOpen ? (
        <p>
          <Link href={routes.signup}>Create an account</Link>. If the server owner sent you an invite link, open
          it instead: your account then gets access straight away.
        </p>
      ) : (
        <p>
          Ask the server owner for an invite link and open it to create your account. Already have an account?{' '}
          <Link href={routes.login}>Sign in</Link>.
        </p>
      ),
    },
    {
      id: 'cost',
      question: 'Does it cost anything?',
      answer: (
        <p>
          No. Nobody pays to watch here: the server owner decides who can watch, how many screens and which
          picture quality.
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
      question: 'Can the whole household use one account?',
      answer: (
        <p>
          Yes. Create separate profiles with their own lists, recommendations and subtitle settings, and lock a
          profile with a PIN if you want it to stay yours. How many screens can watch at the same time depends on
          the access the server owner gives your account.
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
  ];

  return <FaqList items={items} />;
}
