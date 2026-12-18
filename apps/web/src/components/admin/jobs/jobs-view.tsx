'use client';

import { formatRelativeTime, useAdminJobs } from '@vyntrix/app-core';
import type { AdminJobQueue } from '@vyntrix/contracts';
import { ListChecks, RefreshCw } from 'lucide-react';
import { Badge, Button, DataTable, EmptyState, ErrorState, type DataTableColumn } from '@/components/ui';
import { AdminPage } from '../admin-ui';
import { jobInfo } from '../format';

const num = (n: number) => n.toLocaleString('en');

/** Admin → Jobs: the background queues (scans, metadata, ending expired access) and how they are doing. */
export function JobsView() {
  const jobs = useAdminJobs({ refetchInterval: 10_000 });
  const list = jobs.data ?? [];

  const columns: Array<DataTableColumn<AdminJobQueue>> = [
    {
      id: 'name',
      header: 'Queue',
      rowHeader: true,
      sortable: true,
      sortValue: (j) => jobInfo(j.name).label,
      cell: (j) => {
        const info = jobInfo(j.name);
        return (
          <div className="min-w-0 max-w-md">
            <p className="font-semibold text-fg">{info.label}</p>
            <p className="font-mono text-xs font-normal text-subtle">{j.name}</p>
            {info.description && <p className="mt-0.5 text-xs font-normal text-muted">{info.description}</p>}
          </div>
        );
      },
    },
    {
      id: 'queued',
      header: 'Waiting',
      align: 'right',
      sortable: true,
      sortValue: (j) => j.queued,
      cell: (j) => <span className="tabular-nums">{num(j.queued)}</span>,
    },
    {
      id: 'active',
      header: 'Running',
      align: 'right',
      sortable: true,
      sortValue: (j) => j.active,
      cell: (j) =>
        j.active > 0 ? (
          <Badge variant="info" size="sm">
            {num(j.active)} running
          </Badge>
        ) : (
          <span className="text-muted tabular-nums">0</span>
        ),
    },
    {
      id: 'failed',
      header: 'Failed',
      align: 'right',
      sortable: true,
      sortValue: (j) => j.failed,
      cell: (j) =>
        j.failed > 0 ? (
          <Badge variant="danger" size="sm">
            {num(j.failed)} failed
          </Badge>
        ) : (
          <span className="text-muted tabular-nums">0</span>
        ),
    },
    {
      id: 'completed',
      header: 'Completed',
      align: 'right',
      className: 'hidden sm:table-cell',
      sortable: true,
      sortValue: (j) => j.completed,
      cell: (j) => <span className="text-muted tabular-nums">{num(j.completed)}</span>,
    },
    {
      id: 'last',
      header: 'Last finished',
      className: 'hidden md:table-cell',
      sortable: true,
      sortValue: (j) => (j.lastCompletedAt ? new Date(j.lastCompletedAt) : null),
      cell: (j) => <span className="text-xs text-muted">{j.lastCompletedAt ? formatRelativeTime(j.lastCompletedAt) : 'Never'}</span>,
    },
  ];

  return (
    <AdminPage
      title="Jobs"
      description="Background work of the server: library scans, metadata refreshes and ending access past its end date. Failed jobs are retried automatically; the server log has the details."
      actions={
        <Button variant="secondary" leftIcon={<RefreshCw aria-hidden="true" />} loading={jobs.isFetching && !jobs.isPending} onClick={() => void jobs.refetch()}>
          Refresh
        </Button>
      }
    >
      {jobs.isError && list.length === 0 ? (
        <ErrorState error={jobs.error} onRetry={() => void jobs.refetch()} />
      ) : !jobs.isPending && list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong">
          <EmptyState
            icon={<ListChecks aria-hidden="true" />}
            title="No job queues to show"
            description="This server runs its background jobs inside the server process, so there are no queue statistics. Scans and refreshes still work."
          />
        </div>
      ) : (
        <DataTable
          caption="Job queues"
          columns={columns}
          data={list}
          rowKey={(j) => j.name}
          loading={jobs.isPending}
          defaultSort={{ columnId: 'name', direction: 'asc' }}
        />
      )}
    </AdminPage>
  );
}
