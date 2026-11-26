import { Construction } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';

export interface PlaceholderPageProps {
  title: string;
  /** What the finished page will do. */
  description: string;
  /** API endpoints / hooks the page will use (shown as a checklist for the next implementer). */
  apis?: string[];
  /** Area-specific chrome-free styling (e.g. the full-screen player route). */
  className?: string;
  children?: ReactNode;
}

/** Clear "coming soon" placeholder for routes that exist but are not built yet. */
export function PlaceholderPage({
  title,
  description,
  apis = [],
  className,
  children,
}: PlaceholderPageProps) {
  return (
    <section
      className={cn('mx-auto w-full max-w-3xl px-4 py-16 sm:px-6 sm:py-24', className)}
      aria-labelledby="placeholder-title"
    >
      <div className="flex flex-col items-start gap-5">
        <div className="flex size-12 items-center justify-center rounded-xl bg-white/5 text-muted ring-1 ring-border">
          <Construction className="size-6" aria-hidden="true" />
        </div>
        <Badge variant="info">Coming soon</Badge>
        <h1
          id="placeholder-title"
          className="font-display text-3xl font-extrabold tracking-tight text-fg sm:text-4xl"
        >
          {title}
        </h1>
        <p className="max-w-2xl text-base text-muted">{description}</p>
        {apis.length > 0 && (
          <div className="w-full rounded-xl border border-border bg-surface p-5">
            <h2 className="mb-3 text-xs font-semibold tracking-wide text-subtle uppercase">Will use</h2>
            <ul className="grid gap-2">
              {apis.map((api) => (
                <li key={api}>
                  <code className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[0.8125rem] text-primary-hover">
                    {api}
                  </code>
                </li>
              ))}
            </ul>
          </div>
        )}
        {children}
      </div>
    </section>
  );
}
