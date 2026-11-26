import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Billing' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Plan & billing'}
      description={
        'Current plan, change or cancel, payment method and invoices through the Stripe Billing Portal.'
      }
      apis={[
        'GET /billing/subscription → useSubscription()',
        'POST /billing/change-plan → useChangePlan()',
        'POST /billing/cancel | /billing/resume',
        'POST /billing/portal → useBillingPortal()',
        'GET /billing/invoices → useInvoices()',
      ]}
    />
  );
}
