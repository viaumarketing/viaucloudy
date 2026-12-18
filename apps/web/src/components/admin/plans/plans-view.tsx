'use client';

import { formatQuality, useAdminDeletePlan, useAdminPlans, useAdminUpdatePlan } from '@vyntrix/app-core';
import { ApiError } from '@vyntrix/api-client';
import type { AdminPlan } from '@vyntrix/contracts';
import { Plus, ShieldCheck, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Skeleton, useToast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import { AdminPage } from '../admin-ui';
import { refusalMessage } from '../errors';
import { PlanDialog } from './plan-dialog';
import { formatAccountCount, sortPlans } from './plan-form';

/**
 * Admin → Access levels (`/admin/plans`; the API calls a level a plan). Each level decides how many screens,
 * which picture quality, how many profiles and which libraries its people get. Viewers never pay.
 */
export function PlansView() {
  const plans = useAdminPlans();
  const [editing, setEditing] = useState<{ plan: AdminPlan | null } | null>(null);
  const [deleting, setDeleting] = useState<AdminPlan | null>(null);
  const remove = useAdminDeletePlan();
  const update = useAdminUpdatePlan();
  const { success, error } = useToast();
  const list = sortPlans(plans.data ?? []);
  const nextSortOrder = list.length ? Math.max(...list.map((p) => p.sortOrder)) + 1 : 0;

  const toggleActive = (plan: AdminPlan) =>
    update.mutate(
      { id: plan.id, input: { isActive: !plan.isActive } },
      {
        onSuccess: () =>
          plan.isActive
            ? success(
                `${plan.name} is inactive`,
                plan.isDefault
                  ? 'People who have it keep it. New sign-ups get no access until you pick another default.'
                  : 'People who have it keep it. Nobody new gets it.',
              )
            : success(`${plan.name} is active again`, 'You can give it to people now.'),
        onError: (err) => error('The access level was not changed', refusalMessage(err)),
      },
    );

  return (
    <AdminPage
      title="Access levels"
      description="Access levels decide what people can watch: how many screens at once, the picture quality, how many profiles and which libraries. Viewers never pay. Give each person a level on their page in Users, or invite them with a link."
      actions={
        <>
          <Button asChild variant="secondary">
            <Link href={routes.adminInvites}>
              <UserPlus aria-hidden="true" />
              Invite people
            </Link>
          </Button>
          <Button leftIcon={<Plus aria-hidden="true" />} onClick={() => setEditing({ plan: null })}>
            New access level
          </Button>
        </>
      }
    >
      {plans.isPending ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-80 rounded-xl" />
          ))}
        </div>
      ) : plans.isError && list.length === 0 ? (
        <ErrorState error={plans.error} onRetry={() => void plans.refetch()} />
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong">
          <EmptyState
            icon={<ShieldCheck aria-hidden="true" />}
            title="No access levels yet"
            description="Create one so you can give people access."
            action={<Button onClick={() => setEditing({ plan: null })}>New access level</Button>}
          />
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" aria-label="Access levels">
          {list.map((plan) => (
            <li key={plan.id}>
              <article
                aria-labelledby={`plan-${plan.id}`}
                className={cn(
                  'flex h-full flex-col rounded-xl border bg-surface p-5',
                  plan.isDefault ? 'border-primary/50' : 'border-border',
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
                    {plan.isDefault && (
                      <Badge variant="brand" size="sm">
                        Default for new sign-ups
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
                <p className="mt-3 text-sm font-semibold text-fg">
                  <span className="tabular-nums">{formatAccountCount(plan.subscriberCount)}</span>
                </p>
                {plan.description && <p className="mt-2 text-sm text-muted">{plan.description}</p>}

                <dl className="mt-4 grid grid-cols-2 gap-3 rounded-lg bg-white/[0.03] p-3 text-sm">
                  <div>
                    <dt className="text-xs text-subtle">Screens at once</dt>
                    <dd className="font-semibold text-fg">{plan.maxStreams}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-subtle">Profiles</dt>
                    <dd className="font-semibold text-fg">{plan.maxProfiles}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-subtle">Picture quality</dt>
                    <dd className="font-semibold text-fg">Up to {formatQuality(plan.maxQuality)}</dd>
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
                      {plan.restrictLibraries ? plan.libraryNames?.join(', ') || 'None' : 'All libraries'}
                    </dd>
                  </div>
                </dl>

                <div className="mt-auto flex flex-wrap gap-2 pt-4">
                  <Button size="sm" variant="secondary" onClick={() => setEditing({ plan })} aria-label={`Edit ${plan.name}`}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={update.isPending && update.variables?.id === plan.id}
                    onClick={() => toggleActive(plan)}
                    aria-label={`${plan.isActive ? 'Deactivate' : 'Activate'} ${plan.name}`}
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
          ))}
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
        title={`Delete ${deleting?.name ?? 'access level'}?`}
        description={
          deleting && deleting.subscriberCount > 0
            ? `${formatAccountCount(deleting.subscriberCount)} ${deleting.subscriberCount === 1 ? 'has' : 'have'} this level, so it cannot be deleted. Deactivate it instead: nobody new gets it, and people who have it keep it.`
            : 'The level and its invite links are removed for good. A level that anyone ever had cannot be deleted; deactivate it instead.'
        }
        confirmLabel={deleting && deleting.subscriberCount > 0 ? 'Deactivate instead' : 'Delete access level'}
        variant={deleting && deleting.subscriberCount > 0 ? 'primary' : 'danger'}
        loading={remove.isPending || update.isPending}
        onConfirm={() => {
          const target = deleting;
          if (!target) return;
          if (target.subscriberCount > 0) {
            update.mutate(
              { id: target.id, input: { isActive: false } },
              {
                onSuccess: () => {
                  setDeleting(null);
                  success(`${target.name} is inactive`, 'People who have it keep it. Nobody new gets it.');
                },
                onError: (err) => error('The access level was not changed', refusalMessage(err)),
              },
            );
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
                error(`${target.name} was given to people before`, 'A level that anyone ever had cannot be deleted. Deactivate it instead.');
              } else error('The access level was not deleted', refusalMessage(err));
            },
          });
        }}
      />
    </AdminPage>
  );
}
