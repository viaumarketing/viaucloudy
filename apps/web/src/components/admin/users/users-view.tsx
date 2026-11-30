'use client';

import {
  flattenPages,
  formatDate,
  formatRelativeTime,
  formatSubscriptionStatus,
  useAdminCreateUser,
  useAdminPlans,
  useAdminUsers,
  useDebouncedValue,
  useSession,
} from '@viaucloudy/app-core';
import { PASSWORD_MIN_LENGTH, type AdminUser, type UserRole } from '@viaucloudy/contracts';
import { Search, UserPlus, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  DataTable,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorState,
  FormField,
  Input,
  LoadMore,
  PasswordInput,
  Select,
  useToast,
  type DataTableColumn,
} from '@/components/ui';
import { describeError, fieldErrors } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { collectErrors, validateEmail, validateNewPassword } from '@/lib/validation';
import { AdminPage, Toolbar } from '../admin-ui';
import {
  formatProvider,
  matchesSubscriptionFilter,
  ROLE_LABELS,
  type SubscriptionFilter,
} from './user-rules';

const ANY = 'any';

export function RoleBadge({ role }: { role: UserRole }) {
  if (role === 'user') return <span className="text-sm text-muted">Member</span>;
  return (
    <Badge variant={role === 'owner' ? 'brand' : 'info'} size="sm">
      {ROLE_LABELS[role]}
    </Badge>
  );
}

/** Admin → Users: members with search, role / status / subscription filters, and Add member. */
export function UsersView() {
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<UserRole | typeof ANY>(ANY);
  const [status, setStatus] = useState<'any' | 'active' | 'disabled'>('any');
  const [subscription, setSubscription] = useState<SubscriptionFilter>('any');
  const [creating, setCreating] = useState(false);
  const q = useDebouncedValue(query.trim(), 300);
  const users = useAdminUsers({
    q: q || undefined,
    role: role === ANY ? undefined : role,
    disabled: status === 'any' ? undefined : status === 'disabled',
    limit: 50,
  });
  const loaded = flattenPages(users.data);
  const rows = loaded.filter((u) => matchesSubscriptionFilter(u.subscription, subscription));
  const total = users.data?.pages[0]?.total;
  const filtered = !!q || role !== ANY || status !== 'any' || subscription !== 'any';

  const columns: Array<DataTableColumn<AdminUser>> = [
    {
      id: 'member',
      header: 'Member',
      rowHeader: true,
      cell: (u) => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={u.displayName ?? u.email} size="sm" decorative />
          <div className="min-w-0">
            <Link href={routes.adminUser(u.id)} className="focus-ring block truncate rounded font-semibold text-fg hover:underline">
              {u.displayName ?? u.email}
            </Link>
            <p className="truncate text-xs font-normal text-muted">{u.email}</p>
            <p className="truncate text-xs font-normal text-muted sm:hidden">
              {u.subscription ? `${u.subscription.planName} · ${formatProvider(u.subscription.provider)}` : u.role === 'user' ? 'No plan' : 'Staff access'}
            </p>
          </div>
          {u.disabled && (
            <Badge variant="danger" size="sm">
              Disabled
            </Badge>
          )}
          {u.role !== 'user' && (
            <span className="sm:hidden">
              <RoleBadge role={u.role} />
            </span>
          )}
        </div>
      ),
    },
    { id: 'role', header: 'Role', className: 'hidden sm:table-cell', cell: (u) => <RoleBadge role={u.role} /> },
    {
      id: 'plan',
      header: 'Plan',
      className: 'hidden sm:table-cell',
      cell: (u) =>
        u.subscription ? (
          <div className="min-w-0">
            <p className="truncate text-fg">{u.subscription.planName}</p>
            <p className="truncate text-xs text-muted">
              {formatProvider(u.subscription.provider)} · {formatSubscriptionStatus(u.subscription.status)}
              {u.subscription.cancelAtPeriodEnd ? ' · ends' : ''}
              {u.subscription.currentPeriodEnd && u.subscription.provider === 'manual'
                ? ` · until ${formatDate(u.subscription.currentPeriodEnd)}`
                : ''}
            </p>
          </div>
        ) : (
          <span className="text-muted">{u.role === 'user' ? 'No plan' : 'Staff access'}</span>
        ),
    },
    {
      id: 'profiles',
      header: 'Profiles',
      align: 'right',
      className: 'hidden md:table-cell',
      cell: (u) => <span className="tabular-nums">{u.profileCount}</span>,
    },
    {
      id: 'devices',
      header: 'Devices',
      align: 'right',
      className: 'hidden md:table-cell',
      cell: (u) => <span className="tabular-nums">{u.deviceCount}</span>,
    },
    {
      id: 'lastLogin',
      header: 'Last sign-in',
      className: 'hidden lg:table-cell',
      cell: (u) => <span className="text-xs text-muted">{u.lastLoginAt ? formatRelativeTime(u.lastLoginAt) : 'Never'}</span>,
    },
    {
      id: 'joined',
      header: 'Joined',
      className: 'hidden xl:table-cell',
      cell: (u) => <span className="text-xs text-muted">{formatDate(u.createdAt)}</span>,
    },
  ];

  return (
    <AdminPage
      title="Users"
      description={
        total !== undefined
          ? `${total.toLocaleString('en')} ${total === 1 ? 'account' : 'accounts'}${filtered ? ' match the search' : ''}. Give family and friends a complimentary subscription from their page.`
          : 'Everyone with an account. Give family and friends a complimentary subscription from their page.'
      }
      actions={
        <Button leftIcon={<UserPlus aria-hidden="true" />} onClick={() => setCreating(true)}>
          Add member
        </Button>
      }
    >
      <Toolbar>
        <FormField label="Search members" hideLabel className="w-full sm:w-72">
          <Input
            type="search"
            size="sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name or e-mail"
            startAdornment={<Search aria-hidden="true" />}
          />
        </FormField>
        <FormField label="Role" hideLabel className="w-[calc(50%-0.375rem)] sm:w-36">
          <Select
            size="sm"
            aria-label="Role"
            value={role}
            onValueChange={setRole}
            options={[
              { value: ANY, label: 'Any role' },
              { value: 'owner', label: 'Owner' },
              { value: 'admin', label: 'Admins' },
              { value: 'user', label: 'Members' },
            ]}
          />
        </FormField>
        <FormField label="Account status" hideLabel className="w-[calc(50%-0.375rem)] sm:w-36">
          <Select
            size="sm"
            aria-label="Account status"
            value={status}
            onValueChange={setStatus}
            options={[
              { value: 'any', label: 'Any status' },
              { value: 'active', label: 'Active' },
              { value: 'disabled', label: 'Disabled' },
            ]}
          />
        </FormField>
        <FormField label="Subscription" hideLabel className="w-full sm:w-48">
          <Select
            size="sm"
            aria-label="Subscription"
            value={subscription}
            onValueChange={setSubscription}
            options={[
              { value: 'any', label: 'Any subscription' },
              { value: 'subscribed', label: 'With a plan' },
              { value: 'none', label: 'No plan' },
              { value: 'stripe', label: 'Paying (Stripe)' },
              { value: 'manual', label: 'Complimentary' },
              { value: 'free', label: 'Free plan' },
            ]}
          />
        </FormField>
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<X aria-hidden="true" />}
            onClick={() => {
              setQuery('');
              setRole(ANY);
              setStatus('any');
              setSubscription('any');
            }}
          >
            Clear filters
          </Button>
        )}
      </Toolbar>

      {users.isError && loaded.length === 0 ? (
        <ErrorState error={users.error} onRetry={() => void users.refetch()} />
      ) : (
        <div className={users.isPlaceholderData ? 'opacity-70 transition-opacity' : undefined}>
          <DataTable
            caption="Members"
            columns={columns}
            data={rows}
            rowKey={(u) => u.id}
            loading={users.isPending}
            empty={filtered ? 'No members match these filters.' : 'No members yet.'}
          />
        </div>
      )}
      {subscription !== 'any' && users.hasNextPage && (
        <p className="text-center text-xs text-muted">
          The subscription filter applies to the {loaded.length} members loaded so far. Load more to search further.
        </p>
      )}
      <LoadMore hasMore={!!users.hasNextPage} loading={users.isFetchingNextPage} onLoadMore={() => void users.fetchNextPage()} label="Show more members" />
      <CreateUserDialog open={creating} onOpenChange={setCreating} />
    </AdminPage>
  );
}

