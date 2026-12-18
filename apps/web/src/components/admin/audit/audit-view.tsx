'use client';

import { flattenPages, formatRelativeTime, useAdminAudit, useDebouncedValue, type AdminAuditFilters } from '@vyntrix/app-core';
import type { AdminAuditEntry } from '@vyntrix/contracts';
import { X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  ErrorState,
  FormField,
  Input,
  LoadMore,
  Select,
  type DataTableColumn,
} from '@/components/ui';
import { routes } from '@/lib/routes';
import { AdminPage, Facts, Toolbar } from '../admin-ui';
import { AUDIT_ACTION_FILTERS, auditActionLabel, auditActionTone } from '../format';

const ALL = 'all';

const TARGET_TYPES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'user', label: 'Accounts' },
  { value: 'plan', label: 'Access levels' },
  { value: 'invite', label: 'Invite links' },
  { value: 'title', label: 'Titles' },
  { value: 'episode', label: 'Episodes' },
  { value: 'collection', label: 'Collections' },
  { value: 'library', label: 'Libraries' },
  { value: 'media_file', label: 'Media files' },
  { value: 'settings', label: 'Settings' },
  { value: 'playback_session', label: 'Streams' },
  { value: 'profile', label: 'Profiles' },
  { value: 'device', label: 'Devices' },
  { value: 'session', label: 'Sign-in sessions' },
  { value: 'device_code', label: 'TV sign-ins' },
];

/** Link to the admin page of an audit target, when there is one. */
export function auditTargetHref(entry: Pick<AdminAuditEntry, 'targetType' | 'targetId'>): string | null {
  if (!entry.targetId) return null;
  switch (entry.targetType) {
    case 'user':
      return routes.adminUser(entry.targetId);
    case 'title':
      return routes.adminTitle(entry.targetId);
    case 'library':
      return routes.adminLibrary(entry.targetId);
    case 'plan':
      return routes.adminPlans;
    case 'invite':
      return routes.adminInvites;
    case 'collection':
      return routes.adminCollections;
    case 'settings':
      return routes.adminSettings;
    default:
      return null;
  }
}

const shortId = (id: string) => (id.length > 12 ? `${id.slice(0, 8)}…` : id);

