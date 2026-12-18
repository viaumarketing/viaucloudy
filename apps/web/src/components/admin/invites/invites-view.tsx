'use client';

import { formatDate, formatRelativeTime, useAdminInvites, useAdminRevokeInvite } from '@vyntrix/app-core';
import type { AdminInvite } from '@vyntrix/contracts';
import { Plus, Ticket } from 'lucide-react';
import { useState } from 'react';
import { Button, ConfirmDialog, DataTable, EmptyState, ErrorState, useToast, type DataTableColumn } from '@/components/ui';
import { describeError } from '@/lib/errors';
import { AdminPage, StatusBadge } from '../admin-ui';
import { InviteDialog } from './invite-dialog';
import { formatAccessDays, formatInviteExpiry, formatInviteUses, inviteName, inviteStatusStyle } from './invite-form';

/** Admin → Invites: the invite links people join with, a "New invite link" dialog and Revoke. */
export function InvitesView() {
  const invites = useAdminInvites();
  const revoke = useAdminRevokeInvite();
  const { success, error } = useToast();
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<AdminInvite | null>(null);
  const list = invites.data ?? [];
  const active = list.filter((i) => i.status === 'active').length;

  const columns: Array<DataTableColumn<AdminInvite>> = [
    {
      id: 'invite',
      header: 'Invite',
      rowHeader: true,
      cell: (i) => (
        <div className="min-w-0">
          <p className="truncate font-semibold text-fg">{inviteName(i)}</p>
          <p className="truncate text-xs font-normal text-muted">
            {i.note ? i.planName : 'No note'}
            <span className="sm:hidden"> · {formatInviteUses(i)} used</span>
          </p>
        </div>
      ),
    },
    { id: 'level', header: 'Access level', className: 'hidden md:table-cell', cell: (i) => i.planName },
    {
      id: 'uses',
      header: 'Used',
      align: 'right',
      className: 'hidden sm:table-cell',
      cell: (i) => <span className="whitespace-nowrap tabular-nums">{formatInviteUses(i)}</span>,
    },
    {
      id: 'expires',
      header: 'Link expires',
      className: 'hidden md:table-cell',
      cell: (i) => (
        <span className="text-xs whitespace-nowrap text-muted" title={i.expiresAt ? new Date(i.expiresAt).toLocaleString('en') : undefined}>
          {formatInviteExpiry(i)}
        </span>
      ),
    },
    {
      id: 'access',
      header: 'Access lasts',
      className: 'hidden lg:table-cell',
      cell: (i) => <span className="text-xs whitespace-nowrap text-muted">{formatAccessDays(i.accessDays)}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      cell: (i) => (
        <span title={i.revokedAt ? `Revoked ${formatDate(i.revokedAt)}` : undefined}>
          <StatusBadge status={inviteStatusStyle(i.status)} />
        </span>
      ),
    },
    {
      id: 'createdBy',
      header: 'Created by',
      className: 'hidden xl:table-cell',
      cell: (i) => (
        <div className="min-w-0">
          <p className="max-w-48 truncate text-sm text-fg">{i.createdBy?.email ?? 'Deleted account'}</p>
          <time dateTime={i.createdAt} className="text-xs text-muted" title={new Date(i.createdAt).toLocaleString('en')}>
            {formatRelativeTime(i.createdAt)}
          </time>
        </div>
      ),
    },
    {
      id: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      cell: (i) =>
        i.status === 'active' ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-danger hover:text-danger"
            onClick={() => setRevoking(i)}
            aria-label={`Revoke ${inviteName(i)}`}
          >
            Revoke
          </Button>
        ) : null,
    },
  ];

  return (
    <AdminPage
      title="Invites"
      description="Invite links let family and friends make an account and start watching with the access level you choose. Send each link yourself, by message, e-mail or chat."
      actions={
        <Button leftIcon={<Plus aria-hidden="true" />} onClick={() => setCreating(true)}>
          New invite link
        </Button>
      }
      meta={
        invites.isSuccess && list.length > 0 ? (
          <span className="text-sm text-muted">
            {active.toLocaleString('en')} active {active === 1 ? 'link' : 'links'} · {list.length.toLocaleString('en')} in total
          </span>
        ) : undefined
      }
    >
      {invites.isError && list.length === 0 ? (
        <ErrorState error={invites.error} onRetry={() => void invites.refetch()} />
      ) : !invites.isPending && list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong">
          <EmptyState
            icon={<Ticket aria-hidden="true" />}
            title="No invite links yet"
            description="Make a link for family and friends. They open it, make an account and can start watching."
            action={<Button onClick={() => setCreating(true)}>New invite link</Button>}
          />
        </div>
      ) : (
        <DataTable caption="Invite links" columns={columns} data={list} rowKey={(i) => i.id} loading={invites.isPending} />
      )}

      <InviteDialog open={creating} onOpenChange={setCreating} />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={revoking?.note ? `Revoke the invite link for ${revoking.note}?` : 'Revoke this invite link?'}
        description="The link stops working right away. People who already joined keep their access."
        confirmLabel="Revoke link"
        variant="danger"
        loading={revoke.isPending}
        onConfirm={() => {
          const target = revoking;
          if (!target) return;
          revoke.mutate(target.id, {
            onSuccess: () => {
              setRevoking(null);
              success('Invite link revoked', 'Nobody new can join with it.');
            },
            onError: (err) => {
              setRevoking(null);
              error('The invite link was not revoked', describeError(err, { not_found: 'This invite link no longer exists.' }).message);
            },
          });
        }}
      />
    </AdminPage>
  );
}
