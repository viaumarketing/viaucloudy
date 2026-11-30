'use client';

import {
  formatMonthlyEquivalent,
  formatPrice,
  formatQuality,
  useAdminDeletePlan,
  useAdminPlans,
  useAdminUpdatePlan,
  useSystemInfo,
} from '@viaucloudy/app-core';
import { ApiError } from '@viaucloudy/api-client';
import type { AdminPlan } from '@viaucloudy/contracts';
import { Check, CreditCard, Plus, Star } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Alert, Badge, Button, ConfirmDialog, EmptyState, ErrorState, Skeleton, useToast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { AdminPage } from '../admin-ui';
import { adminSettingsHref } from '../links';
import { PlanDialog } from './plan-dialog';

/** Stripe linkage of a plan, as far as the API exposes it. */
export function stripeSyncStatus(plan: Pick<AdminPlan, 'priceCents' | 'stripeProductId' | 'stripePriceId'>, billingEnabled: boolean) {
  if (plan.priceCents === 0) return { label: 'not needed (free plan)', tone: 'neutral' as const };
  if (plan.stripeProductId && plan.stripePriceId) return { label: 'linked', tone: 'success' as const };
  if (!billingEnabled) return { label: 'not connected (payments are not set up)', tone: 'warning' as const };
  return { label: 'product and price are created at the first sale', tone: 'neutral' as const };
}

