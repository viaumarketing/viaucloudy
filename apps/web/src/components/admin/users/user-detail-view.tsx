'use client';

import {
  formatDate,
  formatDurationMs,
  formatMaturityLevel,
  formatPlatform,
  formatQuality,
  formatRelativeTime,
  formatSubscriptionStatus,
  useAdminDeleteUser,
  useAdminRevokeSubscription,
  useAdminStopSession,
  useAdminUpdateUser,
  useAdminUser,
  useSession,
} from '@viaucloudy/app-core';
import type { AdminUserDetail } from '@viaucloudy/contracts';
import { Gift, Lock, MonitorSmartphone, ShieldBan, ShieldCheck, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Select,
  useToast,
} from '@/components/ui';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { AdminPage, DetailLoadError, Facts, Panel, PanelSkeleton } from '../admin-ui';
import { formatPlaybackMethod } from '../format';
import { GrantDialog } from './grant-dialog';
import { formatProvider, ROLE_LABELS, staffPermissions } from './user-rules';
import { RoleBadge } from './users-view';
import { useDocumentTitle } from '@/components/catalog/use-document-title';

const USER_ERRORS = {
  forbidden: 'You do not have permission to change this account.',
  conflict: 'Someone changed this account at the same time. Reload and try again.',
};

/** Admin → Users → one member: subscription (grant / revoke), role, disable / enable, devices, streams, delete. */
export function UserDetailView({ userId }: { userId: string }) {
  const user = useAdminUser(userId);
  const back = { href: routes.adminUsers, label: 'Users' };
  if (user.isPending) {
    return (
      <AdminPage title="Member" back={back}>
        <div className="grid gap-6 lg:grid-cols-3">
          <PanelSkeleton rows={5} className="lg:col-span-2" />
          <PanelSkeleton rows={5} />
        </div>
      </AdminPage>
    );
  }
  if (user.isError || !user.data) {
    return (
      <AdminPage title="Member" back={back}>
        <DetailLoadError error={user.error} noun="member" back={back} onRetry={() => void user.refetch()} retrying={user.isFetching} />
      </AdminPage>
    );
  }
  return <UserDetail user={user.data} />;
}

