import { MonitorSmartphone, Play, Sparkles, Users } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { SetupRedirect } from '@/components/layout/setup-redirect';
import { Badge, Button } from '@/components/ui';
import { routes } from '@/lib/routes';

const FEATURES: { icon: ReactNode; title: string; body: string }[] = [
  {
    icon: <MonitorSmartphone aria-hidden="true" />,
    title: 'Every screen',
    body: 'Watch in the browser, on phones and tablets, and on smart TVs — sign in on a TV with a short code.',
  },
  {
    icon: <Users aria-hidden="true" />,
    title: 'A profile for everyone',
    body: 'Up to five profiles with their own lists and recommendations, kids profiles and PIN locks.',
  },
  {
    icon: <Play aria-hidden="true" />,
    title: 'Pick up where you left off',
    body: 'Continue Watching follows you between devices, with skip intro and the next episode queued up.',
  },
];

/** Landing page placeholder: the full storefront (hero art, plan teaser, FAQ) comes later. */
export default function LandingPage() {
  return (
    <>
      <SetupRedirect />
      <section className="relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -bottom-24 flex justify-center gap-4 opacity-60 [mask-image:linear-gradient(to_top,transparent,black_70%)]"
        >
          {Array.from({ length: 9 }, (_, i) => (
            <div
              key={i}
              className="h-72 w-48 shrink-0 rounded-2xl border border-white/8 bg-gradient-to-b from-surface-hover to-surface"
              style={{ transform: `translateY(${Math.abs(i - 4) * 18}px)` }}
            />
          ))}
        </div>
        <div className="relative mx-auto flex max-w-4xl flex-col items-center px-4 pt-20 pb-56 text-center sm:pt-28 sm:pb-72">
          <Badge variant="outline" className="mb-6">
            <Sparkles aria-hidden="true" /> Streaming, from your own cloud
          </Badge>
          <h1 className="font-display text-4xl font-extrabold tracking-tight text-balance text-fg sm:text-6xl">
            Movies and shows, <span className="text-brand-gradient">streamed from your own cloud.</span>
          </h1>
          <p className="mt-6 max-w-2xl text-lg text-pretty text-muted">
            Pick a plan, create a profile for everyone at home and start watching on any screen. Cancel
            anytime.
          </p>
          <div className="mt-10 flex flex-col gap-3 sm:flex-row">
            <Button asChild size="xl">
              <Link href={routes.signup}>Get started</Link>
            </Button>
            <Button asChild size="xl" variant="secondary">
              <Link href={routes.plans}>See plans</Link>
            </Button>
          </div>
        </div>
      </section>
      <section aria-labelledby="features-title" className="relative border-t border-border bg-bg/60">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <h2 id="features-title" className="sr-only">
            Why ViauCloudy
          </h2>
          <ul className="grid gap-6 md:grid-cols-3">
            {FEATURES.map((feature) => (
              <li key={feature.title} className="rounded-2xl border border-border bg-surface/70 p-6">
                <div className="mb-4 flex size-11 items-center justify-center rounded-xl bg-primary/12 text-primary [&_svg]:size-5">
                  {feature.icon}
                </div>
                <h3 className="font-display text-lg font-bold text-fg">{feature.title}</h3>
                <p className="mt-2 text-sm text-muted">{feature.body}</p>
              </li>
            ))}
          </ul>
          <p className="mt-10 text-center text-sm text-subtle">
            <Badge variant="info" size="sm" className="mr-2 align-middle">
              Coming soon
            </Badge>
            The full storefront — plan comparison, FAQ and featured titles — will use{' '}
            <code className="font-mono text-muted">GET /plans</code> and{' '}
            <code className="font-mono text-muted">GET /system/info</code>.
          </p>
        </div>
      </section>
    </>
  );
}
