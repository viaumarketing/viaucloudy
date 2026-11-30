'use client';

import {
  flattenPages,
  formatFileSize,
  formatMoney,
  formatRelativeTime,
  useAdminAudit,
  useAdminJobs,
  useAdminSettings,
  useAdminStats,
  useAdminTitles,
  useLegalInfo,
  useLibraries,
  useSession,
  useSystemInfo,
} from '@viaucloudy/app-core';
import {
  ArrowRight,
  CircleCheck,
  CreditCard,
  Film,
  HardDrive,
  MonitorPlay,
  TriangleExclamationPoint,
  Users,
  Wrench,
} from 'lucide-react';
import Link from 'next/link';
import { Badge, Button, ErrorState, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import { AdminPage, Panel, ProgressBar } from '../admin-ui';
import { BarChart, SegmentedBar, StatCard } from '../charts';
import { auditActionLabel } from '../format';
import { attentionItems, type AttentionItem } from './attention';

const count = (n: number) => n.toLocaleString('en');

/** Admin home: headline numbers, what needs attention, subscriptions and viewing charts, recent activity. */
export function DashboardView() {
  const { user } = useSession();
  const stats = useAdminStats({ refetchInterval: 30_000 });
  const system = useSystemInfo();
  const settings = useAdminSettings();
  const libraries = useLibraries();
  const jobs = useAdminJobs();
  const legal = useLegalInfo();
  const failedTitles = useAdminTitles({ status: 'failed', limit: 1 });
  const audit = useAdminAudit({ limit: 8 });

  const s = stats.data;
  const loading = stats.isPending;
  const attention = attentionItems({
    stats: s,
    system: system.data,
    settings: settings.data,
    libraries: libraries.data,
    jobs: jobs.data,
    legal: legal.data,
    hasFailedTitles: (failedTitles.data?.pages[0]?.items.length ?? 0) > 0,
  });
  const attentionReady = !stats.isPending && !system.isPending && !libraries.isPending;
  const greeting = user?.displayName ? `Welcome back, ${user.displayName.split(' ')[0]}` : 'Dashboard';

  if (stats.isError && !s) {
    return (
      <AdminPage title="Dashboard">
        <ErrorState
          error={stats.error}
          title="The dashboard could not load"
          onRetry={() => void stats.refetch()}
          retrying={stats.isFetching}
        />
      </AdminPage>
    );
  }

  const subscribers = s ? s.subscriptions.active + s.subscriptions.trialing + s.subscriptions.pastDue : 0;

  return (
    <AdminPage
      title={greeting}
      description={`Your server at a glance${system.data ? `: ${system.data.name}` : ''}.`}
    >
      <section aria-label="Key numbers" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-5 [&>*:last-child]:col-span-2 xl:[&>*:last-child]:col-span-1">
        <StatCard
          label="Members"
          icon={<Users />}
          loading={loading}
          value={s ? count(s.users.total) : ''}
          hint={s ? `+${count(s.users.newLast30d)} in the last 30 days` : undefined}
          href={routes.adminUsers}
        />
        <StatCard
          label="Subscriptions"
          icon={<CreditCard />}
          loading={loading}
          value={s ? count(subscribers) : ''}
          hint={
            s
              ? s.subscriptions.trialing > 0
                ? `${count(s.subscriptions.trialing)} on a free trial`
                : `${count(s.subscriptions.canceledLast30d)} canceled in 30 days`
              : undefined
          }
          href={routes.adminPlans}
        />
        <StatCard
          label="Revenue (MRR)"
          icon={<CreditCard />}
          loading={loading}
          value={s ? formatMoney(s.revenue.mrrCents, s.revenue.currency, { trimZeros: true }) : ''}
          hint={system.data && !system.data.billing.enabled ? 'Payments are not set up yet' : 'Paying Stripe subscriptions'}
        />
        <StatCard
          label="Streams now"
          icon={<MonitorPlay />}
          loading={loading}
          value={s ? count(s.streams.active) : ''}
          hint={s ? `${count(s.streams.transcoding)} transcoding` : undefined}
          href={routes.adminSessions}
        />
        <StatCard
          label="Library"
          icon={<Film />}
          loading={loading}
          value={s ? `${count(s.library.movies + s.library.shows)} titles` : ''}
          hint={
            s
              ? `${count(s.library.movies)} movies · ${count(s.library.shows)} shows · ${count(s.library.episodes)} episodes`
              : undefined
          }
          href={routes.adminTitles}
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <NeedsAttention items={attention} ready={attentionReady} className="lg:col-span-2" />
        <Panel
          title="Storage"
          description="Media files in your libraries"
          actions={
            <Button asChild variant="ghost" size="sm">
              <Link href={routes.adminLibraries}>Libraries</Link>
            </Button>
          }
        >
          {loading ? (
            <Skeleton className="h-16" />
          ) : s ? (
            <div className="grid gap-4">
              <div className="flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-lg bg-white/5 text-muted" aria-hidden="true">
                  <HardDrive className="size-5" />
                </span>
                <div>
                  <p className="font-display text-2xl font-extrabold text-fg">
                    {formatFileSize(s.library.totalSizeBytes) || '0 B'}
                  </p>
                  <p className="text-xs text-muted">{count(s.library.files)} files</p>
                </div>
              </div>
              <ul className="grid grid-cols-1 gap-3" aria-label="Libraries">
                {(libraries.data ?? []).map((library) => (
                  <li key={library.id} className="grid gap-1.5">
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <Link href={routes.adminLibrary(library.id)} className="focus-ring truncate rounded text-fg hover:underline">
                        {library.name}
                      </Link>
                      <span className="shrink-0 text-xs text-muted tabular-nums">
                        {library.scan.state === 'idle'
                          ? `${count(library.fileCount)} files · ${formatFileSize(library.totalSizeBytes) || '0 B'}`
                          : library.scan.state === 'queued'
                            ? 'Waiting to scan'
                            : 'Scanning'}
                      </span>
                    </div>
                    {library.scan.state !== 'idle' ? (
                      <ProgressBar value={library.scan.progress} label={`Scan of ${library.name}`} />
                    ) : (
                      <div className="h-1.5 rounded-full bg-white/[0.06]" aria-hidden="true">
                        <div
                          className="h-full rounded-full bg-primary/70"
                          style={{ width: `${Math.max(2, (library.totalSizeBytes / Math.max(1, s.library.totalSizeBytes)) * 100)}%` }}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {(libraries.data?.length ?? 0) === 0 && <p className="text-sm text-muted">No libraries yet.</p>}
            </div>
          ) : null}
        </Panel>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Subscribers by plan" description="Members with access right now">
          <div className="grid gap-6">
            <BarChart
              caption="Subscribers by plan"
              unit="Subscribers"
              loading={loading}
              data={(s?.subscriptions.byPlan ?? []).map((p) => ({ id: p.planId, label: p.name, value: p.count }))}
              empty="No plans yet."
            />
            {s && (
              <SegmentedBar
                caption="Subscriptions by status"
                segments={[
                  { id: 'active', label: 'Active', value: s.subscriptions.active, colorClass: 'bg-primary' },
                  { id: 'trialing', label: 'Free trial', value: s.subscriptions.trialing, colorClass: 'bg-secondary' },
                  { id: 'past_due', label: 'Payment overdue', value: s.subscriptions.pastDue, colorClass: 'bg-highlight' },
                ]}
              />
            )}
          </div>
        </Panel>
        <Panel
          title="Most watched this week"
          description={s ? `${count(s.plays.last7d)} plays in 7 days · ${count(s.plays.last24h)} in the last 24 hours` : 'Plays in the last 7 days'}
        >
          <BarChart
            caption="Most watched titles in the last 7 days"
            unit="Plays"
            loading={loading}
            data={(s?.topTitles ?? []).slice(0, 6).map((t) => ({
              id: t.titleId,
              label: t.title,
              value: t.plays,
              valueLabel: `${count(t.plays)} ${t.plays === 1 ? 'play' : 'plays'} · ${count(t.viewers)} ${t.viewers === 1 ? 'viewer' : 'viewers'}`,
              href: routes.adminTitle(t.titleId),
            }))}
            empty="Nothing was watched in the last 7 days."
          />
        </Panel>
      </div>

      <Panel
        title="Recent activity"
        description="Changes and sign-ins from the audit log"
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href={routes.adminAudit}>
              Audit log
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        }
        bodyClassName="px-0 pb-2"
      >
        {audit.isPending ? (
          <div className="grid gap-3 px-5 pb-3">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-9" />
            ))}
          </div>
        ) : audit.isError ? (
          <ErrorState size="sm" error={audit.error} onRetry={() => void audit.refetch()} />
        ) : (
          <ul className="divide-y divide-border">
            {flattenPages(audit.data)
              .slice(0, 8)
              .map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-fg">{auditActionLabel(entry.action)}</p>
                    <p className="truncate text-xs text-muted">
                      {entry.actor ? (entry.actor.displayName ?? entry.actor.email) : 'System'}
                      {entry.targetType ? ` · ${entry.targetType.replace(/_/g, ' ')}` : ''}
                    </p>
                  </div>
                  <time dateTime={entry.createdAt} className="text-xs text-subtle" title={new Date(entry.createdAt).toLocaleString('en')}>
                    {formatRelativeTime(entry.createdAt)}
                  </time>
                </li>
              ))}
            {flattenPages(audit.data).length === 0 && (
              <li className="px-5 py-6 text-center text-sm text-muted">No activity recorded yet.</li>
            )}
          </ul>
        )}
      </Panel>
    </AdminPage>
  );
}