/** Admin → Audit log: every admin change, sign-in and invite link use, newest first, with filters and details. */
export function AuditView() {
  const [action, setAction] = useState<string>(ALL);
  const [targetType, setTargetType] = useState<string>(ALL);
  const [targetId, setTargetId] = useState('');
  const [actor, setActor] = useState<{ id: string; label: string } | null>(null);
  const [details, setDetails] = useState<AdminAuditEntry | null>(null);
  const debouncedTarget = useDebouncedValue(targetId.trim(), 300);
  const filters: AdminAuditFilters = { limit: 50 };
  if (action !== ALL) filters.action = action;
  if (targetType !== ALL) filters.targetType = targetType;
  if (debouncedTarget) filters.targetId = debouncedTarget;
  if (actor) filters.actorId = actor.id;
  const audit = useAdminAudit(filters);
  const rows = flattenPages(audit.data);
  const filtered = action !== ALL || targetType !== ALL || !!debouncedTarget || !!actor;

  const columns: Array<DataTableColumn<AdminAuditEntry>> = [
    {
      id: 'when',
      header: 'When',
      cell: (e) => (
        <time dateTime={e.createdAt} title={new Date(e.createdAt).toLocaleString('en')} className="text-xs whitespace-nowrap text-muted">
          {formatRelativeTime(e.createdAt)}
        </time>
      ),
    },
    {
      id: 'action',
      header: 'Action',
      rowHeader: true,
      cell: (e) => {
        const tone = auditActionTone(e.action);
        return (
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-medium text-fg">
              {auditActionLabel(e.action)}
              {tone !== 'neutral' && (
                <Badge variant={tone} size="sm">
                  {tone === 'danger' ? 'Alert' : 'Notice'}
                </Badge>
              )}
            </p>
            <p className="font-mono text-xs font-normal text-subtle">{e.action}</p>
          </div>
        );
      },
    },
    {
      id: 'actor',
      header: 'By',
      cell: (e) =>
        e.actor ? (
          <button
            type="button"
            className="focus-ring max-w-48 truncate rounded text-left text-fg hover:underline"
            title={`Only show what ${e.actor.email} did`}
            onClick={() => setActor({ id: e.actor!.id, label: e.actor!.displayName ?? e.actor!.email })}
          >
            {e.actor.displayName ?? e.actor.email}
          </button>
        ) : (
          <span className="text-muted">System</span>
        ),
    },
    {
      id: 'target',
      header: 'Target',
      className: 'hidden md:table-cell',
      cell: (e) => {
        if (!e.targetType) return <span className="text-muted">—</span>;
        const href = auditTargetHref(e);
        const label = `${e.targetType.replace(/_/g, ' ')}${e.targetId ? ` ${shortId(e.targetId)}` : ''}`;
        return href ? (
          <Link href={href} className="focus-ring rounded text-sm text-fg hover:underline">
            {label}
          </Link>
        ) : (
          <span className="text-sm text-muted">{label}</span>
        );
      },
    },
    { id: 'ip', header: 'IP', className: 'hidden lg:table-cell', cell: (e) => <span className="font-mono text-xs text-muted">{e.ip ?? '—'}</span> },
    {
      id: 'details',
      header: <span className="sr-only">Details</span>,
      align: 'right',
      cell: (e) => (
        <Button size="sm" variant="ghost" onClick={() => setDetails(e)} aria-label={`Details of ${auditActionLabel(e.action)}`}>
          Details
        </Button>
      ),
    },
  ];

  return (
    <AdminPage title="Audit log" description="Everything staff changed, plus sign-ins and people joining with invite links. Newest first.">
      <Toolbar>
        <FormField label="Action" hideLabel className="w-full sm:w-52">
          <Select
            size="sm"
            aria-label="Action"
            value={action}
            onValueChange={setAction}
            options={[{ value: ALL, label: 'All actions' }, ...AUDIT_ACTION_FILTERS]}
          />
        </FormField>
        <FormField label="Target" hideLabel className="w-full sm:w-48">
          <Select
            size="sm"
            aria-label="Target"
            value={targetType}
            onValueChange={setTargetType}
            options={[{ value: ALL, label: 'Any target' }, ...TARGET_TYPES]}
          />
        </FormField>
        <FormField label="Target id" hideLabel className="w-full sm:w-64">
          <Input size="sm" value={targetId} onChange={(e) => setTargetId(e.target.value)} placeholder="Target id (exact)" autoComplete="off" />
        </FormField>
        {actor && (
          <Badge variant="info" className="h-9 gap-1.5 rounded-md px-3 text-sm">
            By {actor.label}
            <button type="button" onClick={() => setActor(null)} aria-label={`Show actions by everyone, not only ${actor.label}`} className="focus-ring rounded">
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </Badge>
        )}
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<X aria-hidden="true" />}
            onClick={() => {
              setAction(ALL);
              setTargetType(ALL);
              setTargetId('');
              setActor(null);
            }}
          >
            Clear filters
          </Button>
        )}
      </Toolbar>
      {audit.isError && rows.length === 0 ? (
        <ErrorState error={audit.error} onRetry={() => void audit.refetch()} />
      ) : (
        <div className={audit.isPlaceholderData ? 'opacity-70 transition-opacity' : undefined}>
          <DataTable
            caption="Audit log"
            columns={columns}
            data={rows}
            rowKey={(e) => e.id}
            loading={audit.isPending}
            empty={filtered ? 'Nothing matches these filters.' : 'Nothing recorded yet.'}
          />
        </div>
      )}
      <LoadMore hasMore={!!audit.hasNextPage} loading={audit.isFetchingNextPage} onLoadMore={() => void audit.fetchNextPage()} label="Show older entries" />

      <Dialog open={details !== null} onOpenChange={(open) => !open && setDetails(null)}>
        <DialogContent size="lg">
          {details && (
            <>
              <DialogHeader>
                <DialogTitle>{auditActionLabel(details.action)}</DialogTitle>
                <DialogDescription>{new Date(details.createdAt).toLocaleString('en')}</DialogDescription>
              </DialogHeader>
              <Facts
                items={[
                  { label: 'Action', value: <code className="font-mono text-xs">{details.action}</code> },
                  { label: 'By', value: details.actor ? `${details.actor.displayName ?? ''} ${details.actor.email}`.trim() : 'System' },
                  { label: 'Target type', value: details.targetType ?? '—' },
                  { label: 'Target id', value: <code className="font-mono text-xs break-all">{details.targetId ?? '—'}</code> },
                  { label: 'IP address', value: details.ip ?? '—' },
                ]}
              />
              <h3 className="mt-5 mb-2 text-sm font-semibold text-fg">Details</h3>
              {details.meta && Object.keys(details.meta).length > 0 ? (
                <pre className="max-h-72 overflow-auto rounded-lg bg-black/30 p-3 font-mono text-xs leading-relaxed text-muted">
                  {JSON.stringify(details.meta, null, 2)}
                </pre>
              ) : (
                <p className="text-sm text-muted">No further details were recorded.</p>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </AdminPage>
  );
}
