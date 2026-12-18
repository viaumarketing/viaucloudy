import { useSession, useSessionStore, useSignOut } from '@vyntrix/app-core';
import { LogOut, RefreshCw, Users } from 'lucide-react';
import { useState } from 'react';
import { useRouter, useScreenFocus } from '../../app/navigation';
import { FocusGroup } from '../../focus/Focusable';
import { Button } from '../../ui/Button';
import { Logo } from '../../ui/Logo';
import './auth.css';

/**
 * A signed-in account without access to the server: the server owner gives it (an access level, or an invite link
 * opened on a phone or computer). "Check again" reloads the account once it has access.
 */
export function NoMembershipScreen() {
  const { me } = useSession();
  const store = useSessionStore();
  const signOut = useSignOut();
  const router = useRouter();
  const [checking, setChecking] = useState(false);
  useScreenFocus('membership-check');
  return (
    <div className="screen notice-screen" data-testid="no-membership-screen">
      <Logo width={300} />
      <div className="notice-body">
        <h1 className="t-display">Waiting for access</h1>
        <p className="t-body-lg t-muted">
          {me?.user.email ? <strong className="t-primary">{me.user.email}</strong> : 'This account'} can’t watch right
          now. Ask the server owner to give your account access, then choose Check again.
        </p>
        <FocusGroup className="row notice-actions" focusKey="membership-actions">
          <Button
            focusKey="membership-check"
            label={checking ? 'Checking…' : 'Check again'}
            icon={RefreshCw}
            variant="primary"
            size="lg"
            disabled={checking}
            onPress={() => {
              setChecking(true);
              void store.refreshMe().finally(() => setChecking(false));
            }}
            testId="membership-check"
          />
          <Button label="Switch profile" icon={Users} size="lg" onPress={() => router.reset('/profiles')} />
          <Button
            label="Sign out"
            icon={LogOut}
            variant="ghost"
            size="lg"
            disabled={signOut.isPending}
            onPress={() => signOut.mutate()}
            testId="membership-sign-out"
          />
        </FocusGroup>
      </div>
    </div>
  );
}