function NeedsAttention({ items, ready, className }: { items: AttentionItem[]; ready: boolean; className?: string }) {
  return (
    <Panel
      id="needs-attention"
      title="Needs attention"
      description={ready && items.length === 0 ? undefined : 'Problems first, then setup steps that are still open'}
      className={className}
      bodyClassName="pt-4"
    >
      {!ready ? (
        <div className="grid gap-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex items-center gap-3 rounded-lg bg-success/8 p-4">
          <CircleCheck className="size-5 shrink-0 text-success" aria-hidden="true" />
          <p className="text-sm text-fg">Everything looks good. Nothing needs your attention.</p>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-2.5">
          {items.map((item) => (
            <li
              key={item.id}
              className={cn(
                'flex flex-col gap-3 rounded-lg border p-3.5 sm:flex-row sm:items-center',
                item.kind === 'problem' ? 'border-warning/25 bg-warning/[0.06]' : 'border-border bg-white/[0.02]',
              )}
            >
              <span
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-lg',
                  item.kind === 'problem' ? 'bg-warning/15 text-warning' : 'bg-primary/12 text-primary-hover',
                )}
                aria-hidden="true"
              >
                {item.kind === 'problem' ? <TriangleExclamationPoint className="size-4" /> : <Wrench className="size-4" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-fg">
                  {item.title}
                  {item.kind === 'setup' && (
                    <Badge variant="outline" size="sm">
                      Setup
                    </Badge>
                  )}
                </p>
                <p className="text-xs text-muted">{item.description}</p>
              </div>
              <Button asChild variant="secondary" size="sm" className="self-start sm:self-center">
                <Link href={item.href}>{item.actionLabel}</Link>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
