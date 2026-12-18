'use client';

import { formatMaturityLevel, useProfiles, useSession } from '@vyntrix/app-core';
import { Lock, Plus, Users } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { ProfileEditorDialog, type ProfileEditorTarget } from '@/components/profiles/profile-editor-dialog';
import { Alert, Avatar, Badge, Button, EmptyState, ErrorState, Skeleton } from '@/components/ui';
import { routes } from '@/lib/routes';

/** " Your account allows 5 profiles." — without access, how to get it (accounts whose access ended keep one profile). */
export function profileAllowance(max: number, entitled: boolean): string {
  if (!entitled) return ' Once the server owner gives your account access, you can add profiles for everyone at home.';
  return max > 0 ? ` Your account allows ${max} ${max === 1 ? 'profile' : 'profiles'}.` : '';
}

/**
 * The account's profiles with their parental controls; edit one in place or open "Who's watching?". A restricted
 * session (kids, or below 18+) may only personalise its own profile: the API refuses everything else (403).
 */
export function ProfilesOverview() {
  const session = useSession();
  const profiles = useProfiles();
  const [editor, setEditor] = useState<ProfileEditorTarget | null>(null);
  const restricted = session.isRestrictedProfile;
  const list = profiles.data ?? [];
  const max = session.me?.entitlements.maxProfiles ?? list.length;
  const canAdd = !restricted && list.length < max;
  const canEdit = (profile: { id: string }) => !restricted || profile.id === session.profileId;

  return (
    <section aria-labelledby="profiles-title" className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="profiles-title" className="font-display text-2xl font-extrabold tracking-tight text-fg">
            Profiles &amp; parental controls
          </h2>
          <p className="mt-1 max-w-xl text-sm text-muted">
            Each profile has its own list, recommendations and settings. Set maturity ratings and PIN locks
            to decide who watches what.
            {profiles.isSuccess ? profileAllowance(max, session.isEntitled) : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canAdd && (
            <Button size="sm" variant="secondary" onClick={() => setEditor({ mode: 'create' })} leftIcon={<Plus aria-hidden="true" />}>
              Add profile
            </Button>
          )}
          <Button asChild size="sm" variant="outline">
            <Link href={restricted ? routes.profiles : routes.manageProfiles}>
              <Users aria-hidden="true" />
              {restricted ? 'Switch profile' : 'Open profile manager'}
            </Link>
          </Button>
        </div>
      </div>

      {restricted && (
        <Alert variant="info" title="Profile settings need a grown-up">
          Adding profiles and changing ratings and locks is not available on a restricted profile. Switch to an 18+
          profile first. You can still change this profile’s name and picture.
        </Alert>
      )}

      {profiles.isPending ? (
        <ul className="grid gap-3 sm:grid-cols-2" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            <li key={i}>
              <Skeleton className="h-24 rounded-2xl" />
            </li>
          ))}
        </ul>
      ) : profiles.isError ? (
        <ErrorState
          error={profiles.error}
          title="We couldn’t load your profiles"
          onRetry={() => void profiles.refetch()}
          retrying={profiles.isFetching}
        />
      ) : list.length === 0 ? (
        <EmptyState
          icon={<Users aria-hidden="true" />}
          title="No profiles yet"
          description="Add a profile for everyone who watches."
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {list.map((profile) => (
            <li
              key={profile.id}
              className="flex items-center gap-4 rounded-2xl border border-border bg-surface/80 p-4 backdrop-blur-xl sm:p-5"
            >
              <Avatar src={profile.avatarUrl} name={profile.name} size="lg" decorative />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate font-semibold text-fg">{profile.name}</p>
                  {profile.id === session.profileId && (
                    <Badge variant="success" size="sm">
                      Watching now
                    </Badge>
                  )}
                  {profile.isKids && (
                    <Badge variant="info" size="sm">
                      Kids
                    </Badge>
                  )}
                </div>
                <p className="mt-0.5 text-sm text-muted">{formatMaturityLevel(profile.maturityLevel)}</p>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-subtle">
                  {profile.hasPin ? (
                    <>
                      <Lock className="size-3.5" aria-hidden="true" /> Locked with a PIN
                    </>
                  ) : (
                    'No PIN lock'
                  )}
                </p>
              </div>
              {canEdit(profile) && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setEditor({ mode: 'edit', profile })}
                  aria-label={`Edit ${profile.name}`}
                >
                  Edit
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <ProfileEditorDialog
        target={editor}
        onOpenChange={(open) => !open && setEditor(null)}
        canDelete={list.length > 1}
        restricted={restricted}
      />
    </section>
  );
}
