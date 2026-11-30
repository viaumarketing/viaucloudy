'use client';

import {
  formatPlatform,
  formatPlaybackTime,
  formatRelativeTime,
  useAdminSessions,
  useAdminStopSession,
} from '@viaucloudy/app-core';
import type { AdminActiveSession } from '@viaucloudy/contracts';
import { Cpu, Gauge, MonitorPlay, Pause, Play, Square } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Skeleton, useToast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { AdminPage, ProgressBar } from '../admin-ui';
import { formatCodec, formatHwAccel, formatPlaybackMethod, formatSpeed } from '../format';

const POLL_MS = 5_000;

const METHOD_VARIANT = { direct_play: 'success', direct_stream: 'info', transcode: 'warning' } as const;

/** Admin → Now playing: live streams, refreshed every 5 seconds, with how each one is delivered. */
export function SessionsView() {
  const sessions = useAdminSessions({ refetchInterval: POLL_MS, refetchIntervalInBackground: false });
  const stop = useAdminStopSession();
  const { success, error } = useToast();
  const [stopping, setStopping] = useState<AdminActiveSession | null>(null);
  const list = sessions.data ?? [];
  const transcoding = list.filter((s) => s.method === 'transcode').length;

  return (
    <AdminPage
      title="Now playing"
      description="Who is watching what right now, and whether each stream plays directly or is converted (transcoded)."
      meta={
        // Not a live region: the time changes every 5 seconds and would be read out each time.
        <span className="flex items-center gap-2 text-xs text-muted">
          <span className="relative flex size-2" aria-hidden="true">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60 motion-reduce:animate-none" />
            <span className="relative inline-flex size-2 rounded-full bg-success" />
          </span>
          Live · updates every 5 seconds
          {sessions.dataUpdatedAt > 0 && ` · last update ${new Date(sessions.dataUpdatedAt).toLocaleTimeString('en')}`}
        </span>
      }
    >
      {sessions.isPending ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-48 rounded-xl" />
          <Skeleton className="h-48 rounded-xl" />
        </div>
      ) : sessions.isError && list.length === 0 ? (
        <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong">
          <EmptyState
            icon={<MonitorPlay aria-hidden="true" />}
            title="Nobody is watching right now"
            description="Streams appear here within a few seconds of starting."
          />
        </div>
      ) : (
        <>
          <p className="text-sm text-muted" aria-live="polite">
            <span className="font-semibold text-fg">{list.length}</span> {list.length === 1 ? 'stream' : 'streams'} ·{' '}
            <span className="font-semibold text-fg">{transcoding}</span> transcoding
          </p>
          <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2" aria-label="Live streams">
            {list.map((s) => (
              <li key={s.id}>
                <SessionCard session={s} onStop={() => setStopping(s)} />
              </li>
            ))}
          </ul>
        </>
      )}
      <ConfirmDialog
        open={stopping !== null}
        onOpenChange={(open) => !open && setStopping(null)}
        title="Stop this stream?"
        description={
          stopping
            ? `${stopping.profileName} (${stopping.userEmail}) stops watching ${stopping.titleName} within a few seconds. Their player says the server owner stopped the stream; they can resume later.`
            : undefined
        }
        confirmLabel="Stop stream"
        variant="danger"
        loading={stop.isPending}
        onConfirm={() => {
          const target = stopping;
          if (!target) return;
          stop.mutate(target.id, {
            onSuccess: () => {
              setStopping(null);
              success('Stream stopped', `${target.titleName} on ${target.deviceName ?? formatPlatform(target.platform ?? 'web')}`);
            },
            onError: (err) => {
              setStopping(null);
              error('The stream was not stopped', describeError(err, { not_found: 'That stream had already ended.' }).message);
            },
          });
        }}
      />
    </AdminPage>
  );
}

