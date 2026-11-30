import type { Metadata } from 'next';
import { CheckoutCancelled } from '@/components/billing/checkout-result';

export const metadata: Metadata = { title: 'Checkout cancelled', robots: { index: false } };

export default function CheckoutCancelPage() {
  return <CheckoutCancelled />;
}
