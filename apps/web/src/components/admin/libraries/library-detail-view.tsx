'use client';

import { formatDate, useLibrary, useRefreshAllMetadata } from '@viaucloudy/app-core';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, useToast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { AdminPage, DetailLoadError, Facts, Panel, PanelSkeleton } from '../admin-ui';
import { formatScanInterval } from '../format';
import { adminTitlesHref } from '../links';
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
import { useDocumentTitle } from '@/components/catalog/use-document-title';

/** One library: scan status and last result, settings, and every file with status filters. */
export function LibraryDetailView({ libraryId }: { libraryId: string }) {
  const library = useLibrary(libraryId);
  const refreshAll = useRefreshAllMetadata();
  const router = useRouter();
  const { success, error } = useToast();
  const [editing, setEditing] = useState(false);
  const back = { href: routes.adminLibraries, label: 'Libraries' };
  useDocumentTitle(library.data ? `${library.data.name} · Admin` : null);
  useMetadataCatchUp(!!library.data && library.data.scan.state !== 'idle');

  if (library.isPending) {
    return (
      <AdminPage title="Library" back={back}>
        <PanelSkeleton rows={3} />
        <PanelSkeleton rows={6} />
      </AdminPage>
    );
  }
  if (library.isError || !library.data) {
    return (
      <AdminPage title="Library" back={back}>
        <DetailLoadError
          error={library.error}
          noun="library"
          back={back}
          onRetry={() => void library.refetch()}
          retrying={library.isFetching}
        />
      </AdminPage>
    );
  }
  const lib = library.data;
  return (
    <AdminPage
      title={lib.name}
      back={back}
      meta={
        <>
          <Badge variant="outline">{libraryTypeLabel(lib.type)}</Badge>
          {!lib.isEnabled && <Badge variant="warning">Disabled</Badge>}
        </>
      }
      actions={
        <>
          <ScanButton library={lib} size="md" />
          <Button variant="secondary" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <DeleteLibraryButton library={lib} size="md" onDeleted={() => router.push(routes.adminLibraries)} />
        </>
      }
    >
      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title="Scan" className="lg:col-span-2">
          <div className="grid gap-5">
            <ScanState scan={lib.scan} library={lib} />
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {libraryCounts(lib).map((item) => (
                <div key={item.label} className="rounded-lg bg-white/[0.03] p-3">
                  <dt className="text-xs font-medium text-subtle">{item.label}</dt>
                  <dd className={cn('mt-0.5 text-lg font-bold tabular-nums', item.warn ? 'text-warning' : 'text-fg')}>
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
            {lib.unmatchedTitleCount > 0 && (
              <p className="text-sm text-muted">
                {lib.unmatchedTitleCount} {lib.unmatchedTitleCount === 1 ? 'title has' : 'titles have'} no metadata match.{' '}
                <Link
                  href={adminTitlesHref({ libraryId: lib.id, status: 'unmatched' })}
                  className="focus-ring rounded font-medium text-primary-hover underline-offset-4 hover:underline"
                >
                  Fix match
                </Link>
              </p>
            )}
          </div>
        </Panel>
        <Panel title="Settings">
          <Facts
            className="sm:grid-cols-1"
            items={[
              { label: 'Folders', value: <span className="font-mono text-xs whitespace-pre-line">{lib.paths.join('\n')}</span> },
              { label: 'Metadata provider', value: lib.metadataProvider === 'tvdb' ? 'TheTVDB' : 'TMDB' },
              { label: 'Language · country', value: `${lib.language} · ${lib.country}` },
              { label: 'Scan interval', value: formatScanInterval(lib.scanIntervalMinutes) },
              { label: 'Watch for changes', value: lib.watchForChanges ? 'On' : 'Off' },
              { label: 'Added', value: formatDate(lib.createdAt) },
            ]}
          />
          <Button
            variant="ghost"
            size="sm"
            className="mt-4 -ml-2"
            loading={refreshAll.isPending}
            onClick={() =>
              refreshAll.mutate(
                { libraryId: lib.id },
                {
                  onSuccess: (res) => success('Metadata refresh queued', `${res.queued} titles of ${lib.name} will be refreshed.`),
                  onError: (err) => error('The refresh did not start', describeError(err).message),
                },
              )
            }
          >
            Refresh metadata of this library
          </Button>
        </Panel>
      </div>

      <Panel title="Files" description="Every video file the scanner found in this library." bodyClassName="pt-4">
        <MediaFilesTable libraryId={lib.id} caption={`Files in ${lib.name}`} emptyText="No files found yet." />
      </Panel>

      <LibraryDialog open={editing} library={lib} onOpenChange={setEditing} />
    </AdminPage>
  );
}