function SessionCard({ session: s, onStop }: { session: AdminActiveSession; onStop: () => void }) {
  const progress = s.durationMs ? Math.min(1, s.positionMs / s.durationMs) : null;
  const slow = s.transcode?.speed != null && s.transcode.speed < 1;
  const device = s.deviceName ?? formatPlatform(s.platform ?? 'web');
  return (
    <article aria-label={`${s.titleName} watched by ${s.profileName}`} className="flex h-full flex-col gap-4 rounded-xl border border-border bg-surface p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate font-display text-lg font-bold text-fg">
            <Link href={routes.adminTitle(s.titleId)} className="focus-ring rounded hover:underline">
              {s.titleName}
            </Link>
          </h2>
          {s.episodeLabel && <p className="truncate text-sm text-muted">{s.episodeLabel}</p>}
        </div>
        <Badge variant={s.state === 'playing' ? 'success' : 'neutral'} size="sm">
          {s.state === 'paused' ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          {s.state === 'playing' ? 'Playing' : s.state === 'paused' ? 'Paused' : s.state === 'buffering' ? 'Buffering' : 'Starting'}
        </Badge>
      </div>

      <div className="grid gap-1.5">
        <ProgressBar value={progress} label={`Progress of ${s.titleName}`} />
        <p className="flex justify-between text-xs text-muted tabular-nums">
          <span>{formatPlaybackTime(s.positionMs)}</span>
          <span>{s.durationMs ? formatPlaybackTime(s.durationMs) : '—'}</span>
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <div className="min-w-0">
          <dt className="text-xs text-subtle">Viewer</dt>
          <dd className="truncate text-fg">
            <Link href={routes.adminUser(s.userId)} className="focus-ring rounded hover:underline">
              {s.profileName}
            </Link>
            <span className="block truncate text-xs text-muted">{s.userEmail}</span>
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-subtle">Device</dt>
          <dd className="truncate text-fg">
            {device}
            <span className="block truncate text-xs text-muted">
              {s.platform ? formatPlatform(s.platform) : ''}
              {s.ip ? ` · ${s.ip}` : ''}
            </span>
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-subtle">Method</dt>
          <dd className="flex flex-wrap items-center gap-1.5">
            <Badge variant={METHOD_VARIANT[s.method]} size="sm">
              {formatPlaybackMethod(s.method)}
            </Badge>
            {s.quality && <span className="text-xs text-muted">{s.quality}</span>}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-subtle">Started</dt>
          <dd className="text-fg">{formatRelativeTime(s.startedAt)}</dd>
        </div>
      </dl>

      {s.method === 'transcode' && (
        <div className="grid grid-cols-2 gap-3 rounded-lg bg-white/[0.03] p-3 text-sm sm:grid-cols-3">
          <div>
            <p className="flex items-center gap-1 text-xs text-subtle">
              <Cpu className="size-3.5" aria-hidden="true" />
              Hardware acceleration
            </p>
            <p className="font-medium text-fg">{formatHwAccel(s.transcode?.hwAccel)}</p>
          </div>
          <div>
            <p className="flex items-center gap-1 text-xs text-subtle">
              <Gauge className="size-3.5" aria-hidden="true" />
              Speed
            </p>
            <p className={cn('font-medium tabular-nums', slow ? 'text-warning' : 'text-fg')}>
              {formatSpeed(s.transcode?.speed)}
              {slow && <span className="ml-1 text-xs font-normal">slower than real time</span>}
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <p className="text-xs text-subtle">Output</p>
            <p className="font-medium text-fg">
              {formatCodec(s.transcode?.videoCodec)} / {formatCodec(s.transcode?.audioCodec)}
            </p>
          </div>
        </div>
      )}

      <div className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-4">
        <p className="text-xs text-subtle">Last heartbeat {formatRelativeTime(s.lastHeartbeatAt)}</p>
        <Button size="sm" variant="secondary" leftIcon={<Square aria-hidden="true" />} onClick={onStop}>
          Stop
        </Button>
      </div>
    </article>
  );
}
