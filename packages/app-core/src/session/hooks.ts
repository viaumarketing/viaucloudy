import { useMutation } from '@tanstack/react-query';
import type { Me } from '@viaucloudy/contracts';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useApi, useSessionStore } from '../client/context';
import { DeviceCodeSignIn, type DeviceCodeState } from './deviceCode';
import { deriveSession, LOADING_SESSION, type SessionState, type SessionView } from './state';
import type { SelectProfileResult, SignInInput, SignUpInput } from './store';

const serverSnapshot = (): SessionState => LOADING_SESSION;

/** The raw session state (`loading` during SSR and until the first bootstrap settles). */
export function useSessionState(): SessionState {
  const session = useSessionStore();
  return useSyncExternalStore(session.subscribe, session.getSnapshot, serverSnapshot);
}

/** Session state plus derived flags (`needsProfile`, `isEntitled`, `isStaff`, `isKidsProfile` …). */
export function useSession(): SessionView {
  return deriveSession(useSessionState());
}

/** The `/auth/me` payload while signed in, else null. */
export function useMe(): Me | null {
  return useSession().me;
}

export function useSignIn() {
  const session = useSessionStore();
  return useMutation({ mutationFn: (input: SignInInput) => session.signIn(input) });
}

export function useSignUp() {
  const session = useSessionStore();
  return useMutation({ mutationFn: (input: SignUpInput) => session.signUp(input) });
}

export function useSignOut() {
  const session = useSessionStore();
  return useMutation({ mutationFn: () => session.signOut() });
}

export interface SelectProfileVariables {
  profileId: string;
  pin?: string;
}

/**
 * Profile picker / PIN pad. Resolves `{ ok: false, reason: 'pin_required' | 'invalid_pin' | 'rate_limited' }`
 * for PIN problems (no error state), and `{ ok: false, reason: 'superseded' }` — nothing to report — when a sign-out,
 * sign-in or another selection came while it was on its way (see `SessionStore.selectProfile`); rejects for anything
 * else.
 */
export function useSelectProfile() {
  const session = useSessionStore();
  return useMutation<SelectProfileResult, Error, SelectProfileVariables>({
    mutationFn: ({ profileId, pin }) => session.selectProfile(profileId, { pin }),
  });
}

export interface UseDeviceCodeSignInResult {
  state: DeviceCodeState;
  /** Request a (new) code and poll for approval. */
  start: () => Promise<DeviceCodeState>;
  cancel: () => void;
}

/**
 * TV sign-in by code. Starts on mount (unless `autoStart: false`) and stops polling on unmount.
 *
 *   const { state, start } = useDeviceCodeSignIn();
 *   state.status === 'pending' && <Code value={state.code.userCode} url={state.code.verificationUrl} />
 *   state.status === 'expired' && <Button onPress={start}>Get a new code</Button>
 */
export function useDeviceCodeSignIn(options: { autoStart?: boolean } = {}): UseDeviceCodeSignInResult {
  const api = useApi();
  const session = useSessionStore();
  const [flow] = useState(() => new DeviceCodeSignIn(api, session));
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot, flow.getSnapshot);
  const autoStart = options.autoStart ?? true;

  useEffect(() => {
    // Deferred a tick: StrictMode's mount → unmount → mount must not request (and throw away) a second code.
    const timer = autoStart ? setTimeout(() => void flow.start(), 0) : undefined;
    return () => {
      clearTimeout(timer);
      flow.cancel();
    };
  }, [flow, autoStart]);

  const start = useCallback(() => flow.start(), [flow]);
  const cancel = useCallback(() => flow.cancel(), [flow]);
  return { state, start, cancel };
}
