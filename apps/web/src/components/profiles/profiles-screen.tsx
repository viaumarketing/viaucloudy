'use client';

import { deriveSession, rateLimitMessage, useProfiles, useSelectProfile, useSession } from '@vyntrix/app-core';
import type { Profile } from '@vyntrix/contracts';
import { Lock, Pencil, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { BrandLockup } from '@/components/marketing/brand-lockup';
import { postAuthDestination } from '@/components/guards/rules';
import { Avatar, Badge, Button, ErrorState, Skeleton, Tooltip, useToast } from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { PinDialog, type PinFailure, type PinOutcome } from './pin-dialog';
import { ProfileEditorDialog, type ProfileEditorTarget } from './profile-editor-dialog';

export interface ProfilesScreenProps {
  /** Continue here after choosing (validated by `postAuthDestination`). */
  next: string | null;
  /** Open in "Manage profiles" mode. */
  manage?: boolean;
  /** Profile to select right away (quick switch to a locked profile → PIN prompt). */
  selectId?: string | null;
}

/** "Who's watching?": pick a profile (PIN for locked ones), or manage profiles within the account's limit. */
export function ProfilesScreen({ next, manage: initialManage = false, selectId }: ProfilesScreenProps) {
  const session = useSession();
  const brandName = useBrandName();
  const profiles = useProfiles();
  const select = useSelectProfile();
  const router = useRouter();
  const { error: toastError } = useToast();
  const [manageRequested, setManage] = useState(initialManage);
  const [pinFor, setPinFor] = useState<Profile | null>(null);
  const [editor, setEditor] = useState<ProfileEditorTarget | null>(null);
  const [choosing, setChoosing] = useState<string | null>(null);
  const autoSelected = useRef(false);
  // Set synchronously: two clicks in one tick both see `choosing === null`.
  const selecting = useRef(false);

  const list = profiles.data ?? [];
  const maxProfiles = session.me?.entitlements.maxProfiles ?? 1;
  // A restricted session (kids, or below 18+) may not add, delete or edit other profiles, nor loosen its own
  // limits (the API answers 403): never offer the profile manager, not even through `?manage=1`. Its own name and
  // picture can be changed under Account → Profiles.
  const restrictedSession = session.isRestrictedProfile;
  const manage = manageRequested && !restrictedSession;
  const canAdd = !restrictedSession && list.length < maxProfiles;

  const choose = async (profile: Profile, pin?: string): Promise<PinOutcome | PinFailure> => {
    selecting.current = true;
    setChoosing(profile.id);
    try {
      const result = await select.mutateAsync({ profileId: profile.id, pin });
      if (!result.ok) {
        // A sign-out (or another selection) came meanwhile: it decides what is shown.
        if (result.reason === 'superseded') return 'superseded';
        if (result.reason === 'pin_required' && !pin) setPinFor(profile);
        // 429: the 15-minute window or the daily cap (the server's message says which, and how to reset it).
        const limited = result.reason === 'rate_limited' ? rateLimitMessage(result.error, 'Too many wrong PINs. Try again later.') : null;
        return limited ? { outcome: 'rate_limited', message: limited } : result.reason;
      }
      router.replace(postAuthDestination(deriveSession({ status: 'signedIn', me: result.me }), next));
      return 'ok';
    } catch (err) {
      // The PIN dialog shows its own message; a tile click has nowhere else to report it.
      if (pin === undefined) toastError('Could not open that profile', describeError(err).message);
      return 'error';
    } finally {
      selecting.current = false;
      setChoosing(null);
    }
  };

  const open = (profile: Profile) => {
    if (selecting.current) return; // a selection is already on its way
    // Already this session's profile (unlocked when it was picked): continue without selecting it again — the
    // server asks a locked profile for its PIN on every selection.
    if (profile.id === session.profileId) return router.replace(postAuthDestination(session, next));
    if (profile.hasPin) return setPinFor(profile);
    void choose(profile);
  };

  useEffect(() => {
    if (autoSelected.current || !selectId || !profiles.data) return;
    const target = profiles.data.find((p) => p.id === selectId);
    autoSelected.current = true;
    if (target) open(target);
    // `open` is recreated every render; this runs once per requested profile.
  }, [selectId, profiles.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const onTile = (profile: Profile) => {
    if (manage) return setEditor({ mode: 'edit', profile });
    open(profile);
  };

  return (
    <div className="flex min-h-dvh flex-col bg-night-sky">
      <header className="flex h-16 items-center px-4 sm:px-8 lg:h-20 lg:px-12">
        <Link href={routes.home} className="focus-ring -m-1 rounded-md p-1" aria-label={`${brandName} home`}>
          <BrandLockup size="sm" decorative />
        </Link>
      </header>
      <main id="main" className="flex flex-1 flex-col items-center justify-center px-4 pb-16">
        <h1 className="mb-8 text-center font-display text-3xl font-extrabold tracking-tight text-fg sm:mb-12 sm:text-5xl">
          {manage ? 'Manage profiles' : 'Who’s watching?'}
        </h1>

        {profiles.isError ? (
          <ErrorState
            error={profiles.error}
            onRetry={() => void profiles.refetch()}
            retrying={profiles.isFetching}
          />
        ) : (
          <ul
            className="flex max-w-4xl flex-wrap justify-center gap-x-4 gap-y-6 sm:gap-x-8 sm:gap-y-8"
            aria-busy={profiles.isPending || undefined}
          >
            {profiles.isPending
              ? Array.from({ length: 3 }, (_, i) => (
                  <li key={i} className="flex w-28 flex-col items-center gap-3 sm:w-36">
                    <Skeleton className="size-28 rounded-xl sm:size-36" />
                    <Skeleton className="h-4 w-16" />
                  </li>
                ))
              : list.map((profile) => (
                  <li key={profile.id}>
                    <ProfileTile
                      profile={profile}
                      manage={manage}
                      current={profile.id === session.profileId}
                      busy={choosing === profile.id}
                      disabled={choosing !== null}
                      onClick={() => onTile(profile)}
                    />
                  </li>
                ))}
            {!profiles.isPending && !restrictedSession && (
              <li>
                <AddProfileTile
                  canAdd={canAdd}
                  maxProfiles={maxProfiles}
                  onClick={() => setEditor({ mode: 'create' })}
                />
              </li>
            )}
          </ul>
        )}

        <div className="mt-12 flex flex-wrap items-center justify-center gap-3">
          {!restrictedSession && list.length > 0 && (
            <Button variant={manage ? 'primary' : 'outline'} size="lg" onClick={() => setManage((m) => !m)}>
              {manage ? 'Done' : 'Manage profiles'}
            </Button>
          )}
        </div>
      </main>

      <PinDialog
        profile={pinFor}
        onOpenChange={(open) => !open && setPinFor(null)}
        onSubmit={(pin) => (pinFor ? choose(pinFor, pin) : Promise.resolve('pin_required'))}
      />
      <ProfileEditorDialog
        target={editor}
        onOpenChange={(open) => !open && setEditor(null)}
        canDelete={list.length > 1}
      />
    </div>
  );
}

interface ProfileTileProps {
  profile: Profile;
  manage: boolean;
  current: boolean;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}

function ProfileTile({ profile, manage, current, busy, disabled, onClick }: ProfileTileProps) {
  const label = manage
    ? `Edit ${profile.name}`
    : `${profile.name}${profile.hasPin ? ', locked' : ''}${profile.isKids ? ', kids profile' : ''}`;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled && !busy}
      aria-label={label}
      aria-busy={busy || undefined}
      className="focus-ring group flex w-28 flex-col items-center gap-3 rounded-xl outline-offset-4 sm:w-36"
    >
      <span className="relative flex">
        <Avatar
          src={profile.avatarUrl}
          name={profile.name}
          size="2xl"
          decorative
          className={cn(
            'size-28 ring-2 ring-transparent transition-[box-shadow,transform] duration-200 ease-brand group-hover:ring-fg group-focus-visible:ring-fg sm:size-36',
            current && !manage && 'ring-primary/70',
            busy && 'animate-pulse',
          )}
        />
        {manage && (
          <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/55 backdrop-blur-[1px]">
            <span className="flex size-12 items-center justify-center rounded-full border-2 border-white/80 text-white">
              <Pencil className="size-5" aria-hidden="true" />
            </span>
          </span>
        )}
        {profile.isKids && (
          <Badge variant="highlight" size="sm" className="absolute -top-2 -right-2 shadow-md">
            Kids
          </Badge>
        )}
      </span>
      <span className="flex max-w-full items-center gap-1.5 text-sm font-medium text-muted transition-colors group-hover:text-fg group-focus-visible:text-fg sm:text-base">
        <span className="truncate">{profile.name}</span>
        {profile.hasPin && <Lock className="size-3.5 shrink-0" aria-hidden="true" />}
      </span>
    </button>
  );
}

function AddProfileTile({
  canAdd,
  maxProfiles,
  onClick,
}: {
  canAdd: boolean;
  maxProfiles: number;
  onClick: () => void;
}) {
  const tile = (
    <button
      type="button"
      onClick={canAdd ? onClick : undefined}
      aria-disabled={!canAdd || undefined}
      aria-label={canAdd ? 'Add profile' : `Add profile (your account allows ${maxProfiles})`}
      className={cn(
        'focus-ring group flex w-28 flex-col items-center gap-3 rounded-xl outline-offset-4 sm:w-36',
        !canAdd && 'cursor-not-allowed opacity-50',
      )}
    >
      <span className="flex size-28 items-center justify-center rounded-xl border-2 border-dashed border-border-strong text-muted transition-colors group-hover:border-fg group-hover:text-fg sm:size-36">
        <Plus className="size-10" aria-hidden="true" />
      </span>
      <span className="text-sm font-medium text-muted group-hover:text-fg sm:text-base">Add profile</span>
    </button>
  );
  if (canAdd) return tile;
  return (
    <Tooltip
      content={
        <>
          Your account allows {maxProfiles} {maxProfiles === 1 ? 'profile' : 'profiles'}. Ask the server owner
          if you need more.
        </>
      }
    >
      {tile}
    </Tooltip>
  );
}
