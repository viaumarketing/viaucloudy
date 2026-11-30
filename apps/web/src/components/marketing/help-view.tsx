'use client';

import { formatPrice, formatQuality, usePlans, useSystemInfo } from '@viaucloudy/app-core';
import { Baby, CreditCard, Gauge, LifeBuoy, MonitorSmartphone, Tv, Users } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { ContactOperator, useOperatorContact } from '@/components/billing/plan-notices';
import { useBrandName } from '@/lib/brand';
import { routes } from '@/lib/routes';
import { FaqList, type FaqItem } from './faq';

interface Topic {
  id: string;
  title: string;
  icon: ReactNode;
  items: FaqItem[];
}

/** Help centre: answers grouped by topic, each topic and question linkable (`/help#tv-sign-in`). */
export function HelpView() {
  const brandName = useBrandName();
  const system = useSystemInfo();
  const plans = usePlans();
  const { email } = useOperatorContact();
  const [hash, setHash] = useState<string | null>(null);

  // Open the question a link points at (`/help#change-plan`).
  useEffect(() => {
    const read = () => setHash(window.location.hash.replace(/^#/, '') || null);
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  const activation = system.data?.activationUrl?.replace(/^https?:\/\//, '') ?? null;
  const billingEnabled = system.data?.billing.enabled ?? false;
  const planQualities = plans.data ?? [];

  const topics: Topic[] = [
    {
      id: 'devices',
      title: 'Devices',
      icon: <MonitorSmartphone aria-hidden="true" />,
      items: [
        {
          id: 'supported-devices',
          question: `Where can I watch ${brandName}?`,
          answer: (
            <>
              <p>
                In an up-to-date browser (Chrome, Edge, Firefox or Safari) on a computer, phone or tablet, and on
                smart TVs and streaming boxes that have the {brandName} app.
              </p>
              <p>Your progress, list and profiles are the same everywhere you sign in.</p>
            </>
          ),
        },
        {
          id: 'screens-at-once',
          question: 'How many screens can watch at the same time?',
          answer: (
            <p>
              It depends on your plan — see <Link href={routes.plans}>plans</Link>. If you hit the limit, the
              player tells you which profiles are watching; stop one of them, or upgrade for more screens.
            </p>
          ),
        },
        {
          id: 'sign-out-device',
          question: 'How do I sign out a device I no longer use?',
          answer: (
            <p>
              Go to <Link href={routes.accountDevices}>Account › Devices</Link> and choose Sign out next to it —
              or sign out of all other devices at once. Changing your password also signs out every other
              device.
            </p>
          ),
        },
      ],
    },
    {
      id: 'tv-sign-in',
      title: 'Signing in on a TV',
      icon: <Tv aria-hidden="true" />,
      items: [
        {
          id: 'tv-code',
          question: 'How do I sign in on my TV?',
          answer: (
            <ol className="grid list-decimal gap-1.5 pl-5">
              <li>Open the {brandName} app on your TV and choose “Sign in with a code”.</li>
              <li>
                On your phone or computer, go to{' '}
                <Link href={routes.activate}>{activation ?? 'the activation page'}</Link> and sign in.
              </li>
              <li>Enter the code shown on the TV, check the device name and choose Approve.</li>
            </ol>
          ),
        },
        {
          id: 'tv-code-expired',
          question: 'The code doesn’t work',
          answer: (
            <p>
              Codes expire after 15 minutes and work once. Get a new code on the TV and enter it straight
              away. Letters and numbers are enough — dashes and spaces are optional.
            </p>
          ),
        },
        {
          id: 'tv-kids',
          question: 'Why can’t I approve a TV from a kids profile?',
          answer: (
            <p>
              Signing in a TV adds a device to the whole account, so it needs a grown-up’s profile.{' '}
              <Link href={routes.profiles}>Switch profile</Link> and try again.
            </p>
          ),
        },
      ],
    },
    {
      id: 'profiles',
      title: 'Profiles',
      icon: <Users aria-hidden="true" />,
      items: [
        {
          id: 'add-profile',
          question: 'How do I add or change a profile?',
          answer: (
            <p>
              Choose <Link href={routes.manageProfiles}>Manage profiles</Link> on the “Who’s watching?”
              screen, or go to <Link href={routes.accountProfiles}>Account › Profiles</Link>. Each profile has
              its own name, picture, language, subtitles and autoplay settings.
            </p>
          ),
        },
        {
          id: 'profile-pin',
          question: 'Can I lock my profile?',
          answer: (
            <p>
              Yes — edit the profile and set a 4-digit PIN (your account password confirms it). The PIN is asked
              every time someone opens that profile.
            </p>
          ),
        },
        {
          id: 'profile-limit',
          question: 'Why can’t I add another profile?',
          answer: (
            <p>
              Each plan includes a number of profiles. Delete one you no longer use or choose a plan with more
              profiles.
            </p>
          ),
        },
      ],
    },
    {
      id: 'kids',
      title: 'Kids',
      icon: <Baby aria-hidden="true" />,
      items: [
        {
          id: 'kids-profile',
          question: 'What is a kids profile?',
          answer: (
            <p>
              A profile with a simpler home screen that only shows titles rated for the age you choose (up to
              “older kids”). Kids profiles can’t change plans, approve TVs or change other profiles.
            </p>
          ),
        },
        {
          id: 'maturity',
          question: 'How do maturity ratings work?',
          answer: (
            <p>
              Every profile has a maturity level. Titles rated above it don’t appear in rows, search or
              recommendations on that profile, and can’t be played there.
            </p>
          ),
        },
      ],
    },
    {
      id: 'quality',
      title: 'Video quality & playback',
      icon: <Gauge aria-hidden="true" />,
      items: [
        {
          id: 'quality-by-plan',
          question: 'What picture quality do I get?',
          answer: (
            <>
              <p>The best quality depends on your plan{planQualities.length ? ':' : '.'}</p>
              {planQualities.length > 0 && (
                <ul className="grid list-disc gap-1 pl-5">
                  {planQualities.map((plan) => (
                    <li key={plan.id}>
                      <strong>{plan.name}</strong> ({formatPrice(plan)}): up to {formatQuality(plan.maxQuality, 'long')}
                    </li>
                  ))}
                </ul>
              )}
              <p>
                You also need a screen and connection that can show it: about 5 Mbps for HD, 15 Mbps for 4K.
              </p>
            </>
          ),
        },
        {
          id: 'buffering',
          question: 'The video stops or buffers',
          answer: (
            <p>
              Check your connection, close other apps or downloads, and try again. Older devices may need the
              video converted for them, which can take a few seconds to start.
            </p>
          ),
        },
        {
          id: 'subtitles',
          question: 'How do I change audio or subtitles?',
          answer: (
            <p>
              While watching, open the audio &amp; subtitles menu in the player. Set your preferred languages
              for a profile in its settings so they are picked automatically.
            </p>
          ),
        },
      ],
    },
    {
      id: 'billing',
      title: 'Plans & billing',
      icon: <CreditCard aria-hidden="true" />,
      items: [
        {
          id: 'pay',
          question: 'How do I pay?',
          answer: billingEnabled ? (
            <p>
              Choose a plan on the <Link href={routes.plans}>plans page</Link> and pay by card through our
              secure payment partner. Your card details never touch {brandName}.
            </p>
          ) : (
            <p>
              Online payment isn’t available yet. To get a plan, <ContactOperator subject={`${brandName} plan`} />{' '}
              and they can add it to your account.
            </p>
          ),
        },
        {
          id: 'change-plan',
          question: 'How do I change my plan?',
          answer: (
            <p>
              Go to <Link href={routes.account}>Account</Link> and choose Change plan. You’ll see exactly what
              changes before you confirm. Upgrades apply right away; the price difference is settled on your
              next bill.
            </p>
          ),
        },
        {
          id: 'cancel',
          question: 'How do I cancel?',
          answer: (
            <p>
              Go to <Link href={routes.account}>Account</Link> and choose Cancel plan. A paid plan keeps
              working until the end of the period you paid for, and you can resume it until then.
            </p>
          ),
        },
        {
          id: 'invoices',
          question: 'Where are my receipts?',
          answer: (
            <p>
              Under <Link href={routes.accountBilling}>Account › Plan &amp; billing</Link>. Manage billing opens
              the payment page where you can update your card and download invoices.
            </p>
          ),
        },
      ],
    },
  ];

  const openFor = (topic: Topic) => (hash && topic.items.some((i) => i.id === hash) ? hash : null);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
      <header className="mx-auto max-w-2xl text-center">
        <span className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-primary/12 text-primary ring-1 ring-primary/25 [&_svg]:size-7">
          <LifeBuoy aria-hidden="true" />
        </span>
        <h1 className="font-display text-4xl font-extrabold tracking-tight text-fg sm:text-5xl">Help centre</h1>
        <p className="mt-4 text-lg text-muted">Answers about devices, profiles, TV sign-in, picture quality and billing.</p>
      </header>

      <div className="mt-12 grid gap-10 lg:grid-cols-[14rem_1fr]">
        <nav aria-label="Help topics" className="lg:sticky lg:top-24 lg:self-start">
          <ul className="flex flex-wrap gap-2 lg:flex-col lg:gap-1">
            {topics.map((topic) => (
              <li key={topic.id}>
                <a
                  href={`#${topic.id}`}
                  className="focus-ring flex items-center gap-2 rounded-lg border border-border bg-surface/60 px-3 py-2 text-sm font-medium text-muted transition-colors hover:bg-white/5 hover:text-fg lg:border-transparent lg:bg-transparent [&_svg]:size-4"
                >
                  {topic.icon}
                  {topic.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="grid gap-12">
          {topics.map((topic) => (
            <section key={topic.id} id={topic.id} aria-labelledby={`${topic.id}-title`} className="scroll-mt-24">
              <h2
                id={`${topic.id}-title`}
                className="mb-4 flex items-center gap-2 font-display text-2xl font-bold tracking-tight text-fg [&_svg]:size-5 [&_svg]:text-primary"
              >
                {topic.icon}
                {topic.title}
              </h2>
              <FaqList key={openFor(topic) ?? 'closed'} items={topic.items} type="multiple" defaultOpen={openFor(topic)} />
            </section>
          ))}
          <section aria-labelledby="contact-title" className="rounded-2xl border border-border bg-surface/80 p-6 sm:p-8">
            <h2 id="contact-title" className="font-display text-xl font-bold text-fg">
              Still need help?
            </h2>
            <p className="mt-2 text-base text-muted [&_a]:font-medium [&_a]:text-fg [&_a]:underline [&_a]:underline-offset-2">
              {email ? (
                <>
                  Write to <a href={`mailto:${email}?subject=${encodeURIComponent(`${brandName} help`)}`}>{email}</a> —
                  the people who run {brandName} can look into your account and fix most things.
                </>
              ) : (
                <>Ask the people who run {brandName} — they can look into your account and fix most things.</>
              )}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
