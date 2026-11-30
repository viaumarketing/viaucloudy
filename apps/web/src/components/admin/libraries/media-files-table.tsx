'use client';

import {
  flattenPages,
  formatEpisodeCode,
  formatFileSize,
  useDebouncedValue,
  useIgnoreMediaFile,
  useMediaFiles,
} from '@viaucloudy/app-core';
import type { AdminMediaFile, MediaFileStatusFilter } from '@viaucloudy/contracts';
import { FileVideo, Search } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import {
  Badge,
  Button,
  DataTable,
  ErrorState,
  FormField,
  Input,
  LoadMore,
  Select,
  useToast,
  type DataTableColumn,
} from '@/components/ui';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { PathText, StatusBadge, Toolbar } from '../admin-ui';
import { fileStatusStyle, formatCodec, resolutionLabel } from '../format';
import { AssignFileDialog } from './assign-file-dialog';

export const FILE_STATUS_OPTIONS: ReadonlyArray<{ value: MediaFileStatusFilter; label: string }> = [
  { value: 'all', label: 'All files' },
  { value: 'unmatched', label: 'Unmatched' },
  { value: 'matched', label: 'Matched' },
  { value: 'missing', label: 'Missing' },
  { value: 'probe_failed', label: 'Probe failed' },
  { value: 'ignored', label: 'Ignored' },
];

const splitPath = (path: string) => {
  const i = path.lastIndexOf('/');
  return { name: path.slice(i + 1), folder: i > 0 ? path.slice(0, i) : '/' };
};

/** What the scanner read from the name ("Inception (2010)", "Show S1:E3") and why it could not place it. */
function parsedSummary(file: AdminMediaFile): string {
  const p = file.parsed;
  if (p.kind === 'episode' && p.showTitle) {
    const code =
      p.seasonNumber != null && p.episodeNumbers?.[0] != null ? ` ${formatEpisodeCode(p.seasonNumber, p.episodeNumbers[0])}` : '';
    return `${p.showTitle}${code}`;
  }
  if (p.title) return `${p.title}${p.year ? ` (${p.year})` : ''}`;
  return 'Not recognised';
}

/**
 * Media files of a library (or of all libraries) with status filter, path search, manual assign and ignore.
 * `fixedStatus` hides the status filter (e.g. the "Unmatched files" panel).
 */
