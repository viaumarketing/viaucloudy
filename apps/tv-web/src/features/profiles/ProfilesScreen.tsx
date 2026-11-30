import {
  rateLimitMessage,
  useApi,
  useProfiles,
  useSelectProfile,
  useSession,
  useSignOut,
  type SelectProfileResult,
} from '@viaucloudy/app-core';
import type { Profile } from '@viaucloudy/contracts';
import { Lock, LogOut, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useRouter, useScreenFocus } from '../../app/navigation';
import { Focusable, FocusGroup } from '../../focus/Focusable';
import { initialOf } from '../../lib/format';
import { Button } from '../../ui/Button';
import { ScreenState, Skeleton } from '../../ui/Feedback';
import { Logo } from '../../ui/Logo';
import { PinDialog } from './PinDialog';
import './profiles.css';

/** "Who's watching?": profile tiles (Kids badge, lock for PIN profiles). Profiles are managed on the website. */
export function ProfilesScreen() {
  const router = useRouter();
  const session = useSession();
  const profiles = useProfiles();
  const select = useSelectProfile();
  const signOut = useSignOut();
  const [pinFor, setPinFor] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);

  const list = profiles.data ?? [];
  const current = session.profile?.id;
  useScreenFocus(
    profiles.isError && !list.length
      ? 'profiles-retry'
      : list.length
        ? `profile-${current && list.some((p) => p.id === current) ? current : list[0]!.id}`
        : null,
    list.length > 0 || profiles.isError,
    list.length ? 'content' : 'error',
  );

  const done = () => router.reset('/home');

  const choose = (profile: Profile) => {
    if (select.isPending) return;
    setError(null);
    if (profile.hasPin) {
      setPinFor(profile);
      return;
    }
    select.mutate(
      { profileId: profile.id },
      {
        onSuccess: (result) => {
          if (result.ok) done();
          else if (result.reason === 'pin_required') setPinFor(profile);
          // `superseded`: a sign-out came meanwhile and decides what is shown, nothing to report.
          else if (result.reason !== 'superseded') setError(failureMessage(result));
        },
        onError: () => setError('Couldn’t switch to that profile. Check the connection and try again.'),
      },
    );
  };

  return (
    <div className="screen profiles-screen" data-testid="profiles-screen">
      <Logo width={260} className="profiles-logo" />
      <h1 className="t-display profiles-title">Who’s watching?</h1>
      {profiles.isError ? (
        <ScreenState
          title="Profiles didn’t load"
          message="Check the connection and try again."
          actions={<Button label="Try again" icon={RefreshCw} variant="primary" size="lg" onPress={() => void profiles.refetch()} focusKey="profiles-retry" />}
        />
      ) : (
        <FocusGroup className="profiles-grid" focusKey="profiles-grid" role="list" label="Profiles">
          {profiles.isPending
            ? [0, 1, 2].map((i) => (
                <div key={i} className="profile-tile">
                  <Skeleton width={240} height={240} radius={40} />
                  <Skeleton width={180} height={36} style={{ marginTop: 24 }} />
                </div>
              ))
            : list.map((profile) => (
                <ProfileTile
                  key={profile.id}
                  profile={profile}
                  current={profile.id === current}
                  busy={select.isPending && select.variables?.profileId === profile.id}
                  onSelect={() => choose(profile)}
                />
              ))}
        </FocusGroup>
      )}
      <div className="profiles-footer" aria-live="polite">
        {error ? <p className="t-body t-danger">{error}</p> : <p className="t-body t-subtle">Add or edit profiles on the website, under Account.</p>}
        <FocusGroup className="row" focusKey="profiles-actions">
          <Button label="Sign out" icon={LogOut} variant="ghost" onPress={() => signOut.mutate()} disabled={signOut.isPending} testId="profiles-sign-out" />
        </FocusGroup>
      </div>
      {pinFor ? (
        <PinDialog
          profile={pinFor}
          onClose={() => setPinFor(null)}
          onSubmit={(pin) =>
            select.mutateAsync({ profileId: pinFor.id, pin }).then((result) => {
              if (result.ok) {
                setPinFor(null);
                done();
              }
              return result;
            })
          }
        />
      ) : null}
    </div>
  );
}

function failureMessage(result: Exclude<Extract<SelectProfileResult, { ok: false }>, { reason: 'superseded' }>): string {
  return result.reason === 'rate_limited'
    ? (rateLimitMessage(result.error, 'Too many tries. Wait a minute, then try again.') ?? 'Too many tries. Wait a minute, then try again.')
    : 'That PIN isn’t right.';
}

function ProfileTile({ profile, current, busy, onSelect }: { profile: Profile; current: boolean; busy: boolean; onSelect: () => void }) {
  const api = useApi();
  const [failed, setFailed] = useState(false);
  const label = `${profile.name}${profile.isKids ? ', Kids profile' : ''}${profile.hasPin ? ', locked with a PIN' : ''}${current ? ', current profile' : ''}`;
  return (
    <Focusable focusKey={`profile-${profile.id}`} className="profile-tile" onEnter={onSelect} label={label} role="listitem" testId={`profile-${profile.name}`}>
      <div className={`profile-avatar ring ${busy ? 'is-busy' : ''}`}>
        {failed ? (
          <span className="profile-initial">{initialOf(profile.name)}</span>
        ) : (
          <img src={api.absolute(profile.avatarUrl)} alt="" aria-hidden="true" onError={() => setFailed(true)} draggable={false} />
        )}
        {profile.hasPin ? (
          <span className="profile-lock" aria-hidden="true">
            <Lock size={30} strokeWidth={2.5} />
          </span>
        ) : null}
      </div>
      <div className="profile-name t-h3">{profile.name}</div>
      <div className="profile-tags">
        {profile.isKids ? <span className="badge badge-kids">Kids</span> : null}
        {current ? <span className="badge badge-outline">Current</span> : null}
      </div>
    </Focusable>
  );
}

