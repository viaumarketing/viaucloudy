'use client';

import { useFolderBrowser } from '@viaucloudy/app-core';
import { ArrowUp, ChevronRight, Folder, FolderOpen, HardDrive } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Skeleton,
} from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { describeError } from '@/lib/errors';
import { PathText } from '../admin-ui';

const BROWSE_ERRORS = {
  forbidden: 'That folder is outside the media folders the server may read (MEDIA_ROOTS).',
  not_found: 'That folder does not exist any more.',
  validation_failed: 'That is not a folder.',
};

/** Long paths keep their end (the folder you are in): "…/media/Movies/Action". */
export const shortenPath = (path: string, max = 52): string =>
  path.length <= max ? path : `…${path.slice(path.length - max + 1)}`;

/**
 * Video files directly inside a folder (the API does not count sub-folders): a "Movies" folder holding one
 * folder per movie has none of its own, which is not the same as having no videos.
 */
export const videoCount = (n: number) =>
  n === 0 ? 'No videos directly inside' : `${n.toLocaleString('en')} ${n === 1 ? 'video' : 'videos'}`;

/**
 * Folder picker for library folders (GET /admin/fs/browse): starts at the media roots, opens folders, goes up,
 * and returns the chosen absolute path. Only folders inside MEDIA_ROOTS are listed by the server.
 */
export function FolderBrowserDialog({
  open,
  onOpenChange,
  onSelect,
  initialPath = null,
  exclude = [],
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (path: string) => void;
  initialPath?: string | null;
  /** Folders already chosen (shown as such, cannot be chosen twice). */
  exclude?: readonly string[];
}) {
  const brandName = useBrandName();
  const [path, setPath] = useState<string | null>(initialPath);
  useEffect(() => {
    if (open) setPath(initialPath);
  }, [open, initialPath]);
  const browse = useFolderBrowser(path, { enabled: open, retry: false });
  const data = browse.data;
  // keepPreviousData: while the next folder loads the previous listing stays (dimmed).
  const stale = browse.isPlaceholderData;
  const current = data?.path ?? null;
  const alreadyChosen = current !== null && exclude.includes(current);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="flex flex-col">
        <DialogHeader>
          <DialogTitle>Choose a folder</DialogTitle>
          <DialogDescription>
            Your NAS media folder is called <code className="font-mono text-fg">/media</code> inside {brandName}.
            Open the folder that holds your movies or shows, then choose it.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2 rounded-lg border border-border bg-white/[0.03] px-3 py-2">
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<ArrowUp aria-hidden="true" />}
            disabled={current === null}
            onClick={() => setPath(data?.parent ?? null)}
          >
            Up
          </Button>
          <p className="min-w-0 flex-1 font-mono text-sm text-fg" aria-live="polite">
            {current ? <PathText path={current} /> : 'Media folders'}
          </p>
        </div>

        <div
          className="mt-3 h-72 overflow-y-auto rounded-lg border border-border"
          aria-busy={browse.isFetching || undefined}
        >
          {browse.isPending ? (
            <div className="grid gap-2 p-3">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          ) : browse.isError && !data ? (
            <div className="grid gap-3 p-4">
              <Alert variant="danger" title="This folder cannot be opened">
                {describeError(browse.error, BROWSE_ERRORS).message}
              </Alert>
              <Button variant="secondary" size="sm" className="w-fit" onClick={() => setPath(null)}>
                Back to the media folders
              </Button>
            </div>
          ) : data && data.entries.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted">
              {data.path === null
                ? 'No media folders are available. Check MEDIA_ROOTS and the volume mounts of the server.'
                : 'This folder has no sub-folders.'}
            </p>
          ) : (
            <ul className={stale ? 'opacity-60' : undefined} aria-label={current ? `Folders in ${current}` : 'Media folders'}>
              {data?.entries.map((entry) => {
                const chosen = exclude.includes(entry.path);
                return (
                  <li key={entry.path} className="border-b border-border last:border-0">
                    <button
                      type="button"
                      onClick={() => setPath(entry.path)}
                      className="focus-ring flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-white/[0.04]"
                    >
                      {data.path === null ? (
                        <HardDrive className="size-4.5 shrink-0 text-primary-hover" aria-hidden="true" />
                      ) : (
                        <Folder className="size-4.5 shrink-0 text-primary-hover" aria-hidden="true" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-fg">
                          {data.path === null ? entry.path : entry.name}
                        </span>
                        <span className="block text-xs text-muted">
                          {videoCount(entry.mediaFileCount)}
                          {chosen ? ' · already chosen' : ''}
                        </span>
                      </span>
                      <ChevronRight className="size-4 text-subtle" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {data?.path && (
          <p className="mt-3 flex items-center gap-2 text-sm text-muted">
            <FolderOpen className="size-4 text-subtle" aria-hidden="true" />
            {data.mediaFileCount === 0
              ? 'No videos directly in this folder'
              : `${videoCount(data.mediaFileCount)} directly in this folder`}
          </p>
        )}

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
          <Button
            disabled={current === null || alreadyChosen || stale}
            onClick={() => {
              if (current === null) return;
              onSelect(current);
              onOpenChange(false);
            }}
          >
            {alreadyChosen ? 'Already chosen' : 'Choose this folder'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
