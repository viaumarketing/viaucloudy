'use client';

import {
  formatComingSoon,
  formatDate,
  isComingSoon,
  useAdminUpdateSeason,
  useAdminUpdateTitle,
} from '@viaucloudy/app-core';
import type { AdminSeason, AdminTitleDetail } from '@viaucloudy/contracts';
import { CalendarClock } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Badge, Button, FormField, Input, useToast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO date-time → the value of a `<input type="datetime-local">` in the browser's time zone ('' when unset). */
export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A `datetime-local` value (wall time in the browser's time zone) → ISO date-time (UTC), null when empty / invalid. */
export function localInputToIso(value: string): string | null {
  if (!value) return null;
  // "YYYY-MM-DDTHH:mm" without an offset is read as local time.
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** "December 12, 2026, 3:00 PM" in the browser's time zone. */
export function formatReleaseDate(iso: string): string {
  return formatDate(iso, {
    format: { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' },
  });
}

/** Same instant (ignoring seconds), so an unchanged input does not count as an edit. */
const sameMinute = (a: string | null, b: string | null) =>
  a === b || (a !== null && b !== null && isoToLocalInput(a) === isoToLocalInput(b));

/** "Coming December 12" badge for a scheduled title / season; nothing once it is released. */
export function ComingSoonBadge({ availableFrom, size }: { availableFrom: string | null; size?: 'sm' | 'md' }) {
  const label = formatComingSoon(availableFrom);
  if (!label) return null;
  return (
    <Badge variant="warning" size={size} title={`Scheduled for ${formatReleaseDate(availableFrom!)}`}>
      <CalendarClock aria-hidden="true" />
      {label}
    </Badge>
  );
}

/**
 * Release date of a title ("Coming soon" before it): a date + time in the browser's time zone, saved as an ISO
 * date-time; "Release now" clears it.
 */
export function TitleReleaseDate({ title }: { title: AdminTitleDetail }) {
  const update = useAdminUpdateTitle();
  const { success, error } = useToast();
  const [value, setValue] = useState(() => isoToLocalInput(title.availableFrom));
  const [pending, setPending] = useState<'save' | 'release' | null>(null);

  // Saved here or elsewhere: show what the server has.
  useEffect(() => setValue(isoToLocalInput(title.availableFrom)), [title.availableFrom]);

  const iso = localInputToIso(value);
  const scheduled = isComingSoon(title.availableFrom);
  const changed = iso !== null && !sameMinute(iso, title.availableFrom);

  const save = (availableFrom: string | null) => {
    setPending(availableFrom ? 'save' : 'release');
    update.mutate(
      { id: title.id, input: { availableFrom } },
      {
        onSuccess: () =>
          availableFrom && isComingSoon(availableFrom)
            ? success('Release date saved', `${title.title} is coming soon until ${formatReleaseDate(availableFrom)}.`)
            : success(`${title.title} is available now`),
        onError: (err) => error('The release date was not saved', describeError(err).message),
        onSettled: () => setPending(null),
      },
    );
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (iso && changed) save(iso);
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
        {scheduled && title.availableFrom ? (
          <>
            <ComingSoonBadge availableFrom={title.availableFrom} />
            <span>Scheduled for {formatReleaseDate(title.availableFrom)}</span>
          </>
        ) : (
          <Badge variant="success">Available now</Badge>
        )}
      </p>
      <FormField
        label="Release date"
        description="Before this date the title shows as Coming Soon and cannot be played. In your time zone."
      >
        <Input type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
      </FormField>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={!title.availableFrom || update.isPending}
          loading={pending === 'release'}
          onClick={() => save(null)}
        >
          Release now
        </Button>
        <Button type="submit" disabled={!changed || update.isPending} loading={pending === 'save'}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** Compact per-season release date ("Schedule" + "Clear") in the Seasons & episodes panel. */
export function SeasonSchedule({ season, className }: { season: AdminSeason; className?: string }) {
  const update = useAdminUpdateSeason();
  const { success, error } = useToast();
  const [value, setValue] = useState(() => isoToLocalInput(season.availableFrom));
  const [pending, setPending] = useState<'save' | 'clear' | null>(null);

  useEffect(() => setValue(isoToLocalInput(season.availableFrom)), [season.availableFrom]);

  const iso = localInputToIso(value);
  const changed = iso !== null && !sameMinute(iso, season.availableFrom);

  const save = (availableFrom: string | null) => {
    setPending(availableFrom ? 'save' : 'clear');
    update.mutate(
      { id: season.id, input: { availableFrom } },
      {
        onSuccess: () =>
          availableFrom && isComingSoon(availableFrom)
            ? success(`${season.name} scheduled`, `Coming soon until ${formatReleaseDate(availableFrom)}.`)
            : success(`${season.name} is available with the show`),
        onError: (err) => error('The season schedule was not saved', describeError(err).message),
        onSettled: () => setPending(null),
      },
    );
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (iso && changed) save(iso);
      }}
      noValidate
      className={cn('flex flex-wrap items-end gap-2', className)}
    >
      <FormField label={`Release date of ${season.name}`} hideLabel className="min-w-0">
        <Input
          type="datetime-local"
          size="sm"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="w-56"
        />
      </FormField>
      <Button
        type="submit"
        size="sm"
        variant="secondary"
        disabled={!changed || update.isPending}
        loading={pending === 'save'}
        aria-label={`Schedule ${season.name}`}
      >
        Schedule
      </Button>
      {season.availableFrom && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={update.isPending}
          loading={pending === 'clear'}
          onClick={() => save(null)}
          aria-label={`Clear the release date of ${season.name}`}
        >
          Clear
        </Button>
      )}
    </form>
  );
}