function UserDetail({ user }: { user: AdminUserDetail }) {
  const session = useSession();
  const router = useRouter();
  const actor = session.user!;
  const perms = staffPermissions({ id: actor.id, role: actor.role }, { id: user.id, role: user.role });
  const updateUser = useAdminUpdateUser();
  const deleteUser = useAdminDeleteUser();
  const revoke = useAdminRevokeSubscription();
  const stop = useAdminStopSession();
  const { success, error } = useToast();
  const [granting, setGranting] = useState(false);
  const [confirm, setConfirm] = useState<'revoke' | 'disable' | 'delete' | null>(null);
  const name = user.displayName ?? user.email;
  const sub = user.subscription;
  useDocumentTitle(`${name} · Admin`);

  const patch = (input: Parameters<typeof updateUser.mutate>[0]['input'], message: string) =>
    updateUser.mutate(
      { id: user.id, input },
      {
        onSuccess: () => {
          setConfirm(null);
          success(message);
        },
        onError: (err) => {
          setConfirm(null);
          error('The account was not changed', describeError(err, USER_ERRORS).message);
        },
      },
    );

  return (
    <AdminPage
      back={{ href: routes.adminUsers, label: 'Users' }}
      title={
        <span className="flex items-center gap-4">
          <Avatar name={name} size="lg" decorative />
          <span className="min-w-0">
            {name}
            {user.displayName && <span className="block text-sm font-normal text-muted">{user.email}</span>}
          </span>
        </span>
      }
      meta={
        <>
          <RoleBadge role={user.role} />
          {user.disabled ? <Badge variant="danger">Disabled</Badge> : <Badge variant="success">Active</Badge>}
          {user.entitlements.active && !user.entitlements.isStaff && (
            <Badge variant="outline">Can watch: {user.entitlements.planName}</Badge>
          )}
        </>
      }
      actions={
        <>
          {perms.canDisable &&
            (user.disabled ? (
              <Button
                variant="secondary"
                leftIcon={<ShieldCheck aria-hidden="true" />}
                loading={updateUser.isPending}
                onClick={() => patch({ disabled: false }, `${name} can sign in again`)}
              >
                Enable
              </Button>
            ) : (
              <Button variant="secondary" leftIcon={<ShieldBan aria-hidden="true" />} onClick={() => setConfirm('disable')}>
                Disable
              </Button>
            ))}
          {perms.canDelete && (
            <Button variant="danger" leftIcon={<Trash2 aria-hidden="true" />} onClick={() => setConfirm('delete')}>
              Delete
            </Button>
          )}
        </>
      }
    >
      {perms.reason && (
        <Alert variant="info" title="Limited actions">
          {perms.reason}
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title="Subscription"
          className="lg:col-span-2"
          actions={
            <>
              <Button size="sm" leftIcon={<Gift aria-hidden="true" />} onClick={() => setGranting(true)}>
                {sub?.provider === 'manual' ? 'Change complimentary plan' : 'Grant complimentary plan'}
              </Button>
              {sub && (
                <Button size="sm" variant="ghost" className="text-danger hover:text-danger" onClick={() => setConfirm('revoke')}>
                  Revoke
                </Button>
              )}
            </>
          }
        >
          {sub ? (
            <div className="grid gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <p className="font-display text-xl font-bold text-fg">{sub.planName}</p>
                <Badge variant={sub.status === 'past_due' ? 'warning' : 'success'}>{formatSubscriptionStatus(sub.status)}</Badge>
                <Badge variant="outline">{formatProvider(sub.provider)}</Badge>
                {sub.cancelAtPeriodEnd && <Badge variant="warning">Ends at period end</Badge>}
              </div>
              <Facts
                items={[
                  {
                    label: sub.provider === 'stripe' ? 'Renews / ends' : 'Ends',
                    value: sub.currentPeriodEnd ? formatDate(sub.currentPeriodEnd) : 'No end date',
                  },
                  {
                    label: 'Limits',
                    value: `${user.entitlements.maxStreams} screens · ${user.entitlements.maxProfiles} profiles · ${formatQuality(user.entitlements.maxQuality)}${user.entitlements.downloadsEnabled ? ' · downloads' : ''}`,
                  },
                ]}
              />
            </div>
          ) : (
            <p className="text-sm text-muted">
              {user.role === 'user'
                ? 'No plan. This member cannot watch until they subscribe or you grant a complimentary plan.'
                : 'Staff can always watch on their own server; a plan is not needed.'}
            </p>
          )}
          {user.subscriptions.length > 0 && (
            <div className="mt-6">
              <h3 className="mb-2 text-sm font-semibold text-fg">History</h3>
              <DataTable
                caption="Subscription history"
                className="bg-transparent"
                rowKey={(s) => s.id}
                data={user.subscriptions}
                columns={[
                  { id: 'plan', header: 'Plan', rowHeader: true, cell: (s) => s.planName },
                  { id: 'provider', header: 'Type', cell: (s) => formatProvider(s.provider) },
                  { id: 'status', header: 'Status', cell: (s) => formatSubscriptionStatus(s.status) },
                  {
                    id: 'period',
                    header: 'Period',
                    className: 'hidden sm:table-cell',
                    cell: (s) => (
                      <span className="text-xs whitespace-nowrap text-muted">
                        {s.currentPeriodStart ? formatDate(s.currentPeriodStart) : formatDate(s.createdAt)} –{' '}
                        {s.canceledAt ? formatDate(s.canceledAt) : s.currentPeriodEnd ? formatDate(s.currentPeriodEnd) : 'open'}
                      </span>
                    ),
                  },
                  {
                    id: 'note',
                    header: 'Note',
                    className: 'hidden md:table-cell',
                    cell: (s) => (
                      <span className="text-xs text-muted">
                        {[s.note, s.grantedBy && `by ${s.grantedBy.email}`].filter(Boolean).join(' · ') || '—'}
                      </span>
                    ),
                  },
                ]}
              />
            </div>
          )}
        </Panel>

        <Panel title="Account">
          <div className="grid gap-5">
            <div className="grid gap-1.5">
              <p className="text-xs font-medium text-subtle" id="role-label">
                Role
              </p>
              {perms.canChangeRole ? (
                <Select
                  aria-label="Role"
                  value={user.role}
                  disabled={updateUser.isPending}
                  onValueChange={(role) => {
                    if (role === 'owner' || role === user.role) return;
                    patch({ role }, role === 'admin' ? `${name} is now an admin` : `${name} is no longer an admin`);
                  }}
                  options={[
                    { value: 'user', label: 'Member', description: 'Watches with a plan' },
                    { value: 'admin', label: 'Admin', description: 'Manages this dashboard (no secret keys)' },
                  ]}
                />
              ) : (
                <p className="flex items-center gap-2 text-sm text-fg">
                  {ROLE_LABELS[user.role]}
                  {actor.role !== 'owner' && user.role !== 'owner' && (
                    <span className="flex items-center gap-1 text-xs text-muted">
                      <Lock className="size-3" aria-hidden="true" />
                      Only the owner changes roles
                    </span>
                  )}
                </p>
              )}
            </div>
            <Facts
              className="sm:grid-cols-1"
              items={[
                { label: 'Joined', value: formatDate(user.createdAt) },
                { label: 'Last sign-in', value: user.lastLoginAt ? formatRelativeTime(user.lastLoginAt) : 'Never' },
                { label: 'E-mail verified', value: user.emailVerifiedAt ? formatDate(user.emailVerifiedAt) : 'Not yet' },
                { label: 'Country', value: user.country ?? '—' },
                { label: 'Stripe customer', value: <span className="font-mono text-xs">{user.stripeCustomerId ?? '—'}</span> },
                { label: 'Disabled since', value: user.disabledAt ? formatDate(user.disabledAt) : '', hidden: !user.disabledAt },
              ]}
            />
          </div>
        </Panel>
      </div>

      {user.activeSessions.length > 0 && (
        <Panel title="Watching now" description="Streams of this account right now.">
          <ul className="grid grid-cols-1 gap-2">
            {user.activeSessions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                <div className="min-w-0">
                  <p className="truncate font-medium text-fg">
                    {s.titleName}
                    {s.episodeLabel ? ` · ${s.episodeLabel}` : ''}
                  </p>
                  <p className="text-xs text-muted">
                    {s.profileName} · {s.deviceName ?? formatPlatform(s.platform ?? 'web')} · {formatPlaybackMethod(s.method)}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={stop.isPending && stop.variables === s.id}
                  onClick={() =>
                    stop.mutate(s.id, {
                      onSuccess: () => success('Stream stopped'),
                      onError: (err) => error('The stream was not stopped', describeError(err).message),
                    })
                  }
                >
                  Stop
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Profiles" description={`${user.profiles.length} of ${user.entitlements.maxProfiles} allowed by the plan`}>
          <ul className="grid grid-cols-1 gap-2">
            {user.profiles.map((p) => (
              <li key={p.id} className="flex items-center gap-3">
                <Avatar src={p.avatarUrl} name={p.name} size="sm" decorative />
                <span className="min-w-0 flex-1 truncate text-sm text-fg">{p.name}</span>
                <span className="flex flex-wrap justify-end gap-1">
                  {p.isKids && (
                    <Badge variant="info" size="sm">
                      Kids
                    </Badge>
                  )}
                  {p.hasPin && (
                    <Badge variant="neutral" size="sm">
                      <Lock aria-hidden="true" />
                      PIN
                    </Badge>
                  )}
                  <Badge variant="outline" size="sm">
                    {formatMaturityLevel(p.maturityLevel)}
                  </Badge>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel
          title="Devices"
          description={user.disabled ? 'Disabled accounts are signed out everywhere.' : 'Disable the account to sign it out everywhere at once.'}
        >
          {user.devices.length === 0 ? (
            <p className="text-sm text-muted">Never signed in on a device.</p>
          ) : (
            <ul className="grid grid-cols-1 gap-2.5">
              {user.devices.map((d) => (
                <li key={d.id} className="flex items-center gap-3">
                  <MonitorSmartphone className="size-4.5 shrink-0 text-subtle" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-fg">{d.name}</p>
                    <p className="truncate text-xs text-muted">
                      {formatPlatform(d.platform)}
                      {d.appVersion ? ` ${d.appVersion}` : ''} · last used {formatRelativeTime(d.lastSeenAt)}
                      {d.lastIp ? ` · ${d.lastIp}` : ''}
                    </p>
                  </div>
                  {d.revokedAt || d.liveSessions === 0 ? (
                    <Badge variant="outline" size="sm">
                      Signed out
                    </Badge>
                  ) : (
                    <Badge variant="success" size="sm">
                      Signed in
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Recent activity" description="The last 20 things watched on this account.">
        {user.recentActivity.length === 0 ? (
          <p className="text-sm text-muted">Nothing watched yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {user.recentActivity.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <Link href={routes.adminTitle(a.titleId)} className="focus-ring rounded text-sm font-medium text-fg hover:underline">
                    {a.title}
                  </Link>
                  {a.episodeLabel && <span className="text-sm text-muted"> · {a.episodeLabel}</span>}
                  <p className="text-xs text-muted">
                    {a.profileName} · watched {formatDurationMs(a.watchedMs) || 'under a minute'}
                  </p>
                </div>
                <time dateTime={a.watchedAt} className="text-xs text-subtle">
                  {formatRelativeTime(a.watchedAt)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <GrantDialog user={user} open={granting} onOpenChange={setGranting} />
      <ConfirmDialog
        open={confirm === 'revoke'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={`Revoke ${sub?.planName ?? 'the subscription'}?`}
        description={
          sub?.provider === 'stripe'
            ? 'Their Stripe subscription is canceled right away, without a refund. They lose access now.'
            : 'They lose access now. You can grant a plan again at any time.'
        }
        confirmLabel="Revoke"
        variant="danger"
        loading={revoke.isPending}
        onConfirm={() =>
          revoke.mutate(user.id, {
            onSuccess: () => {
              setConfirm(null);
              success('Subscription revoked', `${name} no longer has a plan.`);
            },
            onError: (err) => {
              setConfirm(null);
              error('The subscription was not revoked', describeError(err, { not_found: 'There is no active subscription to revoke.' }).message);
            },
          })
        }
      />
      <ConfirmDialog
        open={confirm === 'disable'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={`Disable ${name}?`}
        description="They are signed out on every device at once, their streams stop, and they cannot sign in until you enable the account again. Their subscription is not canceled."
        confirmLabel="Disable account"
        variant="danger"
        loading={updateUser.isPending}
        onConfirm={() => patch({ disabled: true }, `${name} is disabled`)}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={`Delete ${name}?`}
        description="The account, its profiles, watch history and My List are deleted for good. Subscriptions end first (Stripe is canceled immediately). This cannot be undone."
        confirmLabel="Delete account"
        variant="danger"
        loading={deleteUser.isPending}
        onConfirm={() =>
          deleteUser.mutate(user.id, {
            onSuccess: () => {
              setConfirm(null);
              success(`${name} was deleted`);
              router.push(routes.adminUsers);
            },
            onError: (err) => {
              setConfirm(null);
              error('The account was not deleted', describeError(err, USER_ERRORS).message);
            },
          })
        }
      />
    </AdminPage>
  );
}
