import { useSession, useSessionStore, useSignOut } from '@viaucloudy/app-core';
import { LogOut, RefreshCw, Users } from 'lucide-react';
import { useState } from 'react';
import { useRouter, useScreenFocus } from '../../app/navigation';
import { FocusGroup } from '../../focus/Focusable';
import { Button } from '../../ui/Button';
import { Logo } from '../../ui/Logo';
import './auth.css';

/**
 * A signed-in account without an active membership. TV stores allow no purchase flow (reader-app rules): a neutral
 * notice, no plans, prices or links to buy — memberships are managed on the operator's website.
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
        <h1 className="t-display">Your account has no active membership</h1>
        <p className="t-body-lg t-muted">
          {me?.user.email ? <strong className="t-primary">{me.user.email}</strong> : 'This account'} can’t watch right
          now. Once the membership is active again, choose Check again.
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
