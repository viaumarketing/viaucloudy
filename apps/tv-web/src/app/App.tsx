import { useSession, useSessionStore } from '@viaucloudy/app-core';
import { RefreshCw, Server, WifiOff } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ClientProvider } from '../lib/client';
import { PRIORITY } from '../lib/remote';
import { parseRoute, pathFromHash, Router } from '../lib/router';
import { ServerProvider, useServer } from '../lib/server';
import { displayHost } from '../lib/serverAddress';
import { currentFocusKey } from '../platform/spatial';
import { Button } from '../ui/Button';
import { ScreenState, Spinner } from '../ui/Feedback';
import { Logo } from '../ui/Logo';
import { ToastProvider } from '../ui/Toast';
import { FocusGroup } from '../focus/Focusable';
import { ExitDialog } from './ExitDialog';
import { backFallback, DEEP_LINK_ROUTES, followDeepLink, gateRedirect, HOME_PATH } from './gate';
import { RouterProvider, ScreenProvider, useRemoteKeys, useScreenFocus } from './navigation';
import { Screen } from './Screen';
import { Stage } from './Stage';
import { ServerScreen } from '../features/server/ServerScreen';
import './app.css';

export function App() {
  return (
    <Stage>
      <ServerProvider>
        <ToastProvider>
          <ServerGate />
        </ToastProvider>
      </ServerProvider>
    </Stage>
  );
}

/** Without a server (first launch of a build without `VITE_SERVER_URL`) the app asks for one. */
function ServerGate() {
  const { url } = useServer();
  if (!url) return <ServerScreen />;
  return (
    <ClientProvider key={url} serverUrl={url}>
      <Shell />
    </ClientProvider>
  );
}

const mirrorToHash = (path: string) => {
  try {
    window.history.replaceState(null, '', `#${path}`);
  } catch {
    // file:// documents on some engines refuse history changes: the hash is only a convenience.
  }
};

function Shell() {
  const session = useSession();
  const [router] = useState(
    () =>
      new Router({
        initialPath: pathFromHash(window.location.hash) ?? '/',
        captureFocus: currentFocusKey,
        onChange: mirrorToHash,
      }),
  );
  const entry = useSyncExternalStore(router.subscribe, router.getCurrent, router.getCurrent);
  const route = useMemo(() => parseRoute(entry.path), [entry.path]);
  const [exitOpen, setExitOpen] = useState(false);

  // A deep link opened before signing in / picking a profile is followed once browsing is possible.
  const pending = useRef<string | null>(DEEP_LINK_ROUTES.has(route.name) ? entry.path : null);

  useEffect(() => {
    const gate = { status: session.status, needsProfile: session.needsProfile, isEntitled: session.isEntitled };
    const to = gateRedirect(gate, route.name);
    if (to) {
      router.reset(to);
      return;
    }
    const follow = followDeepLink(pending.current, gate, route.name, entry.path);
    if (follow === 'keep') return;
    pending.current = null;
    if (follow) router.push(follow);
  }, [router, route.name, entry.path, session.status, session.needsProfile, session.isEntitled]);

  // Last resort for Back: the previous screen, else Home, else (on Home) the exit prompt.
  useRemoteKeys(
    (key, event) => {
      if (key !== 'back') return false;
      if (event.repeat) return true;
      if (router.back()) return true;
      const action = backFallback(
        { status: session.status, needsProfile: session.needsProfile, isEntitled: session.isEntitled },
        route.name,
      );
      if (action === 'home') router.reset(HOME_PATH);
      else setExitOpen(true);
      return true;
    },
    { priority: PRIORITY.fallback },
  );

  let content: React.ReactNode;
  if (session.status === 'loading') content = <Splash />;
  else if (session.status === 'error') content = <Unreachable />;
  else if (gateRedirect({ status: session.status, needsProfile: session.needsProfile, isEntitled: session.isEntitled }, route.name))
    content = <Splash />;
  else content = <Screen route={route} />;

  return (
    <RouterProvider router={router}>
      <ScreenProvider key={entry.key} entry={entry}>
        {content}
      </ScreenProvider>
      {exitOpen ? <ExitDialog onClose={() => setExitOpen(false)} /> : null}
    </RouterProvider>
  );
}

function Splash() {
  return (
    <div className="screen splash" data-testid="splash" aria-busy="true">
      <Logo width={420} />
      <div className="splash-spinner">
        <Spinner />
      </div>
    </div>
  );
}

/** The session could not be restored because the server did not answer (tokens are kept). */
function Unreachable() {
  const store = useSessionStore();
  const server = useServer();
  const [retrying, setRetrying] = useState(false);
  useScreenFocus('unreachable-retry');
  return (
    <div className="screen" data-testid="unreachable">
      <ScreenState
        icon={WifiOff}
        title="Can’t reach your server"
        message={
          <>
            <span className="t-primary">{server.url ? displayHost(server.url) : ''}</span> isn’t answering. Check that
            the server is running and that this TV is online.
          </>
        }
        actions={
          <FocusGroup className="row" focusKey="unreachable-actions">
            <Button
              focusKey="unreachable-retry"
              label={retrying ? 'Trying…' : 'Try again'}
              icon={RefreshCw}
              variant="primary"
              size="lg"
              onPress={() => {
                setRetrying(true);
                void store.bootstrap().finally(() => setRetrying(false));
              }}
            />
            {server.fixed ? null : <Button label="Change server" icon={Server} size="lg" onPress={server.forget} />}
          </FocusGroup>
        }
      />
    </div>
  );
}
