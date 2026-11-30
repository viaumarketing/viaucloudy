'use client';

import {
  formatFileSize,
  formatRelativeTime,
  queryKeys,
  useDeleteLibrary,
  useScanLibrary,
} from '@viaucloudy/app-core';
import { useQueryClient } from '@tanstack/react-query';
import type { Library, ScanStatus } from '@viaucloudy/contracts';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  Badge,
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useToast,
} from '@/components/ui';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { PathText, ProgressBar } from '../admin-ui';
import { formatElapsed } from '../format';
import { adminTitlesHref } from '../links';

/** When the follow-up refreshes run after a scan finished (ms). */
export const METADATA_CATCH_UP_MS = [4_000, 12_000] as const;

/**
 * A finished scan queues a metadata lookup per new title, which completes a few seconds later and changes the
 * "unmatched titles" counts, the titles table and the dashboard. Refresh them again shortly after a scan ends so
 * the page does not keep showing the counts from the moment the scan finished.
 */
export function useMetadataCatchUp(scanning: boolean) {
  const queryClient = useQueryClient();
  const was = useRef(scanning);
  useEffect(() => {
    const finished = was.current && !scanning;
    was.current = scanning;
    if (!finished) return;
    const timers = METADATA_CATCH_UP_MS.map((ms) =>
      setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.admin.librariesAll() });
        void queryClient.invalidateQueries({ queryKey: queryKeys.admin.titlesAll() });
        void queryClient.invalidateQueries({ queryKey: queryKeys.admin.stats() });
      }, ms),
    );
    return () => timers.forEach(clearTimeout);
  }, [scanning, queryClient]);
}

export const libraryTypeLabel = (type: Library['type']) => (type === 'movies' ? 'Movies' : 'TV Shows');

/** "Scanning 42% · /media/Movies/Inception (2010)" / "Waiting to scan" / "Last scan 3 hours ago". */
export function ScanState({ scan, library }: { scan: ScanStatus; library: Library }) {
  if (scan.state !== 'idle') {
    const pct = scan.progress === null ? null : Math.round(scan.progress * 100);
    return (
      <div className="grid grid-cols-1 gap-1.5">
        {/* Only the state is announced (not every percent or file name); the progress bar carries the value. */}
        <p className="flex items-center gap-2 text-sm font-medium text-fg" aria-live="polite">
          <RefreshCw className="size-3.5 animate-spin text-primary motion-reduce:animate-none" aria-hidden="true" />
          {scan.state === 'queued' ? 'Waiting to scan…' : pct === null ? 'Scanning folders…' : 'Scanning'}
          {scan.state === 'scanning' && pct !== null && <span aria-hidden="true">· {pct}%</span>}
        </p>
        <ProgressBar value={scan.state === 'queued' ? null : scan.progress} label={`Scan of ${library.name}`} />
        {scan.currentPath && (
          <PathText path={scan.currentPath} className="font-mono text-xs text-subtle" />
        )}
      </div>
    );
  }
  const completed = library.lastScanCompletedAt;
  const summary = scan.lastSummary;
  return (
    <div className="grid grid-cols-1 gap-1">
      <p className="text-sm text-muted">
        {completed ? (
          <>
            Last scan{' '}
            <time dateTime={completed} title={new Date(completed).toLocaleString('en')}>
              {formatRelativeTime(completed)}
            </time>
          </>
        ) : (
          'Not scanned yet'
        )}
        {summary && summary.errors > 0 && (
          <Badge variant="danger" size="sm" className="ml-2">
            {summary.errors} {summary.errors === 1 ? 'error' : 'errors'}
          </Badge>
        )}
      </p>
      {summary && (
        <p className="text-xs text-subtle">
          {summary.filesSeen} files seen · {summary.filesAdded} added · {summary.filesUpdated} updated ·{' '}
          {summary.filesMissing} missing · {summary.titlesAdded} new titles · took {formatElapsed(summary.durationMs)}
        </p>
      )}
    </div>
  );
}

/** Counts of a library as small facts (problem counts link to where they are fixed). */
export function libraryCounts(library: Library): Array<{ label: string; value: string; warn?: boolean; href?: string }> {
  return [
    { label: library.type === 'movies' ? 'Movies' : 'Shows', value: library.titleCount.toLocaleString('en') },
    { label: 'Files', value: library.fileCount.toLocaleString('en') },
    { label: 'Size', value: formatFileSize(library.totalSizeBytes) || '0 B' },
    {
      label: 'Unmatched files',
      value: library.unmatchedCount.toLocaleString('en'),
      warn: library.unmatchedCount > 0,
      href: library.unmatchedCount > 0 ? `${routes.adminLibraries}#unmatched-files` : undefined,
    },
    {
      label: 'Unmatched titles',
      value: library.unmatchedTitleCount.toLocaleString('en'),
      warn: library.unmatchedTitleCount > 0,
      href: library.unmatchedTitleCount > 0 ? adminTitlesHref({ libraryId: library.id, status: 'unmatched' }) : undefined,
    },
    { label: 'Missing files', value: library.missingCount.toLocaleString('en'), warn: library.missingCount > 0 },
  ];
}

/** "Scan" split button: a normal scan, or a full rescan that probes every file again. */
export function ScanButton({ library, size = 'sm' }: { library: Library; size?: 'sm' | 'md' }) {
  const scan = useScanLibrary();
  const { success, error } = useToast();
  const busy = library.scan.state !== 'idle';
  const run = (full: boolean) =>
    scan.mutate(
      { id: library.id, full },
      {
        onSuccess: () =>
          success(full ? `Full rescan of ${library.name} started` : `Scan of ${library.name} started`),
        onError: (err) => error('The scan did not start', describeError(err).message),
      },
    );
  return (
    <div className="inline-flex">
      <Button
        size={size}
        variant="secondary"
        className="rounded-r-none"
        loading={scan.isPending}
        disabled={busy || !library.isEnabled}
        leftIcon={<RefreshCw aria-hidden="true" />}
        onClick={() => run(false)}
        aria-label={`Scan ${library.name}`}
      >
        {busy ? 'Scanning' : 'Scan'}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size={size}
            variant="secondary"
            className="rounded-l-none border-l border-white/10 px-2"
            disabled={busy || scan.isPending || !library.isEnabled}
            aria-label={`More scan options for ${library.name}`}
          >
            <ChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => run(false)}>Scan for changes</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(true)}>Full rescan (probe every file again)</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Delete with confirmation. Files on disk are never touched. */
export function DeleteLibraryButton({
  library,
  onDeleted,
  size = 'sm',
}: {
  library: Library;
  onDeleted?: () => void;
  size?: 'sm' | 'md';
}) {
  const [open, setOpen] = useState(false);
  const remove = useDeleteLibrary();
  const { success, error } = useToast();
  return (
    <>
      <Button size={size} variant="ghost" className="text-danger hover:text-danger" onClick={() => setOpen(true)}>
        Delete
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Delete ${library.name}?`}
        description={`Its ${library.titleCount.toLocaleString('en')} titles disappear from the catalog, with their watch progress. The files on your NAS are not touched; add the folder again to bring them back.`}
        confirmLabel="Delete library"
        variant="danger"
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(library.id, {
            onSuccess: () => {
              setOpen(false);
              success(`${library.name} deleted`);
              onDeleted?.();
            },
            onError: (err) => {
              setOpen(false);
              error('The library was not deleted', describeError(err).message);
            },
          })
        }
      />
    </>
  );
}
