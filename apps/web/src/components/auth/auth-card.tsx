import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface AuthCardProps {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  /** Below the card (e.g. "New here? Create an account"). */
  footer?: ReactNode;
  className?: string;
}

/** Centred card for sign-in, sign-up and password flows. */
export function AuthCard({ title, description, children, footer, className }: AuthCardProps) {
  return (
    <div className="flex w-full justify-center px-4 py-10 sm:py-16">
      <div className={cn('w-full max-w-md', className)}>
        <div className="rounded-2xl border border-border bg-surface/80 p-6 shadow-card backdrop-blur-xl sm:p-8">
          <div className="mb-6 flex flex-col gap-2">
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-fg sm:text-3xl">
              {title}
            </h1>
            {description && <p className="text-sm text-muted">{description}</p>}
          </div>
          {children}
        </div>
        {footer && <div className="mt-6 text-center text-sm text-muted">{footer}</div>}
      </div>
    </div>
  );
}
