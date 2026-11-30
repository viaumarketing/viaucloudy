import type { Metadata } from 'next';
import { InvoicesList } from '@/components/billing/invoices-list';
import { MembershipCard } from '@/components/billing/membership-card';

export const metadata: Metadata = { title: 'Plan & billing', robots: { index: false } };

export default function AccountBillingPage() {
  return (
    <div className="grid gap-6">
      <MembershipCard />
      <InvoicesList />
    </div>
  );
}
