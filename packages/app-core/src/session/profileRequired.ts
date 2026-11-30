import type { QueryClient } from '@tanstack/react-query';
import { isApiError } from '../lib/errors';
import { queryKeys } from '../query/keys';
import type { SessionStore } from './store';

/** A 403 `profile_required`: as an `ApiError`, or as the code of a `PlaybackError`. */
export function isProfileRequiredError(err: unknown): boolean {
  if (isApiError(err, 'profile_required')) return true;
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'profile_required';
}

/**
 * The server no longer serves the selected profile to this session (403 `profile_required`): a PIN was set on it
 * from another device, which clears its selection everywhere else at once, while the access token still names it
 * until the next refresh. Drops the profile from the session, so the app goes back to "Who's watching?" (where
 * the PIN is asked) instead of showing errors on every catalog row. Returns true when it did.
 */
export function leaveProfileOnProfileRequired(session: SessionStore, err: unknown): boolean {
  if (!isProfileRequiredError(err)) return false;
  const state = session.getSnapshot();
  if (state.status !== 'signedIn' || !state.me.profile) return false;
  session.patchMe((me) => ({ ...me, profile: null }));
  return true;
}

/**
 * Applies `leaveProfileOnProfileRequired` to every query and mutation of `queryClient` that fails with
 * `profile_required`, and reloads the profile list (it now shows the new lock). Returns the unsubscribe function
 * (call it from an effect next to `ViauCloudyProvider`).
 */
export function bindProfileRequired(session: SessionStore, queryClient: QueryClient): () => void {
  const onUpdate = (event: { type: string; action?: { type: string; error?: unknown } }) => {
    if (
      event.type === 'updated' &&
      event.action?.type === 'error' &&
      leaveProfileOnProfileRequired(session, event.action.error)
    ) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.account.profiles() });
    }
  };
  const unsubscribeQueries = queryClient.getQueryCache().subscribe(onUpdate);
  const unsubscribeMutations = queryClient.getMutationCache().subscribe(onUpdate);
  return () => {
    unsubscribeQueries();
    unsubscribeMutations();
  };
}
