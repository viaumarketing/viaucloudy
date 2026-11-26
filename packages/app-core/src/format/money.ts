import type { BillingInterval } from '@viaucloudy/contracts';

export interface MoneyFormatOptions {
  locale?: string;
  /** Drop ",00"/".00" for whole amounts ("$10" instead of "$10.00"). Default false. */
  trimZeros?: boolean;
}

const fractionDigits = (currency: string): number => {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency: currency.toUpperCase() }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
};

/**
 * Integer minor units (Stripe style) → "$9.99", "€12,50" (locale), "¥1,200" (zero-decimal currencies are
 * not divided). Unknown currency codes fall back to "9.99 XYZ".
 */
export function formatMoney(amountMinor: number, currency: string, options: MoneyFormatOptions = {}): string {
  const code = currency.toUpperCase();
  const digits = fractionDigits(code);
  const amount = amountMinor / 10 ** digits;
  const whole = Number.isInteger(amount);
  try {
    return new Intl.NumberFormat(options.locale ?? 'en', {
      style: 'currency',
      currency: code,
      ...(options.trimZeros && whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
    }).format(amount);
  } catch {
    return `${amount.toFixed(digits)} ${code}`;
  }
}

const INTERVAL_SHORT: Record<BillingInterval, string> = { month: 'mo', year: 'yr' };

export interface PriceFormatOptions extends MoneyFormatOptions {
  /** "/mo" (short, default) or "/month" (long). */
  intervalStyle?: 'short' | 'long';
  /** Text for free plans (default "Free"). */
  freeLabel?: string;
}

/** A plan's price per billing interval: "$9.99/mo", "$99.99/year", "Free". */
export function formatPrice(
  plan: { priceCents: number; currency: string; interval: BillingInterval },
  options: PriceFormatOptions = {},
): string {
  if (plan.priceCents <= 0) return options.freeLabel ?? 'Free';
  const interval = options.intervalStyle === 'long' ? plan.interval : INTERVAL_SHORT[plan.interval];
  return `${formatMoney(plan.priceCents, plan.currency, options)}/${interval}`;
}

/** Yearly plans as a monthly equivalent ("$8.33/mo") for comparison tables; null for monthly plans. */
export function formatMonthlyEquivalent(
  plan: { priceCents: number; currency: string; interval: BillingInterval },
  options: MoneyFormatOptions = {},
): string | null {
  if (plan.interval !== 'year' || plan.priceCents <= 0) return null;
  return `${formatMoney(Math.round(plan.priceCents / 12), plan.currency, options)}/mo`;
}