export function MediaFilesTable({
  libraryId,
  libraryNames,
  fixedStatus,
  caption,
  emptyText,
}: {
  libraryId?: string;
  /** id → name, to show the library column when listing several libraries. */
  libraryNames?: Record<string, string>;
  fixedStatus?: MediaFileStatusFilter;
  caption: string;
  emptyText: string;
}) {
  const [status, setStatus] = useState<MediaFileStatusFilter>(fixedStatus ?? 'all');
  const [query, setQuery] = useState('');
  const q = useDebouncedValue(query.trim(), 300);
  const files = useMediaFiles({ status: fixedStatus ?? status, libraryId, q: q || undefined, limit: 50 });
  const ignore = useIgnoreMediaFile();
  const { success, error: toastError } = useToast();
  const [assigning, setAssigning] = useState<AdminMediaFile | null>(null);
  const rows = flattenPages(files.data);

  const columns: Array<DataTableColumn<AdminMediaFile>> = [
    {
      id: 'file',
      header: 'File',
      rowHeader: true,
      cell: (file) => {
        const { name, folder } = splitPath(file.path);
        return (
          <div className="min-w-0 max-w-[28rem]">
            <p className="truncate font-medium text-fg" title={file.path}>
              {name}
            </p>
            <PathText path={folder} className="font-mono text-xs font-normal text-subtle" />
          </div>
        );
      },
    },
    ...(libraryNames
      ? [
          {
            id: 'library',
            header: 'Library',
            className: 'hidden lg:table-cell',
            cell: (file: AdminMediaFile) => <span className="text-muted">{libraryNames[file.libraryId] ?? '—'}</span>,
          },
        ]
      : []),
    {
      id: 'status',
      header: 'Status',
      cell: (file) => (
        <div className="flex flex-wrap gap-1">
          <StatusBadge status={fileStatusStyle(file.matchStatus)} />
          {file.isMissing && (
            <Badge variant="danger" size="sm">
              Missing
            </Badge>
          )}
          {file.probeError && (
            <Badge variant="danger" size="sm" title={file.probeError}>
              Probe failed
            </Badge>
          )}
        </div>
      ),
    },
    {
      id: 'parsed',
      header: 'Recognised as',
      className: 'hidden md:table-cell',
      cell: (file) => (
        <div className="min-w-0 max-w-64">
          {file.title ? (
            <Link href={routes.adminTitle(file.title.id)} className="focus-ring rounded text-fg hover:underline">
              {file.title.title}
              {file.episode ? ` · ${formatEpisodeCode(file.episode.seasonNumber, file.episode.episodeNumber)}` : ''}
            </Link>
          ) : (
            <p className="text-fg">{parsedSummary(file)}</p>
          )}
          {file.parsed.reason && !file.title && <p className="truncate text-xs text-muted">{file.parsed.reason}</p>}
          {file.probeError && <p className="truncate text-xs text-danger">{file.probeError}</p>}
        </div>
      ),
    },
    {
      id: 'video',
      header: 'Video',
      className: 'hidden xl:table-cell',
      cell: (file) => (
        <span className="whitespace-nowrap text-muted">
          {file.videoCodec ? `${formatCodec(file.videoCodec)} · ${resolutionLabel(file.height, file.width) ?? '—'}` : '—'}
        </span>
      ),
    },
    {
      id: 'size',
      header: 'Size',
      align: 'right',
      className: 'hidden sm:table-cell',
      cell: (file) => <span className="whitespace-nowrap text-muted tabular-nums">{formatFileSize(file.sizeBytes)}</span>,
    },
    {
      id: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      cell: (file) => {
        const { name } = splitPath(file.path);
        return (
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="secondary" onClick={() => setAssigning(file)} aria-label={`Assign ${name}`}>
              Assign
            </Button>
            {file.matchStatus !== 'ignored' && file.matchStatus !== 'matched' && (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Ignore ${name}`}
                loading={ignore.isPending && ignore.variables === file.id}
                onClick={() =>
                  ignore.mutate(file.id, {
                    onSuccess: () => success('File ignored', `${name} is skipped by future scans.`),
                    onError: (err) => toastError('The file was not ignored', describeError(err).message),
                  })
                }
              >
                Ignore
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="grid gap-4">
      <Toolbar>
        <FormField label="Search files" hideLabel className="w-full sm:w-72">
          <Input
            type="search"
            size="sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by file or folder name"
            startAdornment={<Search aria-hidden="true" />}
          />
        </FormField>
        {!fixedStatus && (
          <FormField label="Status" hideLabel className="w-44">
            <Select size="sm" aria-label="File status" value={status} onValueChange={setStatus} options={FILE_STATUS_OPTIONS} />
          </FormField>
        )}
      </Toolbar>
      {files.isError && rows.length === 0 ? (
        <ErrorState size="sm" error={files.error} onRetry={() => void files.refetch()} />
      ) : (
        <DataTable
          caption={caption}
          columns={columns}
          data={rows}
          rowKey={(f) => f.id}
          loading={files.isPending}
          empty={
            <span className="inline-flex flex-col items-center gap-2">
              <FileVideo className="size-6 text-subtle" aria-hidden="true" />
              {q ? `No files match “${q}”.` : emptyText}
            </span>
          }
        />
      )}
      <LoadMore hasMore={!!files.hasNextPage} loading={files.isFetchingNextPage} onLoadMore={() => void files.fetchNextPage()} />
      <AssignFileDialog file={assigning} onOpenChange={(open) => !open && setAssigning(null)} />
    </div>
  );
}
