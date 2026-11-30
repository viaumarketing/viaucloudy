'use client';

import {
  flattenPages,
  formatEpisodeCode,
  formatFileSize,
  formatPlaybackTime,
  useMediaFiles,
  useTitle,
} from '@viaucloudy/app-core';
import type { AdminTitleDetail, AdminTitleMediaFile } from '@viaucloudy/contracts';
import { CircleAlert, FileVideo } from 'lucide-react';
import { Badge } from '@/components/ui';
import { Facts, StatusBadge } from '../admin-ui';
import { fileStatusStyle, formatCodec, formatContainer, formatHdr, formatResolution, languageName } from '../format';

/** Longest common folder of the files (to look their probe results up with one path search). */
export function commonFolder(paths: readonly string[]): string | null {
  if (paths.length === 0) return null;
  const split = paths.map((p) => p.split('/').slice(0, -1));
  const first = split[0]!;
  let n = first.length;
  for (const parts of split.slice(1)) {
    let i = 0;
    while (i < n && parts[i] === first[i]) i++;
    n = i;
  }
  const folder = first.slice(0, n).join('/');
  return folder || null;
}

/** Media files of a title with what ffprobe found (and why a probe failed). */
export function TitleMediaFiles({ title }: { title: AdminTitleDetail }) {
  const folder = title.folderPath ?? commonFolder(title.mediaFiles.map((f) => f.path));
  // The title detail has no probe errors: read them from the media-file listing of the same folder.
  const probe = useMediaFiles(
    { libraryId: title.libraryId, q: folder ? folder.slice(-200) : undefined, limit: 100 },
    { enabled: title.mediaFiles.length > 0 && !!folder },
  );
  const probeErrors = new Map(flattenPages(probe.data).map((f) => [f.id, f.probeError]));
  // Audio and subtitle languages are not part of the admin API; the viewers' title details list them for every
  // playable file. Only asked for when the title is in the catalog (visible, with a file that probed fine) and a
  // profile is selected (the hook waits for one).
  const playable =
    !title.isHidden &&
    probe.isSuccess &&
    title.mediaFiles.some((f) => !f.isMissing && probeErrors.has(f.id) && !probeErrors.get(f.id));
  const streams = useTitle(title.id, { enabled: playable, retry: false, staleTime: 60_000 });
  const audio = streams.data?.audioLanguages ?? [];
  const subtitles = streams.data?.subtitleLanguages ?? [];

  if (title.mediaFiles.length === 0) {
    return (
      <p className="flex items-center gap-2 py-4 text-sm text-muted">
        <FileVideo className="size-4 text-subtle" aria-hidden="true" />
        No files are linked to this title.
      </p>
    );
  }
  return (
    <div className="grid gap-4">
      {streams.data && (
        <Facts
          className="rounded-lg bg-white/[0.03] p-4"
          items={[
            { label: 'Audio languages', value: audio.length ? audio.map(languageName).join(', ') : 'Unknown' },
            {
              label: 'Subtitle languages (embedded and sidecar files)',
              value: subtitles.length ? subtitles.map(languageName).join(', ') : 'None',
            },
          ]}
        />
      )}
      <ul className="grid grid-cols-1 gap-3">
        {title.mediaFiles.map((file) => (
          <MediaFileCard key={file.id} file={file} probeError={probeErrors.get(file.id) ?? null} />
        ))}
      </ul>
    </div>
  );
}

function MediaFileCard({ file, probeError }: { file: AdminTitleMediaFile; probeError: string | null }) {
  const name = file.path.split('/').pop() ?? file.path;
  return (
    <li className="rounded-lg border border-border bg-white/[0.02] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium break-all text-fg">
            {file.seasonNumber != null && file.episodeNumber != null && (
              <span className="mr-2 text-primary-hover">{formatEpisodeCode(file.seasonNumber, file.episodeNumber)}</span>
            )}
            {name}
          </p>
          <p className="mt-0.5 font-mono text-xs break-all text-subtle">{file.path}</p>
        </div>
        <div className="flex flex-wrap gap-1">
          <StatusBadge status={fileStatusStyle(file.matchStatus)} />
          {file.isMissing && (
            <Badge variant="danger" size="sm">
              Missing
            </Badge>
          )}
          {file.hdr !== 'sdr' && (
            <Badge variant="highlight" size="sm">
              {formatHdr(file.hdr)}
            </Badge>
          )}
        </div>
      </div>
      {probeError ? (
        <p className="mt-3 flex items-start gap-2 rounded-md bg-danger/10 p-2.5 text-sm text-danger">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            <span className="font-semibold">Probe failed: </span>
            {probeError}. The file is not playable until a rescan reads it.
          </span>
        </p>
      ) : null}
      <Facts
        className="mt-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6"
        items={[
          { label: 'Container', value: formatContainer(file.container) },
          { label: 'Video', value: formatCodec(file.videoCodec) },
          { label: 'Resolution', value: formatResolution(file.width, file.height) },
          { label: 'Dynamic range', value: formatHdr(file.hdr) },
          { label: 'Duration', value: file.durationMs ? formatPlaybackTime(file.durationMs) : '—' },
          { label: 'Size', value: formatFileSize(file.sizeBytes) },
          { label: 'Edition', value: file.edition, hidden: !file.edition },
        ]}
      />
    </li>
  );
}
