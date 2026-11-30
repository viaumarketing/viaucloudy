'use client';

import { formatDate, formatMoney, useInvoices } from '@viaucloudy/app-core';
import type { BillingInvoice } from '@viaucloudy/contracts';
import { FileText, ExternalLink, ReceiptText } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Badge, EmptyState, ErrorState, Skeleton, type BadgeVariant } from '@/components/ui';
import { routes } from '@/lib/routes';

const STATUS: Record<string, { label: string; variant: BadgeVariant }> = {
  paid: { label: 'Paid', variant: 'success' },
  open: { label: 'Due', variant: 'warning' },
  draft: { label: 'Upcoming', variant: 'neutral' },
  uncollectible: { label: 'Unpaid', variant: 'danger' },
  void: { label: 'Void', variant: 'neutral' },
};

export const invoiceStatus = (status: string) =>
  Object.hasOwn(STATUS, status) ? STATUS[status]! : { label: status, variant: 'neutral' as BadgeVariant };

/** Only http(s) links from the payment provider become links. */
const safeUrl = (url: string | null) => (url && /^https:\/\//i.test(url) ? url : null);

export interface InvoicesListProps {
  /** How many to show (the API default is 24). */
  limit?: number;
  /** Section heading. */
  title?: string;
  /** Hide the whole section while there are no invoices (account overview). */
  hideWhenEmpty?: boolean;
  /** Link to the full history under the list. */
  showAllLink?: boolean;
}

/** Billing history (card payments): date, amount, status and the provider's receipt / PDF. */
export function InvoicesList({ limit, title = 'Billing history', hideWhenEmpty = false, showAllLink = false }: InvoicesListProps) {
  const invoices = useInvoices({ limit });
  const list = invoices.data ?? [];
  if (hideWhenEmpty && (invoices.isPending || invoices.isError || list.length === 0)) return null;

  let body: ReactNode;
  if (invoices.isPending) {
    body = (
      <div className="grid gap-2" aria-busy="true">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-14 rounded-lg" />
        ))}
      </div>
    );
  } else if (invoices.isError) {
    body = (
      <ErrorState
        size="sm"
        error={invoices.error}
        title="We couldn’t load your invoices"
        onRetry={() => void invoices.refetch()}
        retrying={invoices.isFetching}
      />
    );
  } else if (list.length === 0) {
    body = (
      <EmptyState
        size="sm"
        icon={<ReceiptText aria-hidden="true" />}
        title="No invoices yet"
        description="Receipts for card payments appear here after your first payment."
      />
    );
  } else {
    body = (
      <ul className="divide-y divide-border">
        {list.map((invoice) => (
          <InvoiceRow key={invoice.id} invoice={invoice} />
        ))}
      </ul>
    );
  }

  return (
    <section aria-labelledby="invoices-title" className="rounded-2xl border border-border bg-surface/80 p-6 backdrop-blur-xl sm:p-7">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="invoices-title" className="font-display text-lg font-bold text-fg">
          {title}
        </h2>
        {showAllLink && list.length > 0 && (
          <Link href={routes.accountBilling} className="focus-ring rounded-sm text-sm font-medium text-primary-hover hover:underline">
            See all
          </Link>
        )}
      </div>
      {body}
    </section>
  );
}

function InvoiceRow({ invoice }: { invoice: BillingInvoice }) {
  const status = invoiceStatus(invoice.status);
  const view = safeUrl(invoice.hostedInvoiceUrl);
  const pdf = safeUrl(invoice.pdfUrl);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/6 text-muted ring-1 ring-border">
        <FileText className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-fg">{formatDate(invoice.createdAt)}</p>
        <p className="truncate text-xs text-subtle">{invoice.number ? `Invoice ${invoice.number}` : 'Invoice'}</p>
      </div>
      <Badge variant={status.variant} size="sm">
        {status.label}
      </Badge>
      <p className="w-24 text-right text-sm font-semibold text-fg tabular-nums">
        {formatMoney(invoice.amountCents, invoice.currency)}
      </p>
      <div className="flex gap-3 text-sm">
        {view && (
          <a
            href={view}
            target="_blank"
            rel="noopener noreferrer"
            className="focus-ring inline-flex items-center gap-1 rounded-sm font-medium text-primary-hover hover:underline"
            aria-label={`View invoice from ${formatDate(invoice.createdAt)} (opens in a new tab)`}
          >
            View
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        )}
        {pdf && (
          <a
            href={pdf}
            target="_blank"
            rel="noopener noreferrer"
            className="focus-ring inline-flex items-center gap-1 rounded-sm font-medium text-primary-hover hover:underline"
            aria-label={`PDF of the invoice from ${formatDate(invoice.createdAt)} (opens in a new tab)`}
          >
            PDF
          </a>
        )}
      </div>
    </li>
  );
}
