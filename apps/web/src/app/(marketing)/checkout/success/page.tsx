import type { Metadata } from 'next';
import { CheckoutSuccess } from '@/components/billing/checkout-result';
import { Guard } from '@/components/guards/guard';

export const metadata: Metadata = { title: 'Welcome aboard', robots: { index: false } };

/** Return page after a completed checkout (Stripe's success URL lands on /account, which forwards here). */
export default function CheckoutSuccessPage() {
  return (
    <Guard require="account" embedded>
      <CheckoutSuccess />
    </Guard>
  );
}
