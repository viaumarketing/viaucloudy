import { Laptop, MonitorPlay, Repeat2, ShieldCheck, Smartphone, Sparkles, Tablet, Tv, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui';
import { AbstractPoster } from './brand-art';
import { LaptopIllustration, PhoneIllustration, TabletIllustration, TvIllustration } from './devices';
import { EmailCapture } from './email-capture';

/** Shared section wrapper: consistent widths, spacing and heading ids across the storefront. */
export function Section({
  id,
  eyebrow,
  title,
  description,
  children,
  className,
}: {
  id: string;
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-labelledby={`${id}-title`} className={className}>
      <div className="mx-auto w-full max-w-7xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8">
        <div className="mx-auto mb-10 max-w-2xl text-center sm:mb-14">
          {eyebrow && (
            <p className="mb-3 text-sm font-semibold tracking-wide text-primary-hover uppercase">{eyebrow}</p>
          )}
          <h2
            id={`${id}-title`}
            className="font-display text-3xl font-extrabold tracking-tight text-balance text-fg sm:text-4xl"
          >
            {title}
          </h2>
          {description && <p className="mt-4 text-base text-pretty text-muted sm:text-lg">{description}</p>}
        </div>
        {children}
      </div>
    </section>
  );
}

/** Wall of generated poster art behind the hero, tilted away from the viewer. */
function PosterWall() {
  const columns = 9;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="absolute inset-x-[-20%] -top-24 bottom-[-30%] [perspective:1400px]">
        <div className="grid h-full grid-cols-6 gap-3 opacity-55 [transform:rotateX(28deg)_rotateZ(-8deg)_scale(1.15)] sm:grid-cols-9 sm:gap-4">
          {Array.from({ length: columns }, (_, col) => (
            <div
              key={col}
              className={col >= 6 ? 'hidden flex-col gap-3 sm:flex sm:gap-4' : 'flex flex-col gap-3 sm:gap-4'}
              style={{ transform: `translateY(${(col % 3) * -48}px)` }}
            >
              {Array.from({ length: 4 }, (_, row) => (
                <div
                  key={row}
                  className="aspect-[2/3] w-full overflow-hidden rounded-xl ring-1 ring-white/10"
                >
                  <AbstractPoster seed={col * 4 + row + 1} />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      {/* Keep the headline legible: darken the middle and fade into the page. */}
      <div className="absolute inset-0 bg-[radial-gradient(60rem_32rem_at_50%_45%,rgb(7_9_15_/_0.86),rgb(7_9_15_/_0.55)_60%,rgb(7_9_15_/_0.35))]" />
      <div className="absolute inset-x-0 bottom-0 h-48 bg-gradient-to-b from-transparent to-bg" />
    </div>
  );
}

export function Hero({ brandName }: { brandName: string }) {
  return (
    <section aria-labelledby="hero-title" className="relative isolate overflow-hidden">
      <PosterWall />
      <div className="relative mx-auto flex max-w-4xl flex-col items-center px-4 pt-20 pb-24 text-center sm:px-6 sm:pt-32 sm:pb-36">
        <Badge variant="outline" className="mb-6 bg-bg/60 text-fg backdrop-blur">
          <Sparkles aria-hidden="true" /> Movies and series, ready when you are
        </Badge>
        <h1
          id="hero-title"
          className="font-display text-4xl leading-[1.08] font-extrabold tracking-tight text-balance text-fg sm:text-6xl lg:text-7xl"
        >
          Stories for every night in. <span className="text-brand-gradient">On every screen you own.</span>
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-pretty text-muted sm:text-xl">
          {brandName} brings a whole library of movies and series to your TV, laptop, tablet and phone. Pick a
          plan, make a profile for everyone at home and press play.
        </p>
        <EmailCapture
          className="mt-10"
          lead="Ready to start? Enter your email to create your account."
        />
      </div>
    </section>
  );
}

const VALUE_PROPS: { icon: ReactNode; title: string; body: string }[] = [
  {
    icon: <MonitorPlay aria-hidden="true" />,
    title: 'Up to 4K picture',
    body: 'Crisp HD, Full HD or 4K Ultra HD depending on your plan, on the screens that can show it.',
  },
  {
    icon: <Users aria-hidden="true" />,
    title: 'A profile for everyone',
    body: 'Separate lists, recommendations and subtitle settings for each person, with optional PIN locks.',
  },
  {
    icon: <Repeat2 aria-hidden="true" />,
    title: 'Pick up where you left off',
    body: 'Continue Watching follows you from the TV to your phone, with skip intro and the next episode ready.',
  },
  {
    icon: <ShieldCheck aria-hidden="true" />,
    title: 'Made for families',
    body: 'Kids profiles only show titles for their age, and you decide the maturity level of every profile.',
  },
];

export function ValueProps() {
  return (
    <Section
      id="why"
      eyebrow="Why members stay"
      title="Everything you expect from streaming, nothing you don’t"
      description="No adverts and no clutter: just the shows and films you came for, whenever you want them."
      className="border-t border-border bg-bg/40"
    >
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {VALUE_PROPS.map((prop) => (
          <li key={prop.title} className="rounded-2xl border border-border bg-surface/70 p-6 backdrop-blur">
            <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-primary/25 [&_svg]:size-5">
              {prop.icon}
            </div>
            <h3 className="font-display text-lg font-bold text-fg">{prop.title}</h3>
            <p className="mt-2 text-sm leading-6 text-muted">{prop.body}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

const DEVICES: { icon: ReactNode; title: string; body: string }[] = [
  { icon: <Tv aria-hidden="true" />, title: 'Smart TVs', body: 'Sign in with a short code — no typing passwords with a remote.' },
  { icon: <Laptop aria-hidden="true" />, title: 'Computers', body: 'Watch in any modern browser on Mac, Windows, Linux or ChromeOS.' },
  { icon: <Tablet aria-hidden="true" />, title: 'Tablets', body: 'A big, bright screen for the sofa, the train or the back seat.' },
  { icon: <Smartphone aria-hidden="true" />, title: 'Phones', body: 'Catch an episode wherever you are, and keep your place.' },
];

export function WatchEverywhere({ brandName }: { brandName: string }) {
  return (
    <Section
      id="devices"
      eyebrow="Watch everywhere"
      title="Your TV, your laptop, your pocket"
      description={`One ${brandName} account works on every screen at home and on the go. Switch devices mid-episode and carry on.`}
      className="relative overflow-hidden border-t border-border"
    >
      <div className="relative mx-auto max-w-5xl">
        <div
          aria-hidden="true"
          className="absolute inset-x-[10%] top-[10%] bottom-0 rounded-full bg-[radial-gradient(closest-side,rgb(76_141_255_/_0.28),transparent)] blur-2xl"
        />
        {/* Composition: TV at the back, laptop front-left, tablet and phone front-right. */}
        <div className="relative aspect-[16/10]">
          <TvIllustration seed={4} className="absolute top-0 left-[15%] w-[70%]" />
          <LaptopIllustration seed={9} className="absolute bottom-0 left-[1%] z-10 w-[43%]" />
          <TabletIllustration seed={2} className="absolute right-[14%] bottom-0 z-10 w-[30%]" />
          <PhoneIllustration seed={7} className="absolute right-0 bottom-0 z-20 w-[15%] sm:right-[2%] sm:w-[11.5%]" />
        </div>
      </div>
      <ul className="mx-auto mt-14 grid max-w-6xl gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {DEVICES.map((device) => (
          <li key={device.title} className="flex gap-4">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white/6 text-fg ring-1 ring-border [&_svg]:size-5">
              {device.icon}
            </span>
            <div>
              <h3 className="font-semibold text-fg">{device.title}</h3>
              <p className="mt-1 text-sm leading-6 text-muted">{device.body}</p>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function FinalCta({ brandName }: { brandName: string }) {
  return (
    <section aria-labelledby="final-cta-title" className="relative isolate overflow-hidden border-t border-border">
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[radial-gradient(50rem_24rem_at_50%_100%,rgb(155_107_255_/_0.22),transparent),radial-gradient(40rem_20rem_at_20%_0%,rgb(76_141_255_/_0.18),transparent)]"
      />
      <div className="mx-auto flex max-w-3xl flex-col items-center px-4 py-20 text-center sm:px-6 sm:py-28">
        <h2
          id="final-cta-title"
          className="font-display text-3xl font-extrabold tracking-tight text-balance text-fg sm:text-5xl"
        >
          Tonight’s watch is one step away
        </h2>
        <p className="mt-4 max-w-xl text-base text-muted sm:text-lg">
          Create your {brandName} account in under a minute, choose the plan that fits your home, and start
          watching right away.
        </p>
        <EmailCapture className="mt-8" lead="Enter your email to get started." />
      </div>
    </section>
  );
}
