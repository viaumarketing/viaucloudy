'use client';

import type { CreditPerson, PersonSummary } from '@viaucloudy/contracts';
import { UserRound } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import { Artwork } from './artwork';

const ROLE_LABELS: Record<CreditPerson['role'], string> = {
  cast: 'Cast',
  director: 'Director',
  creator: 'Creator',
  writer: 'Writer',
  producer: 'Producer',
};

export const roleLabel = (role: CreditPerson['role']) => ROLE_LABELS[role];

/** Round headshot (abstract placeholder when there is none). */
export function Headshot({
  imageKey,
  name,
  className,
  sizes = '8rem',
}: {
  imageKey: string | null;
  name: string;
  className?: string;
  sizes?: string;
}) {
  return (
    <span
      className={cn(
        'relative flex aspect-square items-center justify-center overflow-hidden rounded-full bg-surface-elevated ring-1 ring-white/10',
        className,
      )}
    >
      {imageKey ? (
        <Artwork imageKey={imageKey} kind="headshot" sizes={sizes} className="size-full" />
      ) : (
        <UserRound className="size-1/2 text-subtle" aria-hidden="true" />
      )}
      <span className="sr-only">{name}</span>
    </span>
  );
}

/** A person in a horizontal list: headshot, name, character or job. Links to their page. */
export function PersonTile({
  person,
  detail,
  className,
}: {
  person: Pick<PersonSummary, 'id' | 'name' | 'profileImage'>;
  /** Character name or job ("Director"). */
  detail?: string | null;
  className?: string;
}) {
  return (
    <Link
      href={routes.person(person.id)}
      className={cn(
        'group/person focus-ring flex w-24 shrink-0 flex-col items-center gap-2 rounded-lg text-center sm:w-28',
        className,
      )}
    >
      <span className="block w-full transition-transform duration-200 ease-brand group-hover/person:scale-105">
        <Headshot imageKey={person.profileImage} name="" className="w-full" sizes="7rem" />
      </span>
      <span className="grid gap-0.5">
        <span className="line-clamp-2 text-sm font-semibold text-fg group-hover/person:underline">
          {person.name}
        </span>
        {detail && <span className="line-clamp-2 text-xs text-muted">{detail}</span>}
      </span>
    </Link>
  );
}

/** "Name, Name and Name" with each name linking to the person. */
export function PeopleLinks({
  people,
  max,
}: {
  people: ReadonlyArray<Pick<CreditPerson, 'id' | 'name'>>;
  max?: number;
}) {
  const shown = max ? people.slice(0, max) : people;
  return (
    <>
      {shown.map((p, i) => (
        <span key={p.id}>
          <Link
            href={routes.person(p.id)}
            className="focus-ring rounded-sm text-fg/90 hover:text-fg hover:underline"
          >
            {p.name}
          </Link>
          {i < shown.length - 2 ? ', ' : i === shown.length - 2 ? ' and ' : ''}
        </span>
      ))}
    </>
  );
}