/** Admin → Plans & pricing: the packages you sell, with their limits, subscribers and Stripe status. */
export function PlansView() {
  const plans = useAdminPlans();
  const system = useSystemInfo();
  const [editing, setEditing] = useState<{ plan: AdminPlan | null } | null>(null);
  const [deleting, setDeleting] = useState<AdminPlan | null>(null);
  const remove = useAdminDeletePlan();
  const update = useAdminUpdatePlan();
  const { success, error } = useToast();
  const list = [...(plans.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.priceCents - b.priceCents);
  const billingEnabled = system.data?.billing.enabled ?? true;
  const nextSortOrder = list.length ? Math.max(...list.map((p) => p.sortOrder)) + 1 : 0;

  return (
    <AdminPage
      title="Plans & pricing"
      description="The packages customers choose on your plans page. Each plan sets the price, screens, profiles, quality, downloads and libraries."
      actions={
        <Button leftIcon={<Plus aria-hidden="true" />} onClick={() => setEditing({ plan: null })}>
          New plan
        </Button>
      }
    >
      {system.data && !system.data.billing.enabled && (
        <Alert
          variant="info"
          title="Payments are not set up"
          className="max-sm:flex-wrap"
          action={
            // Phones: the button gets its own line instead of squeezing the text into a narrow column.
            <div className="shrink-0 max-sm:basis-full max-sm:pl-7.5">
              <Button asChild size="sm" variant="secondary">
                <Link href={adminSettingsHref('payments')}>Set up payments</Link>
              </Button>
            </div>
          }
        >
          Customers cannot buy paid plans yet. Free plans and complimentary subscriptions (Users → a member) work without Stripe.
        </Alert>
      )}

      {plans.isPending ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-96 rounded-xl" />
          ))}
        </div>
      ) : plans.isError && list.length === 0 ? (
        <ErrorState error={plans.error} onRetry={() => void plans.refetch()} />
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong">
          <EmptyState
            icon={<CreditCard aria-hidden="true" />}
            title="No plans yet"
            description="Create at least one plan so customers can subscribe."
            action={<Button onClick={() => setEditing({ plan: null })}>New plan</Button>}
          />
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" aria-label="Plans">
          {list.map((plan) => {
            const sync = stripeSyncStatus(plan, billingEnabled);
            const monthly = formatMonthlyEquivalent(plan);
            return (
              <li key={plan.id}>
                <article
                  aria-labelledby={`plan-${plan.id}`}
                  className={cn(
                    'flex h-full flex-col rounded-xl border bg-surface p-5',
                    plan.isFeatured ? 'border-primary/50' : 'border-border',
                    !plan.isActive && 'border-dashed opacity-80',
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 id={`plan-${plan.id}`} className="font-display text-xl font-bold text-fg">
                        {plan.name}
                      </h2>
                      <p className="font-mono text-xs text-subtle">{plan.slug}</p>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {plan.isFeatured && (
                        <Badge variant="brand" size="sm">
                          <Star aria-hidden="true" />
                          Featured
                        </Badge>
                      )}
                      {plan.isActive ? (
                        <Badge variant="success" size="sm">
                          Active
                        </Badge>
                      ) : (
                        <Badge variant="warning" size="sm">
                          Inactive
                        </Badge>
                      )}
                    </div>
                  </div>
                  <p className="mt-3 font-display text-3xl font-extrabold text-fg">
                    {formatPrice(plan, { intervalStyle: 'long' })}
                  </p>
                  <p className="text-xs text-muted">
                    {plan.currency.toUpperCase()}
                    {monthly ? ` · ${monthly}` : ''}
                    {plan.trialDays > 0 ? ` · ${plan.trialDays}-day free trial` : ''}
                  </p>
                  {plan.description && <p className="mt-3 text-sm text-muted">{plan.description}</p>}

                  <dl className="mt-4 grid grid-cols-2 gap-3 rounded-lg bg-white/[0.03] p-3 text-sm">
                    <div>
                      <dt className="text-xs text-subtle">Screens</dt>
                      <dd className="font-semibold text-fg">{plan.maxStreams}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-subtle">Profiles</dt>
                      <dd className="font-semibold text-fg">{plan.maxProfiles}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-subtle">Quality</dt>
                      <dd className="font-semibold text-fg">{formatQuality(plan.maxQuality)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-subtle">Downloads</dt>
                      <dd className="font-semibold text-fg">
                        {plan.downloadsEnabled ? `${plan.maxDownloadDevices} ${plan.maxDownloadDevices === 1 ? 'device' : 'devices'}` : 'No'}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-xs text-subtle">Libraries</dt>
                      <dd className="font-semibold text-fg">
                        {plan.restrictLibraries ? (plan.libraryNames?.join(', ') || 'None') : 'All libraries'}
                      </dd>
                    </div>
                  </dl>

                  {plan.features.length > 0 && (
                    <ul className="mt-4 grid gap-1.5 text-sm text-muted">
                      {plan.features.map((f) => (
                        <li key={f} className="flex gap-2">
                          <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                          {f}
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="mt-4 grid gap-1 border-t border-border pt-4 text-sm">
                    <p className="text-fg">
                      <span className="font-semibold tabular-nums">{plan.subscriberCount}</span>{' '}
                      {plan.subscriberCount === 1 ? 'subscriber' : 'subscribers'}
                    </p>
                    <p
                      className={cn(
                        'text-xs',
                        sync.tone === 'success' ? 'text-success' : sync.tone === 'warning' ? 'text-warning' : 'text-muted',
                      )}
                    >
                      Stripe sync: {sync.label}
                    </p>
                  </div>

                  <div className="mt-auto flex flex-wrap gap-2 pt-4">
                    <Button size="sm" variant="secondary" onClick={() => setEditing({ plan })} aria-label={`Edit ${plan.name}`}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={update.isPending && update.variables?.id === plan.id}
                      onClick={() =>
                        update.mutate(
                          { id: plan.id, input: { isActive: !plan.isActive } },
                          {
                            onSuccess: () =>
                              success(plan.isActive ? `${plan.name} is hidden from the plans page` : `${plan.name} is on the plans page again`),
                            onError: (err) => error('The plan was not changed', describeError(err).message),
                          },
                        )
                      }
                    >
                      {plan.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="ml-auto text-danger hover:text-danger"
                      onClick={() => setDeleting(plan)}
                      aria-label={`Delete ${plan.name}`}
                    >
                      Delete
                    </Button>
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}

      <PlanDialog
        open={editing !== null}
        plan={editing?.plan ?? null}
        nextSortOrder={nextSortOrder}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'plan'}?`}
        description={
          deleting && deleting.subscriberCount > 0
            ? 'This plan has subscribers, so it cannot be deleted. Deactivate it instead: it leaves the plans page and members keep it.'
            : 'The plan is removed for good. A plan that ever had subscribers cannot be deleted; deactivate it instead.'
        }
        confirmLabel={deleting && deleting.subscriberCount > 0 ? 'Deactivate instead' : 'Delete plan'}
        variant={deleting && deleting.subscriberCount > 0 ? 'primary' : 'danger'}
        loading={remove.isPending || update.isPending}
        onConfirm={() => {
          const target = deleting;
          if (!target) return;
          const deactivate = () =>
            update.mutate(
              { id: target.id, input: { isActive: false } },
              {
                onSuccess: () => {
                  setDeleting(null);
                  success(`${target.name} deactivated`);
                },
                onError: (err) => error('The plan was not changed', describeError(err).message),
              },
            );
          if (target.subscriberCount > 0) {
            deactivate();
            return;
          }
          remove.mutate(target.id, {
            onSuccess: () => {
              setDeleting(null);
              success(`${target.name} deleted`);
            },
            onError: (err) => {
              setDeleting(null);
              if (err instanceof ApiError && err.code === 'conflict') {
                error(`${target.name} had subscribers before`, 'Plans with a subscription history cannot be deleted. Deactivate it instead.');
              } else error('The plan was not deleted', describeError(err).message);
            },
          });
        }}
      />
    </AdminPage>
  );
}
