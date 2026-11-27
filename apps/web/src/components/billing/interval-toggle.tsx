'use client';

import type { BillingInterval } from '@viaucloudy/contracts';
import { RadioGroup } from 'radix-ui';
import { cn } from '@/lib/cn';

const LABELS: Record<BillingInterval, string> = { month: 'Monthly', year: 'Yearly' };

/** Monthly / yearly segmented control (a radio group: arrow keys move between the options). */
export function IntervalToggle({
  intervals,
  value,
  onChange,
  savingsPercent,
}: {
  intervals: readonly BillingInterval[];
  value: BillingInterval;
  onChange: (value: BillingInterval) => void;
  /** "Save up to 17%" next to Yearly. */
  savingsPercent?: number | null;
}) {
  return (
    <RadioGroup.Root
      value={value}
      onValueChange={(next) => onChange(next as BillingInterval)}
      orientation="horizontal"
      aria-label="Billing period"
      className="inline-flex rounded-full border border-border bg-white/[0.04] p-1"
    >
      {intervals.map((interval) => (
        <RadioGroup.Item
          key={interval}
          value={interval}
          className={cn(
            'focus-ring inline-flex h-10 items-center gap-2 rounded-full px-5 text-sm font-semibold text-muted transition-colors hover:text-fg',
            'data-[state=checked]:bg-primary-fill data-[state=checked]:text-on-primary',
          )}
        >
          {LABELS[interval]}
          {interval === 'year' && savingsPercent ? (
            <span className="rounded-full bg-highlight px-2 py-0.5 text-[0.6875rem] font-bold text-bg">
              Save up to {savingsPercent}%
            </span>
          ) : null}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
