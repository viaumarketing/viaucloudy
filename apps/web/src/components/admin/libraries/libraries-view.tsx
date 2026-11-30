'use client';

import { useLibraries, useScanAllLibraries } from '@viaucloudy/app-core';
import type { Library } from '@viaucloudy/contracts';
import { Clapperboard, Eye, Folder, Plus, RefreshCw, Tv } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, EmptyState, ErrorState, Skeleton, useToast } from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { AdminPage, Panel, PathText } from '../admin-ui';
import { formatScanInterval } from '../format';
import { LibraryDialog } from './library-dialog';
import {
  DeleteLibraryButton,
  libraryCounts,
  libraryTypeLabel,
  ScanButton,
  ScanState,
  useMetadataCatchUp,
} from './library-parts';
import { MediaFilesTable } from './media-files-table';

/** Admin → Libraries: every library with counts and live scan status, Add library, Scan all, unmatched files. */
export function LibrariesView() {
  const libraries = useLibraries();
  const brandName = useBrandName();
  const scanAll = useScanAllLibraries();
  const { success, error } = useToast();
  const pathname = usePathname();
  const params = useSearchParams();
  const [dialog, setDialog] = useState<{ library: Library | null } | null>(null);

  // `?add=1` (from the dashboard's setup steps) opens Add library once.
  useEffect(() => {
    if (params.get('add') === '1') {
      setDialog({ library: null });
      window.history.replaceState(window.history.state, '', pathname);
    }
  }, [params, pathname]);

  const list = libraries.data ?? [];
  const names = useMemo(() => Object.fromEntries(list.map((l) => [l.id, l.name])), [list]);
  const anyScanning = list.some((l) => l.scan.state !== 'idle');
  const unmatched = list.reduce((sum, l) => sum + l.unmatchedCount, 0);
  useMetadataCatchUp(anyScanning);

  // `#unmatched-files` (dashboard "Review files", the unmatched count of a card): the panel only exists once the
  // libraries have loaded, after the browser tried to scroll to it, so scroll once it is there.
  const scrolledToHash = useRef(false);
  useEffect(() => {
    if (scrolledToHash.current || list.length === 0 || window.location.hash !== '#unmatched-files') return;
    scrolledToHash.current = true;
    document.getElementById('unmatched-files')?.scrollIntoView({ block: 'start' });
  }, [list.length]);

  return (
    <AdminPage
      title="Libraries"
      description={`The movie and TV folders ${brandName} scans. New files are picked up automatically when Watch for changes is on.`}
      actions={
        <>
          <Button
            variant="secondary"
            leftIcon={<RefreshCw aria-hidden="true" />}
            loading={scanAll.isPending}
            disabled={list.length === 0 || anyScanning}
            onClick={() =>
              scanAll.mutate(undefined, {
                onSuccess: () => success('Scanning all libraries'),
                onError: (err) => error('The scan did not start', describeError(err).message),
              })
            }
          >
            Scan all
          </Button>
          <Button leftIcon={<Plus aria-hidden="true" />} onClick={() => setDialog({ library: null })}>
            Add library
          </Button>
        </>
      }
    >
      {libraries.isPending ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {Array.from({ length: 2 }, (_, i) => (
            <Skeleton key={i} className="h-64 rounded-xl" />
          ))}
        </div>
      ) : libraries.isError && list.length === 0 ? (
        <ErrorState error={libraries.error} onRetry={() => void libraries.refetch()} retrying={libraries.isFetching} />
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong">
          <EmptyState
            icon={<Folder aria-hidden="true" />}
            title="No libraries yet"
            description={`Add a library for your movies and one for your TV shows. Inside ${brandName} your NAS media folder is /media.`}
            action={
              <Button leftIcon={<Plus aria-hidden="true" />} onClick={() => setDialog({ library: null })}>
                Add library
              </Button>
            }
          />
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2" aria-label="Libraries">
          {list.map((library) => (
            <li key={library.id}>
              <LibraryCard library={library} onEdit={() => setDialog({ library })} />
            </li>
          ))}
        </ul>
      )}

      {list.length > 0 && (
        <Panel
          id="unmatched-files"
          className="scroll-mt-20"
          title="Unmatched files"
          description={
            unmatched > 0
              ? 'Files the scanner could not place. Assign each to its title, ignore it, or rename it and scan again.'
              : 'Files the scanner could not place appear here.'
          }
          bodyClassName="pt-4"
        >
          <MediaFilesTable
            fixedStatus="unmatched"
            libraryNames={names}
            caption="Unmatched files"
            emptyText="Every file has been placed."
          />
        </Panel>
      )}

      <LibraryDialog
        open={dialog !== null}
        library={dialog?.library ?? null}
        onOpenChange={(open) => !open && setDialog(null)}
      />
    </AdminPage>
  );
}

function LibraryCard({ library, onEdit }: { library: Library; onEdit: () => void }) {
  const TypeIcon = library.type === 'movies' ? Clapperboard : Tv;
  return (
    <article
      aria-labelledby={`library-${library.id}`}
      className={cn('flex h-full flex-col gap-4 rounded-xl border border-border bg-surface p-5', !library.isEnabled && 'opacity-80')}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary-hover" aria-hidden="true">
          <TypeIcon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={`library-${library.id}`} className="font-display text-lg font-bold text-fg">
            <Link href={routes.adminLibrary(library.id)} className="focus-ring rounded hover:underline">
              {library.name}
            </Link>
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" size="sm">
              {libraryTypeLabel(library.type)}
            </Badge>
            {!library.isEnabled && (
              <Badge variant="warning" size="sm">
                Disabled
              </Badge>
            )}
            {library.watchForChanges && (
              <Badge variant="neutral" size="sm">
                <Eye aria-hidden="true" />
                Watching for changes
              </Badge>
            )}
            <span className="text-xs text-subtle">{formatScanInterval(library.scanIntervalMinutes)}</span>
          </div>
        </div>
      </div>

      <ul className="grid grid-cols-1 gap-1" aria-label="Folders">
        {library.paths.map((path) => (
          <li key={path} className="flex min-w-0 items-center gap-2 font-mono text-xs text-muted">
            <Folder className="size-3.5 shrink-0 text-subtle" aria-hidden="true" />
            <PathText path={path} />
          </li>
        ))}
      </ul>

      <dl className="grid grid-cols-3 gap-3 rounded-lg bg-white/[0.03] p-3">
        {libraryCounts(library).map((item) => (
          <div key={item.label} className="min-w-0">
            <dt className="truncate text-[0.6875rem] font-medium text-subtle uppercase">{item.label}</dt>
            <dd className={cn('text-sm font-semibold tabular-nums', item.warn ? 'text-warning' : 'text-fg')}>
              {item.href ? (
                <Link
                  href={item.href}
                  className="focus-ring rounded underline underline-offset-4 hover:text-fg"
                  aria-label={`${item.value} ${item.label.toLowerCase()} in ${library.name}: review`}
                >
                  {item.value}
                </Link>
              ) : (
                item.value
              )}
            </dd>
          </div>
        ))}
      </dl>

      <ScanState scan={library.scan} library={library} />

      <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border pt-4">
        <ScanButton library={library} />
        <Button size="sm" variant="ghost" onClick={onEdit} aria-label={`Edit ${library.name}`}>
          Edit
        </Button>
        <Button asChild size="sm" variant="ghost">
          <Link href={routes.adminLibrary(library.id)} aria-label={`Files of ${library.name}`}>
            Files
          </Link>
        </Button>
        <span className="ml-auto">
          <DeleteLibraryButton library={library} />
        </span>
      </div>
    </article>
  );
}