const NO_PLAN = 'none';

function CreateUserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { isOwner } = useSession();
  const plans = useAdminPlans({ enabled: open });
  const create = useAdminCreateUser();
  const { success } = useToast();
  const [values, setValues] = useState({ email: '', password: '', displayName: '', role: 'user' as 'user' | 'admin', planId: NO_PLAN });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setValues({ email: '', password: '', displayName: '', role: 'user', planId: NO_PLAN });
    setErrors({});
    setFormError(null);
  }, [open]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = collectErrors({
      email: validateEmail(values.email),
      password: validateNewPassword(values.password),
      displayName: values.displayName.trim().length > 60 ? 'Use at most 60 characters.' : null,
    });
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length) return;
    create.mutate(
      {
        email: values.email.trim(),
        password: values.password,
        displayName: values.displayName.trim() || undefined,
        role: values.role,
        planId: values.planId === NO_PLAN ? undefined : values.planId,
      },
      {
        onSuccess: (user) => {
          success('Member added', `${user.email} can sign in now. Send them the password you chose.`);
          onOpenChange(false);
        },
        onError: (error) => {
          const fields = fieldErrors(error);
          if (Object.keys(fields).length) setErrors(fields);
          setFormError(describeError(error, { conflict: 'An account with this e-mail address already exists.' }).message);
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !create.isPending && onOpenChange(next)}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Add member</DialogTitle>
          <DialogDescription>Create an account for someone, for example when Registration open is off.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="grid gap-4">
          {formError && <Alert variant="danger">{formError}</Alert>}
          <FormField label="E-mail" required error={errors.email}>
            <Input type="email" autoComplete="off" value={values.email} onChange={(e) => setValues((v) => ({ ...v, email: e.target.value }))} />
          </FormField>
          <FormField label="Name" error={errors.displayName}>
            <Input value={values.displayName} maxLength={60} onChange={(e) => setValues((v) => ({ ...v, displayName: e.target.value }))} />
          </FormField>
          <FormField label="Password" required error={errors.password} description={`At least ${PASSWORD_MIN_LENGTH} characters. They can change it in their account later.`}>
            <PasswordInput autoComplete="new-password" value={values.password} onChange={(e) => setValues((v) => ({ ...v, password: e.target.value }))} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Role" description={isOwner ? undefined : 'Only the owner can create admins.'}>
              <Select
                value={values.role}
                onValueChange={(role) => setValues((v) => ({ ...v, role }))}
                options={[
                  { value: 'user', label: 'Member' },
                  { value: 'admin', label: 'Admin', disabled: !isOwner },
                ]}
              />
            </FormField>
            <FormField label="Complimentary plan" description="Optional, without an end date.">
              <Select
                value={values.planId}
                onValueChange={(planId) => setValues((v) => ({ ...v, planId }))}
                options={[
                  { value: NO_PLAN, label: 'No plan' },
                  ...(plans.data ?? []).filter((p) => p.isActive).map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            </FormField>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button type="submit" loading={create.isPending}>
              Add member
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
