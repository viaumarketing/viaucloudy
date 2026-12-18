'use client';

import { formatQuality, useSession, useSystemInfo } from '@vyntrix/app-core';
import { Baby, Gauge, LifeBuoy, MonitorSmartphone, Ticket, Tv, Users } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { ContactOwner, useOwnerContact } from '@/components/access/owner-contact';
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
  const session = useSession();
  const { email } = useOwnerContact();
  const [hash, setHash] = useState<string | null>(null);

  // Open the question a link points at (`/help#get-access`).
  useEffect(() => {
    const read = () => setHash(window.location.hash.replace(/^#/, '') || null);
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  const activation = system.data?.activationUrl?.replace(/^https?:\/\//, '') ?? null;
  // What the signed-in account's access level allows (staff: everything, so no numbers).
  const mine = session.me && session.me.entitlements.active && !session.isStaff ? session.me.entitlements : null;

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
              It depends on the access level the server owner gave your account
              {mine ? <> — yours allows {mine.maxStreams} at a time</> : null}. If you hit the limit, the player
              tells you which profiles are watching; stop one of them, or ask the server owner for more screens.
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
              Your access level includes a number of profiles{mine ? <> ({mine.maxProfiles} for your account)</> : null}.
              Delete one you no longer use, or ask the server owner for more.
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
              “older kids”). Kids profiles can’t use invite links, approve TVs or change other profiles.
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
          id: 'quality',
          question: 'What picture quality do I get?',
          answer: (
            <>
              <p>
                The best quality depends on the access level the server owner gave you
                {mine ? <>: yours goes up to {formatQuality(mine.maxQuality, 'long')}</> : null}. It also depends
                on the quality of the video files on the server.
              </p>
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
      id: 'access',
      title: 'Access & invites',
      icon: <Ticket aria-hidden="true" />,
      items: [
        {
          id: 'cost',
          question: 'Do I have to pay?',
          answer: (
            <p>
              No. {brandName} is a private media server: the person who runs it shares their movies and shows and
              decides who can watch. There is nothing to buy here.
            </p>
          ),
        },
        {
          id: 'get-access',
          question: 'How do I get access?',
          answer: (
            <>
              <p>
                Ask the server owner for an invite link. Open it to create your account, or sign in first and join
                with the account you already have.
              </p>
              <p>
                Already have an account? The owner can also give it access directly. Not sure who that is?{' '}
                <ContactOwner subject={`Access to ${brandName}`} />.
              </p>
            </>
          ),
        },
        {
          id: 'invite-not-working',
          question: 'My invite link doesn’t work',
          answer: (
            <p>
              Invite links can expire, be used up or be cancelled by the server owner. Ask them for a new one. You
              can paste a new link on your <Link href={routes.account}>Account</Link> page.
            </p>
          ),
        },
        {
          id: 'access-ended',
          question: 'My access has ended',
          answer: (
            <p>
              Access can have an end date. Your profiles, lists and history are kept: ask the server owner to give
              you access again, or use a new invite link on your <Link href={routes.account}>Account</Link> page.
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
        <p className="mt-4 text-lg text-muted">Answers about devices, profiles, TV sign-in, picture quality and access.</p>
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
                  the server owner can look into your account and fix most things.
                </>
              ) : (
                <>Ask the server owner — they can look into your account and fix most things.</>
              )}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
