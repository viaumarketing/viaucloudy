'use client';

import { flattenPages, useAdminTitles, useAssignMediaFile, useDebouncedValue } from '@viaucloudy/app-core';
import type { AdminMediaFile, AdminTitle } from '@viaucloudy/contracts';
import { Check, Search } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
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
  FormField,
  Input,
  Skeleton,
  useToast,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { PosterThumb } from '../admin-ui';

const fileName = (path: string) => path.split('/').pop() ?? path;

/** Manual match of a media file to a movie, or to a show + season / episode (POST /admin/media-files/{id}/assign). */
export function AssignFileDialog({
  file,
  onOpenChange,
}: {
  file: AdminMediaFile | null;
  onOpenChange: (open: boolean) => void;
}) {
  const open = file !== null;
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<AdminTitle | null>(null);
  const [season, setSeason] = useState('');
  const [episode, setEpisode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const assign = useAssignMediaFile();
  const { success } = useToast();

  useEffect(() => {
    if (!file) return;
    setQuery(file.parsed.showTitle ?? file.parsed.title ?? '');
    setChosen(null);
    setSeason(file.parsed.seasonNumber != null ? String(file.parsed.seasonNumber) : '');
    setEpisode(file.parsed.episodeNumbers?.[0] != null ? String(file.parsed.episodeNumbers[0]) : '');
    setError(null);
  }, [file]);

  const q = useDebouncedValue(query.trim(), 250);
  const titles = useAdminTitles(
    { q: q || undefined, libraryId: file?.libraryId, limit: 20 },
    { enabled: open },
  );
  const results = flattenPages(titles.data);
  const isShow = chosen?.type === 'show';

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!file || !chosen) {
      setError('Choose the title this file belongs to.');
      return;
    }
    const seasonNumber = Number(season);
    const episodeNumber = Number(episode);
    if (isShow && (!/^\d+$/.test(season) || !/^\d+$/.test(episode))) {
      setError('Enter the season and episode number (use season 0 for specials).');
      return;
    }
    assign.mutate(
      {
        id: file.id,
        input: isShow ? { titleId: chosen.id, seasonNumber, episodeNumber } : { titleId: chosen.id },
      },
      {
        onSuccess: () => {
          success('File assigned', `${fileName(file.path)} now belongs to ${chosen.title}.`);
          onOpenChange(false);
        },
        onError: (err) => setError(describeError(err).message),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !assign.isPending && onOpenChange(next)}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Assign file</DialogTitle>
          <DialogDescription className="break-all">
            {file ? fileName(file.path) : ''}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="grid gap-4">
          {error && <Alert variant="danger">{error}</Alert>}
          <FormField label="Find the title in this library">
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Title name"
              startAdornment={<Search aria-hidden="true" />}
              autoComplete="off"
            />
          </FormField>
          <div className="max-h-64 overflow-y-auto rounded-lg border border-border" aria-busy={titles.isFetching || undefined}>
            {titles.isPending ? (
              <div className="grid gap-2 p-3">
                {Array.from({ length: 4 }, (_, i) => (
                  <Skeleton key={i} className="h-12" />
                ))}
              </div>
            ) : results.length === 0 ? (
              <p className="p-5 text-center text-sm text-muted">
                {q ? `No title in this library matches “${q}”.` : 'This library has no titles yet.'} Titles are created by
                scans; rename the file or folder and scan again to create a new one.
              </p>
            ) : (
              <ul aria-label="Titles">
                {results.map((title) => {
                  const selected = chosen?.id === title.id;
                  return (
                    <li key={title.id} className="border-b border-border last:border-0">
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setChosen(title)}
                        className={cn(
                          'focus-ring flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-white/[0.04]',
                          selected && 'bg-primary/10',
                        )}
                      >
                        <PosterThumb imageKey={title.images.poster} title={title.title} size="xs" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-fg">{title.title}</span>
                          <span className="block text-xs text-muted">
                            {title.type === 'show' ? 'TV show' : 'Movie'}
                            {title.year ? ` · ${title.year}` : ''}
                          </span>
                        </span>
                        {selected && <Check className="size-4 text-primary" aria-hidden="true" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {isShow && (
            <div className="grid grid-cols-2 gap-4">
              <FormField label="Season" required>
                <Input inputMode="numeric" value={season} onChange={(e) => setSeason(e.target.value.replace(/\D/g, ''))} />
              </FormField>
              <FormField label="Episode" required>
                <Input inputMode="numeric" value={episode} onChange={(e) => setEpisode(e.target.value.replace(/\D/g, ''))} />
              </FormField>
            </div>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button type="submit" loading={assign.isPending} disabled={!chosen}>
              Assign
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
